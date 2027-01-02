import { CatmullRomCurve3, Quaternion, Vector3 } from 'three';

import { clamp, DEG, lerp, noise3, smoothstep } from '../../src/physics/math.js';

/**
 * Where the road goes: x, z and height in metres, and how far it leans to the left, in degrees. It is driven in this
 * order. Where no lean is given, bends lean inwards a little. The long bend to the right falls away to the outside, and
 * the one to the left after it is banked.
 */
const PLAN: readonly (readonly [x: number, z: number, y: number, lean?: number])[] = [
  [-150, -170, 0.5],
  [-150, -60, 0],
  [-150, 60, 0],
  [-150, 165, 0.5],
  [-128, 232, 2],
  [-68, 262, 4.5],
  [2, 240, 7.5],
  [58, 262, 10],
  [118, 268, 11],
  [166, 226, 9.5],
  [214, 232, 8],
  [252, 204, 6.5],
  [236, 160, 5],
  [180, 148, 3, 5],
  [146, 104, 1.5, 5],
  [158, 44, 1, 6],
  [214, 8, 3, 14],
  [238, -52, 6.5, 14],
  [204, -108, 10, 13],
  [140, -112, 11.5],
  [88, -92, 11],
  [42, -128, 9.5],
  [-8, -150, 7.5],
  [-48, -138, 5.5],
  [-82, -170, 3.5],
  [-104, -222, 1.5],
  [-136, -226, 0.8],
];
/** Half the width of the tarmac. */
export const ROAD = 6;
/** Distance from the middle up to which the ground beside the road is level with it. */
export const SHOULDER = 21;
/** The level place in the middle, with the ramps and strips: smallest and largest x and z. */
export const INFIELD = { x0: -74, x1: 74, z0: -46, z1: 112 } as const;
/** A short road from the long straight into the infield, along x. */
export const ACCESS = { z: 30, half: 5, from: -147, to: -72 } as const;
/** The landscape reaches this far from the middle. */
export const LAND = 520;
const STEP = 3;

export interface RoadPoint {
  readonly position: Vector3;
  /** Level direction of travel. */
  readonly forward: Vector3;
  /** Level direction to the left. */
  readonly left: Vector3;
  /** Of the bend, in 1/m. Positive turns left. */
  readonly curvature: number;
  /** Height gained per metre to the left. Negative leans to the left. */
  readonly bank: number;
}

/** The middle of the road as evenly spaced points, and what lies around it. */
export class Circuit {
  readonly points: readonly RoadPoint[];
  readonly length: number;
  /** Metres between two points. */
  readonly spacing: number;
  /** Points by 20 m square, to find the nearest one quickly. */
  private readonly squares = new Map<string, number[]>();

  constructor() {
    const curve = new CatmullRomCurve3(
      PLAN.map(([x, z, y]) => new Vector3(x, y, z)),
      true,
      'centripetal',
    );
    curve.arcLengthDivisions = 3000;
    this.length = curve.getLength();
    const count = Math.round(this.length / STEP);
    this.spacing = this.length / count;
    const places = curve.getSpacedPoints(count).slice(0, count);
    const at = (i: number): Vector3 => places[(i + count) % count]!;
    const smooth = (read: (i: number) => number, reach: number) => (i: number) => {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += read(i + k);
      return sum / (2 * reach + 1);
    };
    const heading = (i: number): number => Math.atan2(at(i + 1).x - at(i - 1).x, at(i + 1).z - at(i - 1).z);
    const turn = (i: number): number => {
      const d = heading(i + 1) - heading(i - 1);
      return (d - 2 * Math.PI * Math.round(d / (2 * Math.PI))) / (2 * this.spacing);
    };
    const curvature = smooth(turn, 2),
      lean = smooth(turn, 7);
    const bank = smooth((i) => {
      const inwards = clamp(-lean(i) * 2.2, -0.055, 0.055),
        t = curve.getUtoTmapping((((i % count) + count) % count) / count, 0) * PLAN.length,
        next = t - Math.floor(t);
      let share = 0,
        given = 0;
      for (const [k, near] of [
        [Math.floor(t), 1 - next],
        [Math.floor(t) + 1, next],
      ] as const) {
        const degrees = PLAN[k % PLAN.length]![3];
        if (degrees === undefined) continue;
        share += near;
        given -= near * Math.tan(degrees * DEG);
      }
      return share > 0 ? lerp(inwards, given / share, smoothstep(0, 1, share)) : inwards;
    }, 4);
    this.points = places.map((position, i) => {
      const a = heading(i);
      return {
        position,
        forward: new Vector3(Math.sin(a), 0, Math.cos(a)),
        left: new Vector3(Math.cos(a), 0, -Math.sin(a)),
        curvature: curvature(i),
        bank: bank(i),
      };
    });
    this.points.forEach(({ position: p }, i) => {
      const key = `${Math.floor(p.x / 20)},${Math.floor(p.z / 20)}`;
      const square = this.squares.get(key);
      if (square) square.push(i);
      else this.squares.set(key, [i]);
    });
  }

