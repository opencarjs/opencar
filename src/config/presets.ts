import type { CarConfigInput } from './carSchema.js';

/** Starting points to pass to `new Car()` or layer under your own config. */
export const presets = {
  /** The defaults: a rear-drive coupe with a 3.0 turbo straight-six. */
  gt: {},

  /** Front-drive, turbocharged four-cylinder. */
  hotHatch: {
    name: 'Hot Hatch',
    chassis: { mass: 1290, frontWeight: 0.61, centerOfMassHeight: 0.5, length: 4.1, height: 1.38, width: 1.8 },
    engine: {
      torqueCurve: [
        [0, 90],
        [1000, 150],
        [2000, 190],
        [3500, 212],
        [5000, 215],
        [6200, 196],
        [7000, 160],
      ],
      limiterRpm: 6800,
      inertia: 0.13,
      turbo: { enabled: true, torqueGain: 0.75, spoolTime: 0.3, fullBoostRpm: 2900 },
    },
    transmission: { launchRpm: 3600, upshiftRpmFull: 6500, downshiftRpmFull: 3300, finalDrive: 3.9 },
    drivetrain: { layout: 'fwd', frontDifferential: { type: 'limitedSlip', preload: 40, powerLock: 0.3 } },
    suspension: { front: { antiRollBar: 13_500 }, rear: { antiRollBar: 33_000, springRate: 32_000 } },
    tires: { front: { lateralGrip: 1.16 }, rear: { width: 0.235, radius: 0.33, lateralGrip: 1.14 } },
    audio: { engine: { model: '2.0-tsi-ea888' } },
    visuals: { paint: '#1f6fd6' },
  },

  /** Big cross-plane V8, soft suspension. Try it with `assists.tractionControl` off. */
  muscle: {
    name: 'Muscle',
    chassis: {
      mass: 1690,
      frontWeight: 0.55,
      centerOfMassHeight: 0.52,
      length: 4.75,
      wheelbase: 2.75,
      width: 1.92,
      height: 1.37,
    },
    engine: {
      torqueCurve: [
        [0, 250],
        [1000, 430],
        [2500, 540],
        [4400, 617],
        [5500, 590],
        [6000, 560],
        [6500, 500],
        [7000, 380],
      ],
      idleRpm: 720,
      limiterRpm: 6500,
      inertia: 0.26,
      frictionTorque: 32,
      turbo: { enabled: false },
      // An iron V8 is heavy, and needs a big radiator.
      thermal: {
        heatCapacity: 95_000,
        coolantHeatCapacity: 45_000,
        radiator: { coolingAtRest: 450, coolingPerSpeed: 75 },
      },
    },
    transmission: {
      gears: [2.97, 2.07, 1.43, 1, 0.8, 0.62],
      finalDrive: 3.55,
      shiftTime: 0.15,
      launchRpm: 3200,
      clutchTorque: 980,
      upshiftRpmFull: 6200,
      downshiftRpmFull: 3200,
      thermal: { coolingPerSpeed: 4 },
    },
    suspension: {
      front: { springRate: 32_000, bumpDamping: 2100, reboundDamping: 3500, antiRollBar: 30_000 },
      rear: { springRate: 33_000, bumpDamping: 2100, reboundDamping: 3500, antiRollBar: 12_000 },
    },
    brakes: { front: { maxTorque: 3000 }, rear: { maxTorque: 1700 } },
    aero: { dragArea: 0.8 },
    tires: {
      front: { width: 0.255, lateralGrip: 1.16 },
      rear: { width: 0.305, longitudinalGrip: 1.28, lateralGrip: 1.22 },
    },
    audio: { engine: { model: 'muscle-v8' } },
    visuals: { paint: '#22262c', caliper: '#c0261c' },
  },

  /** All-wheel-drive turbo on long-travel suspension and gravel tires. */
  rally: {
    name: 'Rally',
    chassis: {
      mass: 1260,
      frontWeight: 0.55,
      centerOfMassHeight: 0.5,
      length: 4.15,
      groundClearance: 0.2,
      height: 1.42,
    },
    engine: {
      torqueCurve: [
        [0, 90],
        [1000, 160],
        [2500, 235],
        [4000, 260],
        [5500, 245],
        [6800, 200],
        [7500, 150],
      ],
      limiterRpm: 7300,
      inertia: 0.11,
      turbo: { enabled: true, torqueGain: 0.8, spoolTime: 0.3, fullBoostRpm: 3000 },
    },
    transmission: {
      gears: [3.1, 2.25, 1.75, 1.4, 1.14, 0.95],
      finalDrive: 4.2,
      shiftTime: 0.06,
      clutchEngageTime: 0.05,
      clutchTorque: 800,
      launchRpm: 3200,
      upshiftRpmFull: 7000,
    },
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0.5,
      frontDifferential: { type: 'limitedSlip', preload: 60, powerLock: 0.35, coastLock: 0.2 },
      centerDifferential: { type: 'limitedSlip', preload: 120, powerLock: 0.5, coastLock: 0.4 },
    },
    steering: { maxAngle: 42, rate: 220 },
    suspension: {
      front: {
        springRate: 29_000,
        bumpTravel: 0.14,
        droopTravel: 0.15,
        rideHeight: 0.05,
        antiRollBar: 7000,
        bumpDamping: 2700,
        reboundDamping: 4000,
      },
      rear: {
        springRate: 29_000,
        bumpTravel: 0.14,
        droopTravel: 0.15,
        rideHeight: 0.05,
        antiRollBar: 7000,
        bumpDamping: 2700,
        reboundDamping: 4000,
      },
    },
    tires: {
      front: { width: 0.215, peakSlipAngle: 11.5, peakSlipRatio: 0.16, slidingGrip: 0.92 },
      rear: { width: 0.215, radius: 0.33, peakSlipAngle: 10, peakSlipRatio: 0.16, slidingGrip: 0.92 },
    },
    aero: { dragArea: 0.8 },
    assists: { abs: false, tractionControl: false, stabilityControl: false },
    audio: { engine: { model: 'rally-five-cylinder' }, transmission: { straightCut: 0.9, whineVolume: 0.8 } },
    visuals: { paint: '#f2f3ee', rim: '#e9e6da' },
  },
} as const satisfies Record<string, CarConfigInput>;

export type PresetName = keyof typeof presets;
