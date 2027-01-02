import { Quaternion, Vector3 } from 'three';

import { levelBox, type RayHit } from '../world/VehicleWorld.js';
import type { CarSimulation } from './CarSimulation.js';

/** The twelve triangles of a box whose corners are numbered x + 2y + 4z, facing outwards. */
const BOX = Uint32Array.from([
  0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
]);

/** The outside of a car as other cars feel it, dents included. */
export class CarHull {
  private readonly inverse = new Quaternion();
  private readonly turn = new Quaternion();
  private readonly origin = new Vector3();
  private readonly from = new Vector3();
  private readonly towards = new Vector3();
  private readonly min = new Vector3();
  private readonly max = new Vector3();
  /** A copy, because a car dents during its turn, and the others must still feel it as it was before. */
  private points = new Float64Array(0);
  private index: Uint32Array = BOX;
  private measured: unknown = null;
  private revision = -1;

  constructor(readonly car: CarSimulation) {}

  /** Call once per step before casting rays. */
  update(): void {
    const { body, softBody, config } = this.car;
    this.inverse.copy(body.quaternion).invert();
    this.origin.copy(this.car.origin);
    const shape: unknown = softBody ?? config;
    if (shape === this.measured && (softBody?.revision ?? 0) === this.revision) return;
    this.measured = shape;
    this.revision = softBody?.revision ?? 0;
    const { width, length, height, groundClearance } = config.chassis;
    this.points = softBody
      ? softBody.anchors.slice()
      : Float64Array.from(
          Array.from({ length: 8 }, (_, i) => [
            (i & 1 ? 0.5 : -0.5) * width,
            i & 2 ? height : groundClearance,
            (i & 4 ? 0.5 : -0.5) * length,
          ]).flat(),
        );
    const { points } = this;
    this.index = softBody?.hull ?? BOX;
    this.min.setScalar(Infinity);
    this.max.setScalar(-Infinity);
    for (let p = 0; p < points.length; p += 3) {
      this.from.fromArray(points, p);
      this.min.min(this.from);
      this.max.max(this.from);
    }
  }

  /** May any of it be in this box? */
  mayOverlap(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean {
    const { min, max } = this,
      at = this.from.copy(center).sub(this.origin).applyQuaternion(this.inverse),
      half = levelBox(halfSize, this.turn.copy(this.inverse).multiply(rotation), this.towards);
    return (
      at.x - half.x <= max.x &&
      at.x + half.x >= min.x &&
      at.y - half.y <= max.y &&
      at.y + half.y >= min.y &&
      at.z - half.z <= max.z &&
      at.z + half.z >= min.z
    );
  }

  /** Finds where a ray enters the hull. Rays that start inside leave through its back and do not count. */
  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    const o = this.from.copy(origin).sub(this.origin).applyQuaternion(this.inverse),
      d = this.towards.copy(direction).applyQuaternion(this.inverse);
    let near = 0,
      far = maxDistance;
    for (const axis of ['x', 'y', 'z'] as const) {
      const a = (this.min[axis] - o[axis]) / d[axis],
        b = (this.max[axis] - o[axis]) / d[axis];
      // A ray along a face gives NaN, which these comparisons leave out.
      if (Math.min(a, b) > near) near = Math.min(a, b);
      if (Math.max(a, b) < far) far = Math.max(a, b);
    }
    if (near > far) return false;

    const { points, index } = this;
    let best = maxDistance,
      found = -1;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i]! * 3,
        b = index[i + 1]! * 3,
        c = index[i + 2]! * 3;
      const ax = points[a]!,
        ay = points[a + 1]!,
        az = points[a + 2]!;
      const e1x = points[b]! - ax,
        e1y = points[b + 1]! - ay,
        e1z = points[b + 2]! - az,
        e2x = points[c]! - ax,
        e2y = points[c + 1]! - ay,
        e2z = points[c + 2]! - az;
      const px = d.y * e2z - d.z * e2y,
        py = d.z * e2x - d.x * e2z,
        pz = d.x * e2y - d.y * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      // Only faces that look towards the ray.
      if (det < 1e-12) continue;
      const tx = o.x - ax,
        ty = o.y - ay,
        tz = o.z - az;
      const u = tx * px + ty * py + tz * pz;
      if (u < 0 || u > det) continue;
      const qx = ty * e1z - tz * e1y,
        qy = tz * e1x - tx * e1z,
        qz = tx * e1y - ty * e1x;
      const v = d.x * qx + d.y * qy + d.z * qz;
      if (v < 0 || u + v > det) continue;
      const distance = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (distance < 0 || distance >= best) continue;
      best = distance;
      found = i;
      hit.normal.set(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
    }
    if (found < 0) return false;
    const { body } = this.car;
    hit.distance = best;
    hit.normal.normalize().applyQuaternion(body.quaternion);
    hit.surface = 'car';
    hit.body = body;
    hit.object = this.car.owner ?? this.car;
    body.velocityAt(this.from.copy(origin).addScaledVector(direction, best), hit.velocity);
    return true;
  }
}
