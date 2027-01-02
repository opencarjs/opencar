import {
  type Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
} from 'three';

import { clamp, clamp01, lerp, smoothstep } from '../physics/math.js';

/** The pattern repeats this often around the tire. */
export const TILES = 36;
/** Where the grooves that run around the tire are, and half their width, as a share of its width. */
export const GROOVES = [-0.24, 0, 0.24] as const;
export const GROOVE_HALF = 0.016;
/** Half the width of the tread, as a share of the tire's. */
export const TREAD_HALF = 0.4;
/** Share of the picture on each side that shows the sidewall. */
export const SIDEWALL = 0.15;

const AROUND = 64,
  ACROSS = 128;
/** Light that rubber reflects compared to that of the sidewall: new tread, and what has been rubbed grey. */
const NEW = 1.5,
  GREY = 4.5;
const CORD = [0.3, 0.26, 0.2] as const;

/** Brightness of tread that has used up this share of its depth, compared to the sidewall. */
export const treadShade = (used: number): number => lerp(NEW, GREY, Math.sqrt(clamp01(used)));

const fraction = (x: number): number => x - Math.floor(x);
/** 1 inside a slot that takes up `share` of a period, with soft edges. */
const slot = (phase: number, share: number): number => {
  const off = Math.abs(fraction(phase) - 0.5);
  return 1 - smoothstep(share / 2 - 0.05, share / 2 + 0.05, off);
};

interface Texel {
  /** Across the tire, as a share of its width, and around it, as a share of a tile. */
  readonly x: number;
  readonly u: number;
  /** How deep the pattern is here, 0 to 1. */
  readonly depth: number;
  /** From 0 to 1, in soft patches. */
  readonly noise: number;
  /** 0 on the sidewall, 1 on the tread. */
  readonly tread: number;
}

/** What every tire has in common. Worked out once. */
let pattern: readonly Texel[] | null = null;
function drawPattern(): readonly Texel[] {
  // Patches that repeat around the tire without a seam.
  const SIZE = 16;
  let seed = 7;
  const random = Array.from({ length: SIZE * (SIZE * 2 + 1) }, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
  const patches = (u: number, v: number): number => {
    const a = u * SIZE,
      b = v * SIZE * 2,
      i = Math.floor(a),
      j = Math.min(SIZE * 2 - 1, Math.floor(b));
    const at = (di: number, dj: number): number => random[(j + dj) * SIZE + ((i + di) % SIZE)]!;
    return lerp(lerp(at(0, 0), at(1, 0), a - i), lerp(at(0, 1), at(1, 1), a - i), b - j);
  };
  return Array.from({ length: AROUND * ACROSS }, (_, n) => {
    const u = ((n % AROUND) + 0.5) / AROUND,
      v = (Math.floor(n / AROUND) + 0.5) / ACROSS,
      x = ((v - 0.5) / (0.5 - SIDEWALL)) * TREAD_HALF,
      side = Math.abs(x);
    const around = Math.max(
      ...GROOVES.map((g) => 1 - smoothstep(GROOVE_HALF * 0.8, GROOVE_HALF * 1.3, Math.abs(x - g))),
    );
    // Wide slots drain the shoulders, fine ones give the ribs in the middle their bite.
    const shoulder = 0.85 * slot(u * 2 + side * 1.6, 0.26) * smoothstep(0.275, 0.29, side),
      rib = 0.5 * slot(u * 2 + side * 4.5, 0.16) * smoothstep(0.045, 0.06, side) * (1 - smoothstep(0.2, 0.215, side));
    const tread = 1 - smoothstep(TREAD_HALF, TREAD_HALF + 0.04, side);
    return { x, u, depth: Math.max(around, shoulder, rib) * tread, noise: patches(u, v), tread };
  });
}

const toByte = (linear: number): number => {
  const c = clamp01(linear);
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
};

/** The look of one tire's tread: its colour and its relief, each sharp and as the eye sees it when it spins. */
export class TreadTexture {
  readonly sharp = { map: texture(AROUND, true), bump: texture(AROUND, false) };
  readonly smeared = { map: texture(1, true), bump: texture(1, false) };

  /**
   * @param rubber colour of the sidewall
   * @param wear on the left edge, in the middle and on the right edge, as seen from behind the car
   * @param baldAt wear at which the tread is gone
   */
  draw(rubber: Color, [left, middle, right]: readonly [number, number, number], baldAt: number): void {
    const texels = (pattern ??= drawPattern());
    const base = [rubber.r, rubber.g, rubber.b];
    for (let row = 0; row < ACROSS; row++) {
      const sum = [0, 0, 0, 0];
      for (let column = 0; column < AROUND; column++) {
        const n = row * AROUND + column,
          { x, u, depth, noise, tread } = texels[n]!;
        // +x is the left of the car.
        const edge = clamp(x / 0.3, -1, 1),
          wear = lerp(middle, edge > 0 ? left : right, smoothstep(0.15, 1, Math.abs(edge)));
        const used = clamp01(wear / baldAt),
          missing = Math.max(0, depth - used);
        const rubbed = lerp(1, treadShade(used) * (1 + (noise - 0.5) * 0.5 * used), tread);
        const dark = 1 - 0.8 * smoothstep(0, 0.35, missing);
        // Past bald, the threads inside come through, in patches first.
        const through = clamp01((wear - baldAt) / (1 - baldAt)),
          cord = tread * (through > 0 ? 1 - smoothstep(through * 1.3 - 0.25, through * 1.3, noise) : 0),
          thread = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin((u * 8 + x * 42) * Math.PI * 2));
        const height = clamp01(1 - missing * 0.9 - cord * (1 - thread) * 0.35 - used * noise * 0.06);
        for (let k = 0; k < 3; k++) {
          const color = lerp(base[k]! * rubbed * dark, CORD[k]! * thread, cord);
          this.sharp.map.image.data![n * 4 + k] = toByte(color);
          sum[k]! += color;
        }
        this.sharp.map.image.data![n * 4 + 3] = 255;
        this.sharp.bump.image.data![n] = Math.round(height * 255);
        sum[3]! += height;
      }
      for (let k = 0; k < 3; k++) this.smeared.map.image.data![row * 4 + k] = toByte(sum[k]! / AROUND);
      this.smeared.map.image.data![row * 4 + 3] = 255;
      this.smeared.bump.image.data![row] = Math.round((sum[3]! / AROUND) * 255);
    }
    for (const { map, bump } of [this.sharp, this.smeared]) map.needsUpdate = bump.needsUpdate = true;
  }

  dispose(): void {
    for (const { map, bump } of [this.sharp, this.smeared]) {
      map.dispose();
      bump.dispose();
    }
  }
}

function texture(width: number, color: boolean): DataTexture {
  const made = new DataTexture(
    new Uint8Array(width * ACROSS * (color ? 4 : 1)),
    width,
    ACROSS,
    color ? RGBAFormat : RedFormat,
  );
  made.wrapS = RepeatWrapping;
  made.magFilter = LinearFilter;
  made.minFilter = LinearMipmapLinearFilter;
  made.generateMipmaps = true;
  made.anisotropy = 8;
  if (color) made.colorSpace = SRGBColorSpace;
  return made;
}
