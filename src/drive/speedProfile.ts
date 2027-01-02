import { clamp } from '../physics/math.js';
import type { CarLimits } from './limits.js';
import type { RouteLine } from './line.js';
import type { Route } from './Route.js';
import type { Survey } from './survey.js';

export interface SpeedProfileOptions {
  /** Share of the grip in bends that is used. */
  readonly cornering?: number;
  /** Share of the brakes that is used. */
  readonly braking?: number;
  /** The ground under each point. Without it, the road is as high as the line, and level from left to right. */
  readonly survey?: Survey;
  /** Speed at the start in m/s, if the route is not closed. Any speed by default. */
  readonly from?: number;
}

/** Fastest speed it deals with, in m/s. */
const FASTEST = 130;
/** On paper, a tire can brake with all the grip that a bend leaves over, which makes this 2. Real cars do not manage that. */
const ROUND = 1.6;

/**
 * How fast each point of a line can be driven, in m/s. Bends set a limit, going backwards from each leaves room to
 * brake for it, and going forwards the engine has to bring the car up to speed again. Whatever grip a
 * bend takes is not there for braking or speeding up.
 * @param limits of the car at each point, because water may stand on some of them
 */
export function speedProfile(
  route: Route,
  line: RouteLine,
  limits: readonly CarLimits[],
  { cornering = 1, braking = 1, survey, from = Infinity }: SpeedProfileOptions = {},
): number[] {
  const { closed } = route,
    { points, steps } = line,
    { gravity } = limits[0]!,
    n = points.length;
  const bends = line.curvature.map(Math.abs),
    heights = survey?.heights ?? points.map(({ y }) => y);
  // Uphill is positive. Over a crest the car gets light, in a dip it gets heavy.
  const slopes = points.map((_, i) => {
    const next = route.index(i + 1),
      last = route.index(i - 1);
    return (heights[next]! - heights[last]!) / Math.max(0.1, steps[i]! + steps[route.index(i - 1)]!);
  });
  const hollow = slopes.map((_, i) => {
    let sum = 0;
    // Averaged, because heights are rougher than they look.
    for (let k = -3; k <= 3; k++) sum += slopes[route.index(i + k + 1)]! - slopes[route.index(i + k - 1)]!;
    return sum / 7 / (2 * route.spacing);
  });
  const leanAt = (i: number): number => survey?.leans[i] ?? 0;
  /** How much grip the weight of the car gives there, compared with standing on level ground. */
  const gain = (i: number, speed: number): number => {
    const limit = limits[i]!,
      light = clamp(1 + (hollow[i]! * speed * speed) / gravity, 0.4, 1.5) - 1;
    return limit.gain(Math.max(0.1, limit.press(line.curvature[i]!, speed, leanAt(i)) + light));
  };

  const speeds = bends.map((bend, i) => {
    const here = limits[i]!;
    let low = 1,
      high = Math.min(FASTEST, here.floats);
    if (bend < 1e-5) return high;
    for (let k = 0; k < 14; k++) {
      // Only the way out counts. On ice, a slow car may still slide down to the inside.
      const v = (low + high) / 2,
        outwards = Math.sign(line.curvature[i]!) * here.push(line.curvature[i]!, v, leanAt(i)),
        fits = outwards <= cornering * here.at('cornering', v) * gain(i, v) && here.canTurn(bend, v);
      if (fits) low = v;
      else high = v;
    }
    return low;
  });
  /** Share of the grip that is left for going faster or slower. */
  const spare = (i: number, speed: number): number => {
    const here = limits[i]!,
      more = gain(i, speed),
      used =
        Math.abs(here.push(line.curvature[i]!, speed, leanAt(i))) /
        Math.max(0.1, cornering * here.at('cornering', speed) * more);
    return Math.max(0, 1 - used ** ROUND) ** (1 / ROUND) * more;
  };

  if (!closed) speeds[n - 1] = 0;
  // Twice around a loop, because what comes after the start also counts before it.
  for (let k = (closed ? 2 * n : n - 1) - 1; k >= 0; k--) {
    const i = k % n,
      next = speeds[(i + 1) % n]!,
      slowing = braking * limits[i]!.at('braking', next) * spare((i + 1) % n, next) + gravity * slopes[i]!;
    speeds[i] = Math.min(speeds[i]!, Math.sqrt(next * next + 2 * Math.max(0.3, slowing) * steps[i]!));
  }
  if (!closed) speeds[0] = Math.min(speeds[0]!, from);
  for (let k = 0; k < (closed ? 2 * n : n - 1); k++) {
    const i = k % n,
      speed = speeds[i]!,
      left = spare(i, speed),
      // The engine is not always strong enough to use all the grip.
      faster =
        Math.min(limits[i]!.at('driving', speed), limits[i]!.at('traction', speed) * left) - gravity * slopes[i]!,
      next = (i + 1) % n;
    speeds[next] = Math.min(speeds[next]!, Math.sqrt(Math.max(1, speed * speed + 2 * faster * steps[i]!)));
  }
  return speeds;
}
