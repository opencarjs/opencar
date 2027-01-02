import type { SurfaceConfig } from '../config/index.js';
import { clamp01, smoothstep } from './math.js';
import type { Wheel } from './Wheel.js';

/** Metres that a tire rolls on loose ground until its tread is mostly full. */
const FILLS_OVER = 10;
/** Pull at the edge of a spinning tire, in m/s^2, that throws most of it off within a second. */
const THROWS_OFF = 4000;
/** A wet road washes tires clean this many times faster, on top of what a dry one does. */
const WASHES = 4;
/** Wet ground sticks this much better than dry ground. */
const MUDDY = 0.7;
/** Degrees times seconds after which most of the snow in a tread has melted. */
const MELTS = 1500;
/** More than this between rubber and road makes no difference: the tire already rolls on dirt alone. */
const COVERED = 0.5;

/** What sticks to a tire. */
export interface Coat {
  /** How full the tread is, from 0 (clean) to 1. */
  amount: number;
  /** Ground that it comes from, by its name in `config.surfaces`. Empty on a tire that never left the road. */
  of: string;
  /** How much of it is too much for the ground here. This lies between rubber and road, and comes off. */
  excess: number;
  /** Multiplies the grip. */
  grip: number;
}
export const noCoat = (): Coat => ({ amount: 0, of: '', excess: 0, grip: 1 });

/** How full of this ground the tread gets when it is dry. */
const sticks = ({ sticks: share, looseness }: SurfaceConfig): number =>
  share ?? (looseness >= 0.3 ? 0.7 * looseness : 0);

/**
 * Fills the tread on loose ground, and cleans it on hard ground, in water, by spinning, and by melting snow.
 * @param speed of the tire over the ground, in m/s
 * @param sliding speed of the tread over the ground, in m/s
 * @param from ground that the coat is from
 */
export function gather(
  coat: Coat,
  { grounded, surface, surfaceName, wet, spin, tire, tireConfig }: Wheel,
  speed: number,
  sliding: number,
  from: SurfaceConfig | undefined,
  dt: number,
): void {
  // A bare rim carries nothing.
  if (tire.bare > 0.5) {
    coat.amount = coat.excess = 0;
    coat.grip = 1;
    return;
  }
  const holds = grounded ? Math.min(1, sticks(surface) * (1 + MUDDY * wet.amount)) : 0;
  if (coat.amount === 0 && holds === 0) return;
  const { radius, coat: config } = tireConfig,
    tread = Math.abs(spin) * radius,
    // Another ground first rubs off what is more than it leaves itself.
    filling = holds > 0 ? Math.max(speed, tread) / FILLS_OVER : 0;
  if (filling > 0 && coat.amount <= holds * 1.1 + 0.02) coat.of = surfaceName;
  let losing = (spin * spin * radius) / THROWS_OFF;
  if (grounded && holds === 0) losing += ((tread + 2 * sliding) / config.cleansOver) * (1 + WASHES * wet.amount);
  if (from?.temperature !== undefined && from.temperature < 1) losing += Math.max(0, tire.temperature) / MELTS;
  // Implicit, so that it ends up right however fast the wheel spins.
  coat.amount = clamp01((coat.amount + dt * filling * holds) / (1 + dt * (filling + losing)));
  if (holds === 0 && coat.amount < 0.005) coat.amount = 0;
  coat.excess = grounded ? Math.max(0, coat.amount - holds) : 0;
  coat.grip = 1 - config.gripLoss * smoothstep(0, COVERED, coat.excess);
}
