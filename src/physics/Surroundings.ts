import type { Quaternion, Vector3 } from 'three';

import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import type { CarHull } from './CarHull.js';

const nowhere: VehicleWorld = { raycast: () => false };

/** What one car can touch: its world, and the other cars that are close enough. */
export class Surroundings implements VehicleWorld {
  /** Cars close enough to touch during this step. */
  near: readonly CarHull[] = [];
  private readonly other = new RayHit();
  /** What {@link within} gives back. */
  private part: Surroundings | null = null;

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

  /**
   * Only what reaches into this box, or null if nothing does. Next to another car, most rays of the bodywork would
   * otherwise search the ground and every other car for nothing. Ask {@link mayOverlap} first.
   */
  within(center: Vector3, halfSize: Vector3, rotation: Quaternion): VehicleWorld | null {
    const { near, world } = this;
    if (near.length === 0) return world;
    const part = (this.part ??= new Surroundings(nowhere)),
      grounded = world.mayOverlap?.(center, halfSize, rotation) ?? true;
    part.world = grounded ? world : nowhere;
    part.near = near.filter((hull) => hull.mayOverlap(center, halfSize, rotation));
    return grounded || part.near.length > 0 ? part : null;
  }
}
