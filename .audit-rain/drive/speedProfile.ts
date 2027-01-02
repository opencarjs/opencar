import { clamp } from '../physics/math.js';
import type { CarLimits } from './limits.js';
import type { RouteLine } from './line.js';
import type { Route } from './Route.js';

export interface SpeedProfileOptions {
  /** Share of the grip in bends that is used. */
  readonly cornering?: number;
  /** Share of the brakes that is used. */
  readonly braking?: number;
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
  { cornering = 1, braking = 1, from = Infinity }: SpeedProfileOptions = {},
): number[] {
  const { closed } = route,
    { points, steps } = line,
    { gravity } = limits[0]!,
    n = points.length;
  const bends = line.curvature.map(Math.abs);
  // Uphill is positive. Over a crest the car gets light, in a dip it gets heavy.
  const slopes = points.map((_, i) => {
    const next = points[route.index(i + 1)]!,
      last = points[route.index(i - 1)]!;
    return (next.y - last.y) / Math.max(0.1, steps[i]! + steps[route.index(i - 1)]!);
  });
  const hollow = slopes.map((_, i) => {
    let sum = 0;
    // Averaged, because heights are rougher than they look.
    for (let k = -3; k <= 3; k++) sum += slopes[route.index(i + k + 1)]! - slopes[route.index(i + k - 1)]!;
    return sum / 7 / (2 * route.spacing);
  });
  const pressed = (i: number, speed: number): number => clamp(1 + (hollow[i]! * speed * speed) / gravity, 0.4, 1.5);

  const speeds = bends.map((bend, i) => {
    const here = limits[i]!;
    let low = 1,
      high = Math.min(FASTEST, here.floats);
    if (bend < 1e-5) return high;
    for (let k = 0; k < 14; k++) {
      const v = (low + high) / 2,
        fits = v * v * bend <= cornering * here.at('cornering', v) * pressed(i, v) && here.canTurn(bend, v);
      if (fits) low = v;
      else high = v;
    }
    return low;
  });
  /** Share of the grip that is left for going faster or slower. */
  const spare = (i: number, speed: number): number => {
    const used =
      (speed * speed * bends[i]!) / Math.max(0.1, cornering * limits[i]!.at('cornering', speed) * pressed(i, speed));
    return Math.max(0, 1 - used ** ROUND) ** (1 / ROUND) * pressed(i, speed);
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
      gain = Math.min(limits[i]!.at('driving', speed), limits[i]!.at('traction', speed) * left) - gravity * slopes[i]!,
      next = (i + 1) % n;
    speeds[next] = Math.min(speeds[next]!, Math.sqrt(Math.max(1, speed * speed + 2 * gain * steps[i]!)));
  }
  return speeds;
}
