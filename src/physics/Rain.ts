import type { SurfaceConfig, TireConfig } from '../config/index.js';
import type { Rain } from '../state/carState.js';
import { clamp01, lerp, smoothstep } from './math.js';

/** The pattern of puddles repeats after this many metres, so that one picture of it covers any road. */
export const PUDDLE_TILE = 64;

const corner = (x: number, z: number, cells: number): number => {
  const wrap = (i: number): number => ((i % cells) + cells) % cells;
  let h = Math.imul(wrap(x), 374761393) ^ Math.imul(wrap(z), 668265263) ^ Math.imul(cells, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Smooth noise from 0 to 1 that repeats after `PUDDLE_TILE` metres. */
function ripple(x: number, z: number, cells: number): number {
  const u = (x / PUDDLE_TILE) * cells,
    v = (z / PUDDLE_TILE) * cells,
    i = Math.floor(u),
    j = Math.floor(v),
    a = smoothstep(0, 1, u - i),
    b = smoothstep(0, 1, v - j);
  return lerp(
    lerp(corner(i, j, cells), corner(i + 1, j, cells), a),
    lerp(corner(i, j + 1, cells), corner(i + 1, j + 1, cells), a),
    b,
  );
}

/**
 * How much of a puddle there is at a place in the world, from 0 (none) to 1 (its deepest). Draw your puddles with
 * it, and they are where the car feels them.
 */
export function puddleAt(x: number, z: number): number {
  return smoothstep(0.54, 0.78, 0.62 * ripple(x, z, 7) + 0.38 * ripple(x, z, 17));
}

/** Water that stands on a road at some place, in mm. */
export function waterAt(rain: Rain, x: number, z: number): number {
  return rain.puddles > 0 ? rain.water + rain.puddles * puddleAt(x, z) : rain.water;
}

/** What water does to one tire. */
export interface Wetness {
  /** From 0 (dry) to 1 (wet through). */
  amount: number;
  /** Multiplies the grip. */
  grip: number;
  /** Share of the grip that a bald tire loses, at least. */
  baldLoss: number;
  /** How much of the tire floats, from 0 to 1. */
  floating: number;
  /** Push of the water against the tire, in N. */
  drag: number;
}
export const noWater = (): Wetness => ({ amount: 0, grip: 1, baldLoss: 0, floating: 0, drag: 0 });

/** Water this deep, in mm, wets a road through. */
const WET_THROUGH = 0.35;
/** Loose ground lets most of the water seep away. */
const SEEPS_AWAY = 0.85;
/** Share of the grip that bald tires lose on any wet road, even slowly. */
const WET_BALD_LOSS = 0.35;
/** For a tire pushing through water: half the density of water times how blunt it is, in kg/m^3. */
const BLUNTNESS = 350;

/**
 * Works out what the water under a tire does.
 * @param depth of the water, in mm
 * @param speed of the tire over the ground, in m/s
 * @param wear from 0 (new) to 1 (worn through)
 */
export function soak(
  out: Wetness,
  depth: number,
  speed: number,
  load: number,
  wear: number,
  tire: TireConfig,
  surface: SurfaceConfig,
): void {
  if (depth <= 0) {
    out.amount = out.baldLoss = out.floating = out.drag = 0;
    out.grip = 1;
    return;
  }
  const { water, width, nominalLoad, wear: tread } = tire,
    standing = depth * (1 - SEEPS_AWAY * clamp01(surface.looseness / 0.5)),
    worn = clamp01(wear / tread.baldAt) ** 2;
  out.amount = smoothstep(0, WET_THROUGH, depth);
  out.baldLoss = WET_BALD_LOSS * out.amount;
  // The tread and the pores of the road take up this much. Only what is left can lift the tire.
  const film = standing - water.drains * lerp(1, 0.2, worn);
  // A tire under more weight floats later, and a worn one sooner. Depth matters little once there is enough of it.
  const limit =
    water.floatSpeed *
    lerp(1, 0.68, worn) *
    Math.max(0.3, load / nominalLoad) ** 0.25 *
    (film > 2.5 ? (film / 2.5) ** -0.08 : 1);
  out.floating = film > 0 ? smoothstep(0, 1.5, film) * smoothstep(0.92, 1.4, speed / limit) : 0;
  out.grip = lerp(1, surface.wetGrip, out.amount) * lerp(1, water.floatGrip, out.floating);
  out.drag = BLUNTNESS * width * (standing / 1000) * speed * speed;
}
