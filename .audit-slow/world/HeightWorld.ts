import { type Quaternion, Vector3 } from 'three';

import { levelBox, type RayHit, type VehicleWorld } from './VehicleWorld.js';

export interface HeightWorldOptions {
  /** Names the surface, for all of it or place by place. Defaults to `'asphalt'`. */
  readonly surface?: string | ((x: number, z: number) => string);
  /** Depth of water on the ground in mm, for all of it or place by place, such as for a ford. Left to the rain if left out. */
  readonly water?: number | ((x: number, z: number) => number);
  /** Writes the direction that points straight out of the ground to `out`, of any length. Worked out from the heights around if left out. */
  readonly normal?: (x: number, z: number, out: Vector3) => void;
  /** Lowest and highest ground there is. Rays that stay above or below it then cost next to nothing. */
  readonly range?: readonly [lowest: number, highest: number];
  /** Where there is ground: smallest x and z, largest x and z. Endless if left out. */
  readonly area?: readonly [minX: number, minZ: number, maxX: number, maxZ: number];
  /** Width in metres of the smallest bump that a level ray must not miss. Wheels feel smaller ones too. Defaults to 1. */
  readonly detail?: number;
}

export interface HeightGridOptions extends Omit<HeightWorldOptions, 'area' | 'normal'> {
  /** How many heights there are along x. */
  readonly columns: number;
  /** How many there are along z. */
  readonly rows: number;
  /** Metres from the first to the last one along x and z. */
  readonly size: readonly [x: number, z: number];
  /** Where the middle is. Defaults to `[0, 0]`. */
  readonly center?: readonly [x: number, z: number];
}

/** A ray looks at this many places at most, which is how far one without an end gets. */
const MOST_STEPS = 4096;
/** Once the search moves by less than this, in metres, it is there. What is left is a tiny part of it. */
const CLOSE = 1e-5;
/** A normal is worked out from the heights this far around, in metres. */
const AROUND = 1e-3;
/** How much higher the ground may be between two places that `mayOverlap` looks at, in metres. */
const SLACK = 0.02;

/**
 * Ground given by its height at each place, for hills and open worlds. Nothing has to be built, so it may be endless:
 *
 * ```ts
 * const world = new HeightWorld((x, z) => 4 * Math.sin(x / 30), { surface: (x) => (x > 0 ? 'grass' : 'asphalt') });
 * ```
 *
 * A car asks for a few hundred heights in every physics step, so keep the function fast. Where it gives `NaN`
 * there is a hole. Bridges and buildings belong into a `MeshWorld`, and both together into a `CombinedWorld`.
 */
export class HeightWorld implements VehicleWorld {
  private readonly detail: number;
  private readonly at = new Vector3();
  private readonly level = new Vector3();

  constructor(
    private readonly ground: (x: number, z: number) => number,
    private readonly options: HeightWorldOptions = {},
  ) {
    const { detail = 1 } = options;
    if (!(detail > 0)) throw new Error(`The detail of a HeightWorld must be above 0, got ${detail}`);
    this.detail = detail;
  }

  /**
   * Ground from a height map, straight between its points. They go along x first and then along z, like the vertices
   * of a `PlaneGeometry` laid flat with `rotateX(-Math.PI / 2)`. Changes to `heights` count at once. There is nothing
   * around it.
   */
  static fromGrid(heights: ArrayLike<number>, grid: HeightGridOptions): HeightWorld {
    const { columns, rows, size, center = [0, 0], ...options } = grid;
    if (!(columns >= 2 && rows >= 2 && heights.length === columns * rows))
      throw new Error(
        `A grid of ${columns} x ${rows} needs ${columns * rows} heights, at least 2 x 2, got ${heights.length}`,
      );
    const minX = center[0] - size[0] / 2,
      minZ = center[1] - size[1] / 2,
      cellX = size[0] / (columns - 1),
      cellZ = size[1] / (rows - 1);
    // The cell around the place asked for last: its corners, and where in it the place is, from 0 to 1.
    let a = 0,
      b = 0,
      c = 0,
      d = 0,
      u = 0,
      v = 0;
    const find = (x: number, z: number): void => {
      u = (x - minX) / cellX;
      v = (z - minZ) / cellZ;
      const i = Math.max(0, Math.min(columns - 2, Math.floor(u))),
        j = Math.max(0, Math.min(rows - 2, Math.floor(v))),
        first = j * columns + i;
      u -= i;
      v -= j;
      a = heights[first]!;
      b = heights[first + 1]!;
      c = heights[first + columns]!;
      d = heights[first + columns + 1]!;
    };
    return new HeightWorld(
      (x, z) => {
        find(x, z);
        return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
      },
      {
        // Two looks per cell, or a ray could pass through a ridge in between.
        detail: Math.min(cellX, cellZ) / 2,
        ...options,
        normal: (x, z, out) => {
          find(x, z);
          out.set(((a - b) * (1 - v) + (c - d) * v) / cellX, 1, ((a - c) * (1 - u) + (b - d) * u) / cellZ);
        },
        area: [minX, minZ, minX + size[0], minZ + size[1]],
      },
    );
  }

