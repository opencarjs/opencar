import { Vector3, type Quaternion } from 'three';

/** Filled in by {@link VehicleWorld.raycast}. Every field except `distance` and `normal` has a usable default. */
export class RayHit {
  distance = 0;
  /** Unit surface normal. May point either way; the car flips it to face the ray. */
  readonly normal = new Vector3(0, 1, 0);
  /** A key of `config.surfaces`. Unknown names behave like asphalt. */
  surface = 'asphalt';
  /** Velocity of the surface, for conveyor belts, lifts and moving platforms. */
  readonly velocity = new Vector3();
  /** Anything you want back in collision events. */
  object: unknown = null;

  reset(): this {
    this.distance = 0;
    this.normal.set(0, 1, 0);
    this.surface = 'asphalt';
    this.velocity.set(0, 0, 0);
    this.object = null;
    return this;
  }
}

/**
 * All the car needs to know about its surroundings. Implement it to connect any
 * physics engine or terrain; `FlatWorld` and `MeshWorld` cover the common cases.
 */
export interface VehicleWorld {
  /** Finds the nearest hit within `maxDistance`. `direction` is a unit vector. Returns false on a miss. */
  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean;
  /**
   * Optional. May anything touch this box? Returning false skips the bodywork's rays.
   * False positives only cost time; false negatives let the car pass through things.
   */
  mayOverlap?(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean;
}

/** An endless horizontal plane. */
export class FlatWorld implements VehicleWorld {
  constructor(
    readonly height = 0,
    readonly surface = 'asphalt',
  ) {}

  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    if (direction.y === 0) return false;
    const distance = (this.height - origin.y) / direction.y;
    if (distance < 0 || distance > maxDistance) return false;
    hit.distance = distance;
    hit.normal.set(0, 1, 0);
    hit.surface = this.surface;
    return true;
  }

  mayOverlap(center: Vector3, halfSize: Vector3): boolean {
    return center.y - halfSize.length() < this.height;
  }
}
