import { Vector3 } from 'three';

import { clamp, lerp } from '../physics/math.js';
import type { Route } from './Route.js';

/** A way to drive along a route, with one entry for each of its points. */
export interface RouteLine {
  /** Metres to the left of the middle. */
  readonly offsets: readonly number[];
  readonly points: readonly Vector3[];
  /** How much the line itself bends, in 1/m. Positive turns left. */
  readonly curvature: readonly number[];
  /** Metres to the next point. Less than the route's `spacing` on the inside of a bend. */
  readonly steps: readonly number[];
}

/** How often each level of the racing line is gone over. */
const SWEEPS = 60;
/** Overshoots a little each time, which gets there sooner. */
const EAGERNESS = 1.6;
/** Curvature is averaged over this many metres to both sides, because points are never perfectly smooth. */
const SMOOTHING = 3;

export function middleLine(route: Route, left: number): RouteLine {
  return measure(
    route,
    route.widths.map((width) => clamp(left, -width / 2, width / 2)),
  );
}

/**
 * Bends as little as the road allows. Each point moves sideways to where the line through it and its two neighbours on
 * both sides is smoothest, over and over. Few points far apart first, or it would take forever to
 * settle along a straight.
 */
export function racingLine(route: Route, margin: number, coarsest: number): RouteLine {
  const { points, lefts, widths, closed } = route,
    n = points.length,
    offsets = points.map(() => 0),
    room = widths.map((width) => Math.max(0, width / 2 - margin)),
    x = points.map((p) => p.x),
    z = points.map((p) => p.z);
  const move = (i: number, offset: number): void => {
    offsets[i] = offset;
    x[i] = points[i]!.x + lefts[i]!.x * offset;
    z[i] = points[i]!.z + lefts[i]!.z * offset;
  };
  for (let step = coarsest; step >= 1; step /= 2) {
    for (let sweep = 0; sweep < SWEEPS; sweep++)
      for (let i = 0; i < n; i += step) {
        // How the sum of the squared bends at three points changes as the one in the middle moves.
        let pull = 0,
          weight = 0;
        for (const [at, share] of BENDS) {
          const a = i + (at - 1) * step,
            b = i + at * step,
            c = i + (at + 1) * step;
          if (!closed && (a < 0 || c >= n)) continue;
          const p = route.index(a),
            q = route.index(b),
            r = route.index(c);
          pull += share * ((x[p]! - 2 * x[q]! + x[r]!) * lefts[i]!.x + (z[p]! - 2 * z[q]! + z[r]!) * lefts[i]!.z);
          weight += share * share;
        }
        if (weight > 0) move(i, clamp(offsets[i]! - (EAGERNESS * pull) / weight, -room[i]!, room[i]!));
      }
    // The points in between start halfway.
    const half = step / 2;
    if (half >= 1)
      for (let i = half; i < n; i += step)
        move(i, clamp(lerp(offsets[i - half]!, offsets[route.index(i + half)]!, 0.5), -room[i]!, room[i]!));
  }
  return measure(route, offsets);
}

/** The three bends that a point takes part in, and how much each changes when it moves. */
const BENDS = [
  [-1, 1],
  [0, -2],
  [1, 1],
] as const;

function measure(route: Route, offsets: readonly number[]): RouteLine {
  const n = route.points.length,
    points = route.points.map((p, i) => {
      const point = new Vector3().copy(p).addScaledVector(route.lefts[i]!, offsets[i]!);
      point.y += route.rise(i, offsets[i]!);
      return point;
    }),
    next = (i: number): Vector3 => points[route.index(i)]!;
  const steps = points.map((p, i) => p.distanceTo(next(i + 1)));
  const turns = points.map((p, i) => {
    const a = next(i - 1),
      b = next(i + 1);
    if (a === p || b === p) return 0;
    const turn = Math.atan2(b.x - p.x, b.z - p.z) - Math.atan2(p.x - a.x, p.z - a.z);
    return (
      (turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) /
      ((Math.hypot(b.x - p.x, b.z - p.z) + Math.hypot(p.x - a.x, p.z - a.z)) / 2)
    );
  });
  const reach = Math.max(1, Math.round(SMOOTHING / route.spacing));
  const curvature = turns.map((_, i) => {
    let sum = 0,
      weight = 0;
    for (let k = -reach; k <= reach; k++) {
      const share = reach + 1 - Math.abs(k);
      sum += share * turns[route.index(i + k)]!;
      weight += share;
    }
    return sum / weight;
  });
  // On an open route, the last one leads nowhere.
  if (!route.closed) steps[n - 1] = route.spacing;
  return { offsets, points, curvature, steps };
}