  /** Height of the ground, or `NaN` where there is none. */
  height(x: number, z: number): number {
    const { area } = this.options;
    return area && !(x >= area[0] && z >= area[1] && x <= area[2] && z <= area[3]) ? NaN : this.ground(x, z);
  }

  /** Hits it from both sides, like a mesh. A ray that starts below the ground finds it only on its way up. */
  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    const { x, y, z } = direction,
      distance =
        x === 0 && z === 0
          ? (this.height(origin.x, origin.z) - origin.y) / y
          : this.search(origin, direction, maxDistance);
    // NaN is no hit either.
    if (!(distance >= 0 && distance <= maxDistance)) return false;
    const px = origin.x + x * distance,
      pz = origin.z + z * distance,
      { surface = 'asphalt', water, normal } = this.options;
    hit.distance = distance;
    hit.surface = typeof surface === 'string' ? surface : surface(px, pz);
    hit.water = typeof water === 'function' ? water(px, pz) : (water ?? null);
    if (normal) normal(px, pz, hit.normal);
    else {
      // At an edge with nothing behind it, the ground counts as level.
      const fall = (dx: number, dz: number): number =>
        this.height(px - dx, pz - dz) - this.height(px + dx, pz + dz) || 0;
      hit.normal.set(fall(AROUND, 0), 2 * AROUND, fall(0, AROUND));
    }
    hit.normal.normalize();
    return true;
  }

  /** Follows a ray until it is on the other side of the ground, and then closes in on the place. NaN if it never is. */
  private search(origin: Vector3, direction: Vector3, maxDistance: number): number {
    const { detail, ground } = this,
      { range, area } = this.options,
      { x: ox, y: oy, z: oz } = origin,
      { x: dx, y: dy, z: dz } = direction;
    let from = 0,
      to = maxDistance;
    /** Leaves out what is not between two limits along an axis. */
    const clip = (at: number, towards: number, low: number, high: number): void => {
      const a = (low - at) / towards,
        b = (high - at) / towards;
      // A ray along a limit gives NaN, which these comparisons pass over.
      if (Math.min(a, b) > from) from = Math.min(a, b);
      if (Math.max(a, b) < to) to = Math.max(a, b);
    };
    // With some room, so that ground as high as the limit is still crossed.
    if (range) clip(oy, dy, range[0] - SLACK, range[1] + SLACK);
    if (area) {
      clip(ox, dx, area[0], area[2]);
      clip(oz, dz, area[1], area[3]);
    }
    const perMetre = Math.hypot(dx, dz) / detail;
    to = Math.min(to, from + MOST_STEPS / perMetre);
    if (!(from <= to)) return NaN;
    /** How far above the ground the ray is. */
    const above = (distance: number): number => oy + dy * distance - ground(ox + dx * distance, oz + dz * distance);
    const steps = Math.max(1, Math.ceil((to - from) * perMetre)),
      stride = (to - from) / steps;
    let last = above(from);
    if (last === 0) return from;
    for (let i = 1; i <= steps; i++) {
      const at = i === steps ? to : from + stride * i,
        next = above(at);
      if (last * next <= 0) return closeIn(above, at - stride, at, last, next);
      last = next;
    }
    return NaN;
  }

  mayOverlap(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean {
    const { at } = this,
      { range } = this.options,
      { x, z } = rotation;
    if (range) {
      const { y: reach } = levelBox(halfSize, rotation, this.level);
      if (center.y - reach > range[1] || center.y + reach < range[0]) return false;
    }
    // Is any of the lower side below the ground? Lying on a flank, it has none, and both sides have to be looked at.
    const upright = 1 - 2 * (x * x + z * z),
      sides = upright > 0.5 ? [-1] : upright < -0.5 ? [1] : [-1, 1];
    const apart = Math.min(1, Math.max(0.5, this.detail)),
      columns = Math.ceil((2 * halfSize.x) / apart),
      rows = Math.ceil((2 * halfSize.z) / apart);
    for (const side of sides)
      for (let i = 0; i <= columns; i++)
        for (let j = 0; j <= rows; j++) {
          at.set(((2 * i) / columns - 1) * halfSize.x, side * halfSize.y, ((2 * j) / rows - 1) * halfSize.z)
            .applyQuaternion(rotation)
            .add(center);
          if (at.y - SLACK < this.height(at.x, at.z)) return true;
        }
    return false;
  }
}

/** Finds where a function is 0 between two places where it has opposite signs. */
function closeIn(f: (t: number) => number, from: number, to: number, atFrom: number, atTo: number): number {
  let a = from,
    b = to,
    fa = atFrom,
    fb = atTo;
  for (let i = 0; i < 60; i++) {
    // Where a straight line between both would be 0. From this close, ground is nearly straight.
    const t = b - (fb * (b - a)) / (fb - fa);
    if (Math.abs(t - b) < CLOSE) return t;
    const ft = f(t);
    if (ft * fb < 0) {
      a = b;
      fa = fb;
      // The same side again. Giving the other one less weight keeps it from creeping.
    } else fa /= 2;
    b = t;
    fb = ft;
  }
  return b;
}
