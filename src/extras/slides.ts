import type { Vector3 } from 'three';

import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp01, lerp, smoothstep } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import type { TireCondition } from '../state/carState.js';

/** Ground at least this loose is thrown about, and leaves dust instead of smoke. */
export const LOOSE = 0.3;
/** From this depth on, in mm, a wheel does not wet itself but hits a puddle. */
const PUDDLE = 2;

/** How far `value` is on its way between two others, 0 to 1. */
export const ramp = (value: number, from: number, to: number): number => clamp01((value - from) / (to - from));

/** How hard a tire slides, 0 to 1. Needs both a sliding tread and real speed between tread and ground. */
export function slideOf(w: Wheel): number {
  if (!w.grounded || w.load <= 0) return 0;
  const speed = w.tire.slidingPower / (w.load * Math.max(0.05, w.groundGrip));
  return ramp(w.tire.slip, 1, 2) * ramp(speed, 0.6, 4);
}

/**
 * How dark a mark the tire leaves on dry ground, 0 to 1. A spot gets darker the longer, harder and faster rubber rubs
 * over it. So wheels that spin as the car sets off leave more than those of a fast car that slides a little.
 * @param speed of the wheel over the ground, in m/s
 */
export function inkOf(w: Wheel, speed: number): number {
  if (!w.grounded || w.load <= 0) return 0;
  const { slip, slidingPower } = w.tire,
    rubbing = slidingPower / (w.load * Math.max(0.05, w.groundGrip)),
    // With nearly all of the grip in use, the rear of the footprint lets go.
    letGo = smoothstep(0.85, 1.5, slip),
    // Slow rubbing leaves the rubber too cold to stick to the road. Loose ground gives way at any speed.
    heat = w.surface.looseness >= LOOSE ? 1 : rubbing / (rubbing + 1.5),
    // 1 is a locked wheel, which drags its whole footprint over each spot.
    dragged = rubbing / Math.max(speed, 0.3);
  return letGo * (1 - Math.exp(-5 * heat * dragged * Math.min(2, w.load / w.usualLoad)));
}

/** How much of the road a dirty tire covers with what comes off it, 0 to 1. */
export const tracksOf = ({ grounded, load, tire }: Wheel): number =>
  grounded && load > 0 ? smoothstep(0, 0.7, tire.coat.excess) : 0;

/** Metres from the front to the rear edge of the footprint. Its ends carry little, so it is shorter than it looks. */
export const footprintOf = ({ deflection, rollingRadius }: Wheel): number =>
  0.75 * 2 * Math.sqrt(2 * rollingRadius * deflection);

/** Middle of a wheel in the world, also in the air, where its contact point stays behind. */
export function hubOf(
  { position, quaternion }: CarSimulation,
  { restPosition: at, compression }: Wheel,
  out: Vector3,
): Vector3 {
  return out
    .set(at.x, at.y + compression, at.z)
    .applyQuaternion(quaternion)
    .add(position);
}

/** Lowest point of a wheel in the world, which is where it touches the ground if it does. */
export function footOf(car: CarSimulation, w: Wheel, out: Vector3): Vector3 {
  if (w.grounded) return out.copy(w.contactPoint);
  hubOf(car, w, out).y -= w.rollingRadius;
  return out;
}

/** How wet the ground under a wheel is, 0 to 1. */
export const wetnessOf = (w: Wheel): number => (w.surfaceName === 'wet' ? 1 : w.wet.amount);

/**
 * What a wheel throws into the air, and where each is in a {@link Thrown}. Clouds come first and go from 0 to about
 * 1.5, the rest is in pieces per second.
 */
export const AT = {
  /** Burnt rubber. */
  smoke: 0,
  /** From loose ground. */
  dust: 1,
  /** From wet roads. */
  spray: 2,
  /** Water that is pushed out of a puddle to the sides, 0 to 1. */
  splash: 3,
  /** Fine water that hangs in the air behind a fast car, 0 to 1. */
  mist: 4,
  /** Little rolls of rubber that a sliding tire leaves on dry pavement. */
  crumbs: 5,
  /** Pieces of a burst tire that is coming apart. */
  chunks: 6,
  /** Stones, earth, blades of grass or snow. */
  dirt: 7,
  /** Drops of water. */
  drops: 8,
  /** From a bare rim on hard ground. */
  sparks: 9,
} as const;
/** Plain numbers in one array, because this is worked out for every wheel in every frame and must not make garbage. */
export type Thrown = Float64Array;
export const nothing = (): Thrown => new Float64Array(Object.keys(AT).length);

/**
 * Works out what a wheel throws up right now, and writes it into `out`.
 * @param speed of the car, in m/s
 * @param slide how hard the tire slides, from {@link slideOf}
 */
export function thrownBy(w: Wheel, condition: TireCondition, speed: number, slide: number, out: Thrown): Thrown {
  out.fill(0);
  const { coat, temperature } = w.tire;
  if (!w.grounded || w.load <= 0) {
    // In the air, a spinning wheel lets go of its dirt.
    out[AT.dirt] = 40 * coat.amount * ramp(Math.abs(w.spin) * w.rollingRadius, 4, 30);
    return out;
  }
  const { looseness } = w.surface,
    turning = Math.max(speed, Math.abs(w.spin) * w.rollingRadius),
    wet = wetnessOf(w),
    gone = condition === 'gone';
  if (condition === 'blown') out[AT.chunks] = ramp(turning, 2, 25) * (5 + 25 * w.tire.shredded);
  // Loose ground swallows the water.
  const standing = looseness < LOOSE ? w.waterDepth : w.waterDepth * 0.3,
    splash = ramp(standing, PUDDLE, PUDDLE * 3) * ramp(speed, 4, 24);
  out[AT.splash] = splash;
  if (looseness >= LOOSE) {
    // Dust rises all along the way, and not from mud.
    out[AT.dust] = Math.max(slide, 1.8 * looseness * ramp(speed, 7, 30)) * lerp(1, 0.15, wet);
    out[AT.dirt] = looseness * (30 * ramp(turning, 4, 30) + 60 * slide);
    return out;
  }
  // What a dirty tire brought along comes off on the road.
  out[AT.dirt] = coat.excess * (55 * ramp(turning, 2, 20) + 60 * slide);
  out[AT.dust] = coat.excess * 0.9 * ramp(speed, 4, 25) * (1 - wet);
  out[AT.spray] = wet * (1.5 * ramp(turning, 5, 32) + 0.3 * slide);
  // The rear of the car pulls it up.
  if (w.axle === 'rear') out[AT.mist] = wet * ramp(speed, 12, 45);
  out[AT.drops] = wet * (130 * ramp(turning, 4, 30) + 40 * slide) + 260 * splash;
  // Cold rubber hardly smokes, wet rubber even less, and steel not at all.
  if (!gone) out[AT.smoke] = slide * (0.5 + ramp(temperature, 70, 170)) * lerp(1, 0.06, wet);
  if (w.surfaceName === 'ice') return out;
  if (gone) out[AT.sparks] = lerp(1, 0.4, wet) * (420 * ramp(turning, 1.5, 22) + 200 * slide);
  else out[AT.crumbs] = (1 - wet) * slide * (14 + 30 * ramp(temperature, 80, 180));
  return out;
}
