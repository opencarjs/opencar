import type { Quaternion, Vector3 } from 'three';

import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import type { CarHull } from './CarHull.js';

/** What one car can touch: its world, and the other cars that are close enough. */
export class Surroundings implements VehicleWorld {
  /** Cars close enough to touch during this step. */
  near: readonly CarHull[] = [];
  private readonly other = new RayHit();

  constructor(public world: VehicleWorld) {}

  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    let found = this.world.raycast(origin, direction, maxDistance, hit);
    for (const hull of this.near)
      if (hull.raycast(origin, direction, found ? hit.distance : maxDistance, this.other.reset())) {
        hit.copy(this.other);
        found = true;
      }
    return found;
  }

  mayOverlap(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean {
    return this.near.length > 0 || (this.world.mayOverlap?.(center, halfSize, rotation) ?? true);
  }
}
