import type { CarConfigInput } from './index.js';

const everyDamage = {
  tireDamage: { flatSpots: true, wear: true, blowouts: true },
  bodyDamage: { panels: true, glass: true },
  mechanicalDamage: { leaks: true, engine: true, gears: true, gearbox: true, clutch: true, differentials: true },
} as const satisfies CarConfigInput;
const carefree = {
  tireDamage: { flatSpots: false, wear: false, blowouts: false },
  bodyDamage: { panels: false, glass: false },
  mechanicalDamage: { leaks: false, engine: false, gears: false, gearbox: false, clutch: false, differentials: false },
  fuel: { consumption: false },
} as const satisfies CarConfigInput;
/** Lets go gently and keeps pulling while it slides. */
const forgiving = (slidingGrip: number, peakSlipAngle: number) =>
  ({ front: { slidingGrip, peakSlipAngle }, rear: { slidingGrip, peakSlipAngle } }) as const;

/**
 * How a car plays, whichever car it is. Put one after a car: `new Car([presets.muscle, feels.arcade])`.
 * Without one, cars behave like real ones with the driver aids most of them have, and nothing wears or breaks.
 */
export const feels = {
  /** Sticks, turns at any speed, and takes crashes lightly. For pick-up-and-play racing. */
  arcade: {
    ...carefree,
    assists: { abs: true, tractionControl: true, stabilityControl: true },
    surfaces: {
      asphalt: { grip: 1.4 },
      concrete: { grip: 1.35 },
      wet: { grip: 1.15 },
      dirt: { grip: 1.05, digIn: 0 },
      gravel: { grip: 1, digIn: 0 },
      grass: { grip: 0.95, digIn: 0 },
    },
    tires: forgiving(0.95, 10),
    steering: {
      speedLimit: [
        [0, 1],
        [10, 0.78],
        [25, 0.36],
        [50, 0.18],
        [80, 0.12],
      ],
    },
    engine: { thermal: { enabled: false } },
    softBody: { crushStrength: 600_000, wheelDamage: 0 },
  },
  /** Real cars on a good day: more grip, slides that can be caught, and damage that shows but does not end the race. */
  simcade: {
    ...carefree,
    bodyDamage: { panels: true, glass: true },
    assists: { abs: true, tractionControl: true, stabilityControl: true },
    surfaces: {
      asphalt: { grip: 1.15 },
      concrete: { grip: 1.1 },
      wet: { grip: 0.85 },
      grass: { digIn: 0.3 },
      gravel: { digIn: 0.3 },
    },
    tires: forgiving(0.9, 9.5),
    softBody: { crushStrength: 300_000, wheelDamage: 0.1 },
  },
  /** No safety net beyond ABS. Tires start cold. Everything heats up, wears out, runs empty and breaks. */
  simulation: {
    ...everyDamage,
    tires: { front: { thermal: { initialTemperature: 25 } }, rear: { thermal: { initialTemperature: 25 } } },
    assists: { abs: true, tractionControl: false, stabilityControl: false },
    fuel: { consumption: true },
  },
  /** Soft cars that fold up and fall apart, with finer dents. Costs more computing time per car. */
  crash: {
    ...everyDamage,
    bodyDamage: { panels: true, glass: true, toughness: 0.6 },
    softBody: { crushStrength: 130_000, resolution: [8, 5, 14], maxDeformation: 1, wheelDamage: 1, creaseDepth: 0.03 },
  },
  /** Slides that go on for as long as you want. Made for rear-wheel drive. */
  drift: {
    ...carefree,
    assists: { abs: true, tractionControl: false, stabilityControl: false },
    tires: {
      front: { lateralGrip: 1.25, slidingGrip: 0.9, peakSlipAngle: 9 },
      rear: { lateralGrip: 1.02, slidingGrip: 0.95, peakSlipAngle: 12 },
    },
    // A bit lazier, so that a slide is easier to hold.
    chassis: { inertiaScale: [1, 1, 1] },
    // Lock for steering into a slide always reaches as far as the slide, so turning in can stay calm.
    steering: {
      maxAngle: 55,
      speedLimit: [
        [0, 1],
        [10, 0.6],
        [25, 0.27],
        [50, 0.14],
      ],
    },
    drivetrain: { rearDifferential: { type: 'limitedSlip', preload: 150, powerLock: 0.8, coastLock: 0.6 } },
    engine: { thermal: { enabled: false } },
  },
} as const satisfies Record<string, CarConfigInput>;

export type FeelName = keyof typeof feels;
