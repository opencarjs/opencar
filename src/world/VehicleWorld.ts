import { type Quaternion, Vector3 } from 'three';

/** Something a car can push, such as another car or a crate from your physics engine. */
export interface PushableBody {
  /** Velocity of a point on it, in world space and m/s. */
  velocityAt(point: Vector3, out: Vector3): Vector3;
  /** The mass felt when pushing at `point` along the unit vector `direction`, in kg. */
  effectiveMass(point: Vector3, direction: Vector3): number;
  /** Takes a push in N*s. */
  applyImpulseAt(impulse: Vector3, point: Vector3): void;
}

/** Filled in by {@link VehicleWorld.raycast}. Every field except `distance` and `normal` has a usable default. */
export class RayHit {
  distance = 0;
  /** Unit surface normal. May point either way; the car flips it to face the ray. */
  readonly normal = new Vector3(0, 1, 0);
  /** A key of `config.surfaces`. Unknown names behave like asphalt. */
  surface = 'asphalt';
  /** Velocity of the surface, for conveyor belts, lifts and moving platforms. */
  readonly velocity = new Vector3();
  /** Depth of water on it in mm, such as for a ford or a wet corner. `null` leaves that to the rain. */
  water: number | null = null;
  /** Anything you want back in collision events. */
  object: unknown = null;
  /** Set this if the thing gives way. The car then pushes it exactly as hard as it is pushed itself. */
  body: PushableBody | null = null;

  reset(): this {
    this.distance = 0;
    this.normal.set(0, 1, 0);
    this.surface = 'asphalt';
    this.velocity.set(0, 0, 0);
    this.water = null;
    this.object = null;
    this.body = null;
    return this;
  }

  copy(from: RayHit): this {
    this.distance = from.distance;
    this.normal.copy(from.normal);
    this.surface = from.surface;
    this.velocity.copy(from.velocity);
    this.water = from.water;
    this.object = from.object;
    this.body = from.body;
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

/** Half the size of the level box that a turned one fits into. */
export function levelBox(halfSize: Vector3, { x, y, z, w }: Quaternion, out: Vector3): Vector3 {
  const { x: hx, y: hy, z: hz } = halfSize;
  const row = (a: number, b: number, c: number): number => Math.abs(a) * hx + Math.abs(b) * hy + Math.abs(c) * hz;
  return out.set(
    row(1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)),
    row(2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)),
    row(2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)),
  );
}

// Not a field of the class below, whose name could be taken by one that extends it.
const scratch = new Vector3();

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

  mayOverlap(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean {
    return center.y - levelBox(halfSize, rotation, scratch).y < this.height;
  }
}
