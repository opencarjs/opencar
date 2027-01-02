import type { Quaternion, Vector3 } from 'three';

import { RayHit, type VehicleWorld } from './VehicleWorld.js';

/**
 * Several worlds in one, such as hills and the houses on them. What is nearest counts. Of two things at exactly the
 * same place, the one from the later world does.
 *
 * ```ts
 * const world = new CombinedWorld(new HeightWorld(hills), new MeshWorld(houses));
 * ```
 */
export class CombinedWorld implements VehicleWorld {
  readonly worlds: readonly VehicleWorld[];
  private readonly other = new RayHit();

  constructor(...worlds: readonly VehicleWorld[]) {
    this.worlds = worlds;
  }

  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    let found = false;
    for (const world of this.worlds)
      if (world.raycast(origin, direction, found ? hit.distance : maxDistance, this.other.reset())) {
        hit.copy(this.other);
        found = true;
      }
    return found;
  }

  mayOverlap(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean {
    return this.worlds.some((world) => world.mayOverlap?.(center, halfSize, rotation) ?? true);
  }
}
