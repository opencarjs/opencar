import type { CarConfigInput } from './carSchema.js';

const open = { type: 'open' } as const;

/**
 * Ways to drive all four wheels. Layer one over a car: `new Car([presets.gt, awdSystems.rearBiased])`.
 * The cars they make you think of differ from one model and year to the next.
 */
export const awdSystems = {
  /** A mechanical differential that sends torque away from the axle that starts to spin, without any delay. */
  torqueSensing: {
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0.4,
      centerDifferential: { type: 'limitedSlip', preload: 60, powerLock: 0.25, coastLock: 0.2 },
      frontDifferential: open,
      rearDifferential: open,
    },
  },
  /** A fixed split and hardly any locking. Calm on the road, and leaves the rest to traction control. */
  balanced: {
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0.45,
      // 50 N*m in the gearbox, times the final drive.
      centerDifferential: { type: 'limitedSlip', preload: 150, powerLock: 0, coastLock: 0 },
      frontDifferential: open,
      rearDifferential: open,
    },
  },
  /** The rear is always driven, and a fast clutch adds the front: fully when setting off, by need later. */
  rearBiased: {
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0,
      centerDifferential: { type: 'clutch', preload: 0 },
      centerClutch: {
        maxTorque: 4000,
        feed: [
          [0, 0.5],
          [5.5, 0.5],
          [10, 0.4],
        ],
        slipGain: 2500,
        corneringRelease: 0.1,
        response: 0.1,
      },
      frontDifferential: open,
      rearDifferential: open,
    },
  },
  /**
   * Nothing is fixed: the rear is always driven, and a clutch gives the front anything from nothing to half. Drives
   * like a rear-wheel drive car when nothing slips, and can hold a slide.
   */
  fullyVariable: {
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0,
      centerDifferential: { type: 'clutch', preload: 0 },
      centerClutch: {
        maxTorque: 4500,
        feed: [
          [0, 0.5],
          [8, 0.4],
          [20, 0.15],
        ],
        slipGain: 2200,
        corneringRelease: 0.5,
        response: 0.06,
      },
      frontDifferential: open,
      rearDifferential: { type: 'limitedSlip', preload: 90, powerLock: 0.35, coastLock: 0.2 },
    },
  },
  /** From the nineties: rear-wheel drive until the rear spins. Lets go of the front in hard corners. */
  slipDriven: {
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0,
      centerDifferential: { type: 'clutch', preload: 0 },
      centerClutch: { maxTorque: 3000, feed: [[0, 0.1]], slipGain: 1500, corneringRelease: 0.6, response: 0.12 },
      frontDifferential: open,
      rearDifferential: { type: 'limitedSlip', preload: 80, powerLock: 0.35, coastLock: 0.2 },
    },
  },
  /** From 2010: as quick as the one from the nineties was careful. Half to the front for the launch, then mostly rear. */
  launchReady: {
    drivetrain: {
      layout: 'awd',
      frontTorqueSplit: 0,
      centerDifferential: { type: 'clutch', preload: 0 },
      centerClutch: {
        maxTorque: 5000,
        feed: [
          [0, 0.5],
          [12, 0.45],
          [30, 0.2],
        ],
        slipGain: 3500,
        corneringRelease: 0.4,
        response: 0.05,
      },
      frontDifferential: open,
      rearDifferential: { type: 'limitedSlip', preload: 100, powerLock: 0.4, coastLock: 0.25 },
    },
  },
} as const satisfies Record<string, CarConfigInput>;

export type AwdSystemName = keyof typeof awdSystems;
