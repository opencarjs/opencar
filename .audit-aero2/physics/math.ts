import type { Curve } from '../config/schema.js';

export const DEG = Math.PI / 180;
export const RPM = Math.PI / 30;

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const clamp01 = (x: number): number => clamp(x, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (lo: number, hi: number, x: number): number => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};
/** Fraction of the remaining distance covered in `dt` by a first-order lag. */
export const ease = (dt: number, timeConstant: number): number =>
  timeConstant <= 0 ? 1 : 1 - Math.exp(-dt / timeConstant);
/** Moves `value` towards zero by at most `amount`, never past it. */
export const towardsZero = (value: number, amount: number): number =>
  Math.abs(value) <= amount ? 0 : value - Math.sign(value) * amount;

/** Each curve as a flat list of x and y. Configs are frozen, and some engines read frozen arrays very slowly. */
const flatCurves = new WeakMap<Curve, Float64Array>();

export function sampleCurve(curve: Curve, x: number): number {
  let points = flatCurves.get(curve);
  if (!points) flatCurves.set(curve, (points = Float64Array.from(curve.flat())));
  if (x <= points[0]!) return points[1]!;
  for (let i = 2; i < points.length; i += 2) {
    const before = points[i - 2]!,
      after = points[i]!;
    if (x <= after) return lerp(points[i - 1]!, points[i + 1]!, (x - before) / (after - before));
  }
  return points[points.length - 1]!;
}

const hash = (x: number, y: number, z: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 - 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
};

/** Smooth value noise in -1..1. */
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    zi = Math.floor(z);
  const fade = (t: number): number => t * t * (3 - 2 * t);
  const u = fade(x - xi),
    v = fade(y - yi),
    w = fade(z - zi);
  const row = (j: number, k: number): number => lerp(hash(xi, yi + j, zi + k), hash(xi + 1, yi + j, zi + k), u);
  return lerp(lerp(row(0, 0), row(1, 0), v), lerp(row(0, 1), row(1, 1), v), w);
}

/** The time since the last frame, as far as it can be simulated. Nonsense counts as no time. */
export const frameTime = (dt: number, longest: number): number => (Number.isFinite(dt) ? clamp(dt, 0, longest) : 0);
