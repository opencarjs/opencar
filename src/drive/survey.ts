import { Vector3 } from 'three';

import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import type { RouteLine } from './line.js';
import type { Route } from './Route.js';

/** Metres to both sides of a line at which the ground is looked at: about where the wheels of a car are. */
const BESIDE = 0.75;
/** It is looked for from this far above the line, in metres, and down to as far below it. */
const ABOVE = 2.5;
/** Averaged over this many metres to both sides, because roads are rougher than they look. */
const SMOOTHING = 4;

/** The ground under each point of a line. */
export interface Survey {
  /** How far it leans, in radians. Positive leans to the left. */
  readonly leans: readonly number[];
  /** How high it is, in metres. */
  readonly heights: readonly number[];
}

const known = new WeakMap<RouteLine, { readonly world: VehicleWorld; readonly survey: Survey }>();
const DOWN = new Vector3(0, -1, 0);

/**
 * Looks at the ground along a line, and so knows about banked bends, crowned roads and hills without being told.
 * Remembers the last world for each line.
 */
export function surveyAlong(route: Route, line: RouteLine, world: VehicleWorld): Survey {
  const before = known.get(line);
  if (before?.world === world) return before.survey;
  const hit = new RayHit(),
    from = new Vector3();
  const heights: number[] = [];
  const raw = line.points.map((point, i) => {
    const depth = (side: number): number => {
      from.copy(point).addScaledVector(route.lefts[i]!, side);
      from.y += ABOVE;
      return world.raycast(from, DOWN, 2 * ABOVE, hit.reset()) ? hit.distance : NaN;
    };
    const left = depth(BESIDE),
      right = depth(-BESIDE),
      found = Number.isFinite(left + right);
    // Where there is no ground, all that is known is the route.
    heights.push(found ? point.y + ABOVE - (left + right) / 2 : point.y);
    return found ? Math.atan((left - right) / (2 * BESIDE)) : 0;
  });
  const reach = Math.round(SMOOTHING / route.spacing),
    smooth = (values: readonly number[]): number[] =>
      values.map((_, i) => {
        let sum = 0;
        for (let k = -reach; k <= reach; k++) sum += values[route.index(i + k)]!;
        return sum / (2 * reach + 1);
      });
  const survey = { leans: smooth(raw), heights: smooth(heights) };
  known.set(line, { world, survey });
  return survey;
}