  /** How far each point leans to the left, in degrees, as `Route` wants it. */
  get leans(): number[] {
    return this.points.map(({ bank }) => -Math.atan(bank) / DEG);
  }

  point(i: number): RoadPoint {
    const n = this.points.length;
    return this.points[((Math.round(i) % n) + n) % n]!;
  }

  /** A place on or beside the road. `across` is metres to the left. */
  place(i: number, across = 0, out = new Vector3()): Vector3 {
    const { position, left, bank } = this.point(i);
    out.copy(position).addScaledVector(left, across);
    out.y += bank * clamp(across, -ROAD, ROAD);
    return out;
  }

  /** Turns a car into the direction of travel. */
  facing(i: number): Quaternion {
    const { forward } = this.point(i);
    return new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(forward.x, forward.z));
  }

  /** Nearest point of the road and the distance to it, or null if it is further away than `reach`, up to 40 m. */
  nearest(x: number, z: number, reach = 40): { readonly index: number; readonly distance: number } | null {
    let index = -1,
      best = reach * reach;
    const rings = Math.ceil(reach / 20),
      cx = Math.floor(x / 20),
      cz = Math.floor(z / 20);
    for (let i = -rings; i <= rings; i++)
      for (let j = -rings; j <= rings; j++)
        for (const k of this.squares.get(`${cx + i},${cz + j}`) ?? []) {
          const { position: p } = this.points[k]!,
            d = (p.x - x) ** 2 + (p.z - z) ** 2;
          if (d < best) [best, index] = [d, k];
        }
    return index < 0 ? null : { index, distance: Math.sqrt(best) };
  }

  /** Height of the landscape, without the road on top of it. */
  ground(x: number, z: number): number {
    const far = Math.hypot(x, z);
    const hills =
      9 * noise3(x / 190, 0.5, z / 190) +
      3.5 * noise3(x / 70, 7.5, z / 70) +
      5 +
      34 * smoothstep(290, LAND, far) * (0.7 + 0.6 * noise3(x / 150, 3.5, z / 150));
    let height = hills;
    const near = this.nearest(x, z, 80);
    if (near) {
      const { position, bank, left } = this.points[near.index]!,
        beside = (x - position.x) * left.x + (z - position.z) * left.z,
        // Its squares are too large to follow a banked road, so there it lies deeper.
        deeper = 1.9 * Math.abs(bank) * (1 - smoothstep(ROAD + 2.5, ROAD + 4.5, Math.abs(beside)));
      const road = position.y + bank * clamp(beside, -ROAD, ROAD) - 0.14 - deeper;
      height += (road - hills) * (1 - smoothstep(SHOULDER, 74, near.distance));
    }
    const { x0, x1, z0, z1 } = INFIELD,
      outside = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
    const flat = smoothstep(0, 26, outside),
      access = x > ACCESS.from - 6 && x < ACCESS.to ? smoothstep(ACCESS.half + 1, 22, Math.abs(z - ACCESS.z)) : 1;
    return height * flat * access - 0.1 * (1 - flat * access);
  }
}
