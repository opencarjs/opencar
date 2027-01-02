import { engineModelIds } from '../audio/engineModels.js';
import {
  array,
  bool,
  color,
  curve,
  type DeepInput,
  type Infer,
  list,
  num,
  object,
  oneOf,
  optional,
  record,
  text,
  unit,
  vec3,
} from './schema.js';

const volume = (value: number) => num(value, { min: 0, max: 4 });
const positive = (value: number, u = '') => num(value, { min: 1e-6, unit: u });
const nonNegative = (value: number, u = '') => num(value, { min: 0, unit: u });
const degrees = (value: number, limit = 90) => num(value, { min: -limit, max: limit, unit: 'deg' });

const suspensionTypes = [
  'independent',
  'macPherson',
  'doubleWishbone',
  'multiLink',
  'solidAxle',
  'leafSpring',
] as const;
export type SuspensionType = (typeof suspensionTypes)[number];

const suspension = (d: {
  spring: number;
  bump: number;
  rebound: number;
  arb: number;
  camber: number;
  toe: number;
  rollCenter: number;
  antiPitch: number;
}) =>
  object({
    /**
     * How the wheels are held. Sets the numbers that come with the design: `camber`, `camberGain`, `toe`, `bumpSteer`,
     * `rollCenterHeight`, `antiPitch`, `beamMass`, `springSpacing`, `springFriction` and `windUp`. What you give next
     * to it goes first. `solidAxle` and `leafSpring` join both wheels with a beam, so that a bump under one also
     * moves the other.
     */
    type: oneOf(suspensionTypes, 'independent'),
    /** Wheel rate. Ride height is held constant when you change it. */
    springRate: positive(d.spring, 'N/m'),
    /** Raises (+) or lowers (-) the body relative to the design ride height. */
    rideHeight: num(0, { min: -0.15, max: 0.3, unit: 'm' }),
    /** Compression available before the bump stop. */
    bumpTravel: num(0.075, { min: 0.01, max: 0.6, unit: 'm' }),
    /** Extension available before the wheel hangs. */
    droopTravel: num(0.095, { min: 0.01, max: 0.6, unit: 'm' }),
    /** Extra stiffness once travel is used up. */
    bumpStopRate: nonNegative(160_000, 'N/m'),
    /** Compression damping at low shaft speed. */
    bumpDamping: nonNegative(d.bump, 'N*s/m'),
    /** Extension damping at low shaft speed. */
    reboundDamping: nonNegative(d.rebound, 'N*s/m'),
    /** Shaft speed at which the damper blows off to its high-speed rate. */
    damperKnee: positive(0.18, 'm/s'),
    /** High-speed damping as a fraction of low-speed damping. */
    highSpeedDamping: unit(0.45),
    /** Anti-roll bar rate per metre of left/right travel difference. */
    antiRollBar: nonNegative(d.arb, 'N/m'),
    /** Static camber. Negative leans the top of the tire inboard. */
    camber: degrees(d.camber, 20),
    /** Camber change per metre of compression. */
    camberGain: num(-18, { min: -200, max: 200, unit: 'deg/m' }),
    /** Static toe. Positive is toe-in. */
    toe: degrees(d.toe, 10),
    /** Toe-in gained per metre of compression. A joined axle turns as a whole when the car leans. */
    bumpSteer: num(0, { min: -60, max: 60, unit: 'deg/m' }),
    /** Height at which lateral force enters the body. Higher means less roll, more jacking. */
    rollCenterHeight: num(d.rollCenter, { min: -0.3, max: 0.6, unit: 'm' }),
    /** Slope of the links in side view. More means less dive under braking and less squat under power. */
    antiPitch: num(d.antiPitch, { min: -0.5, max: 0.5 }),
    /** Mass of the beam between two joined wheels, with its differential. Part of `chassis.mass`. */
    beamMass: num(0, { min: 0, max: 5000, unit: 'kg' }),
    /** Distance between the springs of a joined axle, as a share of the track. Closer springs resist leaning less. */
    springSpacing: num(1, { min: 0.1, max: 1.2 }),
    /** Friction between the leaves of a spring, per wheel. Small bumps then do not move it at all. */
    springFriction: nonNegative(0, 'N'),
    /** How far drive and brakes move a wheel forwards or back, by twisting the axle on its springs. Makes it hop. */
    windUp: num(0, { min: 0, max: 0.05, unit: 'm/kN' }),
  });

const tire = (d: { width: number; radius: number; grip: number; peak: number }) =>
  object({
    /** Unloaded outer radius. */
    radius: num(d.radius, { min: 0.1, max: 2, unit: 'm' }),
    width: num(d.width, { min: 0.05, max: 1.5, unit: 'm' }),
    rimRadius: num(0.235, { min: 0.05, max: 1.8, unit: 'm' }),
    /** Unsprung mass of one corner: wheel, tire, hub and brake. */
    mass: positive(36, 'kg'),
    /** Spin inertia of wheel, tire and disc. */
    inertia: positive(1.25, 'kg*m^2'),
    /** Peak friction coefficient while driving or braking. */
    longitudinalGrip: nonNegative(d.grip * 1.07),
    /** Peak friction coefficient while cornering. */
    lateralGrip: nonNegative(d.grip),
    /** Slip ratio at which longitudinal grip peaks. Lower is snappier. */
    peakSlipRatio: num(0.095, { min: 0.01, max: 1 }),
    /** Slip angle at which lateral grip peaks. Lower is snappier. */
    peakSlipAngle: num(d.peak, { min: 0.5, max: 45, unit: 'deg' }),
    /** Grip left when fully sliding, as a fraction of peak. Lower makes breakaway sharper. */
    slidingGrip: num(0.82, { min: 0.05, max: 0.999 }),
    /** Pacejka curvature factor E. Lower gives a flatter top. */
    curvature: num(-1, { min: -10, max: 0.99 }),
    /** Additional friction lost per m/s of sliding speed. */
    slidingSpeedFalloff: num(0.006, { min: 0, max: 0.2, unit: '1/(m/s)' }),
    /** Load at which the grip coefficients apply. */
    nominalLoad: positive(3600, 'N'),
    /** Friction lost when load doubles from nominal. */
    loadSensitivity: unit(0.15),
    /** Distance rolled before longitudinal force builds. */
    longitudinalRelaxation: num(0.25, { min: 0.05, max: 3, unit: 'm' }),
    /** Distance rolled before lateral force builds. */
    lateralRelaxation: num(0.4, { min: 0.05, max: 3, unit: 'm' }),
    /** Side force from leaning the tire, as equivalent slip angle per unit camber. */
    camberThrust: num(0.07, { min: 0, max: 1 }),
    rollingResistance: num(0.012, { min: 0, max: 1 }),
    /** Radial stiffness of the carcass. */
    verticalStiffness: positive(235_000, 'N/m'),
    verticalDamping: nonNegative(450, 'N*s/m'),
    thermal: object({
      enabled: bool(true),
      initialTemperature: num(65, { unit: 'degC' }),
      /** Energy to heat the tread by one degree. */
      heatCapacity: positive(9000, 'J/K'),
      /** Share of sliding power that ends up in this tire. */
      slipHeating: unit(0.5),
      coolingAtRest: nonNegative(12, 'W/K'),
      coolingPerSpeed: nonNegative(1.5, 'W/K per m/s'),
      /** Heat that passes between tread and road. */
      roadContact: nonNegative(10, 'W/K'),
      /** Grip multiplier against tread temperature. */
      grip: curve('degC', 'multiplier', [
        [0, 0.88],
        [25, 0.97],
        [50, 1],
        [110, 1],
        [150, 0.88],
        [220, 0.65],
      ]),
    }),
    /** How the tread wears off. It only does with `tireDamage.wear` on. */
    wear: object({
      /** Tread fraction lost per megajoule of sliding. At the default, tires last many minutes of donuts. */
      rate: nonNegative(0.04, '1/MJ'),
      /** Wear at which the tread is gone. From there on the cords show, until at 1 the tire is worn through. */
      baldAt: num(0.8, { min: 0.05, max: 0.99 }),
      /** Grip multiplier against wear, from 0 (new) to 1 (worn through). See also `baldLoss` in `surfaces`. */
      grip: curve('wear', 'multiplier', [
        [0, 1],
        [0.7, 0.95],
        [1, 0.6],
      ]),
    }),
    /** How it copes with water on the road, see `car.emit('rain', { water })`. Worn tires do worse. */
    water: object({
      /** Speed from which a new tire begins to float on deep water. Wide tires and light cars want less. */
      floatSpeed: positive(23, 'm/s'),
      /** Depth of water that new tread and the pores of the road take up, so that nothing floats. */
      drains: nonNegative(1, 'mm'),
      /** Share of the grip that a floating tire keeps. */
      floatGrip: unit(0.08),
    }),
    /** What loose ground leaves in the tread, as `sticks` in `surfaces` says. It comes off again on the road. */
    coat: object({
      /** Share of the grip that is lost on hard ground while dirt or snow lies between it and the rubber. */
      gripLoss: unit(0.2),
      /** Distance on a dry road after which about a third is left. Speed, sliding and water shorten it. */
      cleansOver: positive(90, 'm'),
    }),
    /** How flat spots form. They only do with `tireDamage.flatSpots` on. */
    flatSpots: object({
      /** Depth lost per megajoule of sliding while locked. */
      rate: nonNegative(0.008, 'm/MJ'),
      /** Rolling resistance added per metre of depth. */
      rollingResistance: nonNegative(3.5, '1/m'),
      /** Grip lost while the deepest possible spot lies on the road. Shallower ones lose less. */
      gripLoss: unit(0.5),
      /** Depth that counts as a flat spot in `car.state` and fires the event. */
      minDepth: positive(0.001, 'm'),
    }),
    /** What bursts a tire, and how it drives then. Only `car.blowTire()` bursts one unless `tireDamage.blowouts` is on. */
    blowout: object({
      /** Tread temperature that harms it. It bursts after a second or two, sooner if hotter. Half a minute of donuts stays below the default. */
      temperature: positive(260, 'degC'),
      /** Load from a kerb or a landing that bursts it. */
      impactLoad: positive(42_000, 'N'),
      /** Slower than this, kerbs do no harm. */
      impactSpeed: nonNegative(10, 'm/s'),
      /** Flat spot depth that wears it through. So does `wear` reaching 1. */
      flatSpotDepth: positive(0.009, 'm'),
      /** Grip that is left, as a fraction. */
      grip: unit(0.4),
      /** Vertical stiffness that is left, as a fraction. */
      stiffness: num(0.08, { min: 0.01, max: 1 }),
      /** Added rolling resistance. */
      rollingResistance: nonNegative(0.12),
      /** How far a burst tire stays on the wheel before it comes off, in metres. Spinning counts too. 0 keeps it on. */
      staysOnFor: nonNegative(250, 'm'),
      /** Grip that is left on the bare rim, as a fraction. */
      rimGrip: unit(0.25),
      /** Added rolling resistance on the bare rim. */
      rimRollingResistance: nonNegative(0.05),
    }),
  });

const beam = (d: { intensity: number; range: number; angle: number; tilt: number }) =>
  object({
    intensity: nonNegative(d.intensity),
    range: positive(d.range, 'm'),
    /** Half the width of the cone. */
    angle: num(d.angle, { min: 1, max: 89, unit: 'deg' }),
    /** How far it points down. */
    tilt: num(d.tilt, { min: -45, max: 89, unit: 'deg' }),
  });

const brake = (d: { torque: number; radius: number; mass: number; cooling: number }) =>
  object({
    /** Torque per wheel at full pedal with a fresh, warm brake. */
    maxTorque: nonNegative(d.torque, 'N*m'),
    discRadius: num(d.radius, { min: 0.05, max: 1, unit: 'm' }),
    /** Disc mass. Lighter discs heat up faster. */
    discMass: positive(d.mass, 'kg'),
    specificHeat: positive(480, 'J/(kg*K)'),
    coolingAtRest: nonNegative(d.cooling, 'W/K'),
    coolingPerSpeed: nonNegative(d.cooling * 0.22, 'W/K per m/s'),
    /** Radiating area. Dominates cooling once the disc glows. */
    radiatingArea: nonNegative(0.11, 'm^2'),
  });

const driveLayouts = ['rwd', 'fwd', 'awd'] as const;
export type DriveLayout = (typeof driveLayouts)[number];
const enginePositions = ['front', 'middle', 'rear'] as const;
export type EnginePosition = (typeof enginePositions)[number];

const differential = <const T extends string>(
  types: readonly T[],
  type: NoInfer<T>,
  preload: number,
  power: number,
  coast: number,
) =>
  object({
    type: oneOf(types, type),
    /** Locking torque that is always present. */
    preload: nonNegative(preload, 'N*m'),
    /** Extra locking per unit of drive torque. */
    powerLock: num(power, { min: 0, max: 5 }),
    /** Extra locking per unit of engine-braking torque. */
    coastLock: num(coast, { min: 0, max: 5 }),
    /** Heat from wheels that turn at different speeds. */
    thermal: object({
      enabled: bool(true),
      initialTemperature: num(50, { min: -100, max: 300, unit: 'degC' }),
      heatCapacity: positive(5_000, 'J/K'),
      coolingAtRest: nonNegative(5, 'W/K'),
      coolingPerSpeed: nonNegative(0.8, 'W/K per m/s'),
      /** Multiplies the locking torque of a `limitedSlip` one, against its temperature. */
      locking: curve('degC', 'multiplier', [
        [140, 1],
        [180, 0.75],
        [240, 0.3],
      ]),
    }),
    /** Temperature that harms it, sooner if hotter. Only with `mechanicalDamage.differentials` on. */
    damageTemperature: positive(140, 'degC'),
  });

const surface = object({
  /** Multiplies tire grip. */
  grip: nonNegative(1),
  /** Added to the tire's own rolling resistance. */
  rollingResistance: nonNegative(0),
  /** Height of procedural bumps. */
  roughness: num(0, { min: 0, max: 0.2, unit: 'm' }),
  /** 0 squeals like pavement, 1 crunches like gravel. */
  looseness: unit(0),
  /** Extra sideways grip of tires that plough into the ground while the car slides broadside. Enough of it rolls the car. */
  digIn: nonNegative(0),
  /** Share of the grip that a bald tire loses here. Tread clears water away and bites into loose ground. */
  baldLoss: unit(0),
  /** Share of the grip that is left when it rains. */
  wetGrip: num(0.75, { min: 0, max: 2 }),
  /** How full of it the tread of a tire gets, more when it is wet. Left out, it follows from `looseness`. */
  sticks: optional(unit(0)),
  /** Colour of what sticks to tires, and of the tracks that they then leave on the road. */
  color: color('#66543f'),
  /** Set this where the ground does not follow `simulation.roadTemperature`. */
  temperature: optional(num(0, { min: -100, max: 300, unit: 'degC' })),
});

export const carSchema = object({
  name: text('OpenCar GT'),

  chassis: object({
    /** Kerb mass including wheels. */
    mass: num(1380, { min: 50, max: 100_000, unit: 'kg' }),
    /** Share of the whole car's weight on the front axle, wheels included, as in data sheets. */
    frontWeight: num(0.52, { min: 0.05, max: 0.95 }),
    centerOfMassHeight: num(0.46, { min: 0.05, max: 5, unit: 'm' }),
    wheelbase: num(2.6, { min: 0.5, max: 20, unit: 'm' }),
    trackFront: num(1.54, { min: 0.3, max: 6, unit: 'm' }),
    trackRear: num(1.56, { min: 0.3, max: 6, unit: 'm' }),
    length: num(4.38, { min: 0.5, max: 30, unit: 'm' }),
    width: num(1.84, { min: 0.3, max: 6, unit: 'm' }),
    height: num(1.3, { min: 0.2, max: 6, unit: 'm' }),
    groundClearance: num(0.13, { min: 0.01, max: 2, unit: 'm' }),
    /**
     * Scales the inertia computed from mass and size, as pitch, yaw, roll. Engine and people sit near the middle, so
     * a car turns more willingly than a box of its size.
     */
    inertiaScale: vec3([1, 0.85, 1], { min: 0.05, max: 20 }),
  }),

  engine: object({
    /**
     * Where the engine sits. Sets `chassis.frontWeight` and `chassis.inertiaScale` to what is usual for it and for
     * `drivetrain.layout`, unless given next to it. Give the layout first, or in the same config. Also decides which
     * crashes reach engine and gearbox.
     */
    position: oneOf(enginePositions, 'front'),
    /** Full-throttle crank torque without boost. */
    torqueCurve: curve('rpm', 'N*m', [
      [0, 90],
      [1000, 150],
      [2000, 195],
      [3500, 228],
      [5000, 236],
      [6500, 228],
      [7200, 208],
      [7900, 165],
    ]),
    idleRpm: num(850, { min: 100, max: 5000, unit: 'rpm' }),
    /** The limiter cuts ignition here. */
    limiterRpm: num(7600, { min: 500, max: 30_000, unit: 'rpm' }),
    /** Revs must fall this far before ignition returns. */
    limiterHysteresis: num(160, { min: 1, max: 5000, unit: 'rpm' }),
    /** Crank and flywheel inertia. Lower revs up and down faster. */
    inertia: positive(0.16, 'kg*m^2'),
    /** Constant part of engine braking. */
    frictionTorque: nonNegative(18, 'N*m'),
    /** Engine braking added per 1000 rpm. */
    frictionPer1000Rpm: nonNegative(5.5, 'N*m'),
    /** Time constant of the throttle body. */
    throttleResponse: num(0.04, { min: 0, max: 2, unit: 's' }),
    /** Below this the engine dies, if `transmission.autoClutch` is off. */
    stallRpm: num(350, { min: 0, max: 5000, unit: 'rpm' }),
    turbo: object({
      enabled: bool(true),
      /** Torque added at full boost, as a fraction of the torque curve. */
      torqueGain: num(0.55, { min: 0, max: 5 }),
      /** Time constant for building boost. */
      spoolTime: num(0.35, { min: 0.01, max: 10, unit: 's' }),
      /** Rpm at which full boost becomes available. */
      fullBoostRpm: num(3200, { min: 100, max: 30_000, unit: 'rpm' }),
    }),
    /** Heat of the engine and its coolant. */
    thermal: object({
      enabled: bool(true),
      /** Of engine and coolant after a reset. Lower it for a cold start. */
      initialTemperature: num(90, { min: -100, max: 300, unit: 'degC' }),
      /** Heat left in the engine per unit of work done by combustion. The exhaust takes the rest. */
      wasteHeat: nonNegative(0.7),
      /** Energy to heat the metal and oil by one degree. */
      heatCapacity: positive(60_000, 'J/K'),
      coolantHeatCapacity: positive(28_000, 'J/K'),
      /** Heat that passes between engine and coolant. */
      coolantContact: nonNegative(6000, 'W/K'),
      /** Heat that the engine gives straight to the air. */
      airContact: nonNegative(15, 'W/K'),
      radiator: object({
        /** With the fan running. */
        coolingAtRest: nonNegative(300, 'W/K'),
        coolingPerSpeed: nonNegative(45, 'W/K per m/s'),
        /** Coolant temperature at which the thermostat starts to let coolant through. */
        opens: num(82, { min: -100, max: 300, unit: 'degC' }),
        fullyOpen: num(95, { min: -100, max: 300, unit: 'degC' }),
      }),
      /** Engine torque multiplier against coolant temperature. */
      torque: curve('degC', 'multiplier', [
        [-20, 0.8],
        [40, 0.95],
        [70, 1],
        [115, 1],
        [125, 0.8],
        [140, 0.45],
        [200, 0],
      ]),
    }),
    /** What harms the engine, and how it runs then. It only takes harm with `mechanicalDamage.engine` on. */
    damage: object({
      /** Temperature of the metal that harms it, sooner if hotter. */
      temperature: positive(165, 'degC'),
      /** Revs that harm it, as a multiple of `limiterRpm`. Shifting down too far gets there. */
      overRev: num(1.15, { min: 1, max: 10 }),
      /** Torque left just before it seizes, as a fraction. */
      torque: unit(0.5),
      /** Multiplies friction once the oil is gone. */
      dryFriction: num(3, { min: 1, max: 100 }),
    }),
  }),

  fuel: object({
    /** The engine empties the tank, and stops when nothing is left. */
    consumption: bool(false),
    /** How fast, compared to a real car. Short races want more than 1. */
    rate: num(1, { min: 0, max: 1000 }),
    capacity: positive(60, 'l'),
    /** `chassis.mass` counts a full tank. The car gets lighter as it empties. */
    density: nonNegative(0.745, 'kg/l'),
    energy: positive(32e6, 'J/l'),
    /** Share of that energy that turns the crank, before friction. */
    efficiency: num(0.37, { min: 0.01, max: 1 }),
    /** Where the tank is, in the car's frame. Hits near it can make it leak. */
    tank: vec3([0, 0.35, -1.25], { min: -20, max: 20, unit: 'm' }),
    /** Level from which it counts as low. Hard driving then starves the engine now and then. */
    reserve: unit(0.1),
  }),

  transmission: object({
    mode: oneOf(['automatic', 'manual'], 'automatic'),
    /** Forward ratios, first gear first. */
    gears: list([3.62, 2.25, 1.58, 1.2, 0.97, 0.8], { min: 0.05, max: 50 }),
    reverse: num(3.4, { min: 0.05, max: 50 }),
    finalDrive: num(3.73, { min: 0.1, max: 50 }),
    efficiency: num(0.92, { min: 0.1, max: 1 }),
    /** Time with no drive while changing gear. */
    shiftTime: num(0.1, { min: 0, max: 3, unit: 's' }),
    /** Time to feed the clutch back in afterwards. */
    clutchEngageTime: num(0.08, { min: 0, max: 3, unit: 's' }),
    clutchTorque: positive(620, 'N*m'),
    /** Heat and wear of the clutch. Both come from slipping. */
    clutch: object({
      thermal: object({
        enabled: bool(true),
        initialTemperature: num(70, { min: -100, max: 500, unit: 'degC' }),
        /** Energy to heat disc, pressure plate and flywheel by one degree. */
        heatCapacity: positive(7_000, 'J/K'),
        coolingAtRest: nonNegative(15, 'W/K'),
        coolingPerSpeed: nonNegative(1.2, 'W/K per m/s'),
        /** Multiplies `clutchTorque`, against temperature. */
        friction: curve('degC', 'multiplier', [
          [250, 1],
          [350, 0.8],
          [550, 0.45],
        ]),
      }),
      /** What wears it out. Only with `mechanicalDamage.clutch` on. */
      damage: object({
        /** Energy that a new one takes before it is worn through, if it never runs hot. */
        life: positive(150e6, 'J'),
        /** Temperature that burns it, sooner if hotter. */
        temperature: positive(300, 'degC'),
        /** Share of `clutchTorque` left just before it burns through. */
        torque: unit(0.4),
      }),
    }),
    /** Operates the clutch for launches, stops and shifts. */
    autoClutch: bool(true),
    /** Revs at which the automatic clutch is fully engaged from standstill. */
    launchRpm: num(3800, { min: 200, max: 30_000, unit: 'rpm' }),
    /** Blips the throttle on downshifts. */
    revMatch: bool(true),
    /** Automatic upshift point at light throttle. */
    upshiftRpmLight: num(2600, { min: 200, max: 30_000, unit: 'rpm' }),
    /** Automatic upshift point at full throttle. */
    upshiftRpmFull: num(7350, { min: 200, max: 30_000, unit: 'rpm' }),
    downshiftRpmLight: num(1300, { min: 100, max: 30_000, unit: 'rpm' }),
    downshiftRpmFull: num(3900, { min: 100, max: 30_000, unit: 'rpm' }),
    /** Heat of the gearbox and its fluid. What `efficiency` loses ends up here. */
    thermal: object({
      enabled: bool(true),
      /** After a reset. Lower it for a cold start. */
      initialTemperature: num(80, { min: -100, max: 300, unit: 'degC' }),
      /** Energy to heat the fluid and housing by one degree. */
      heatCapacity: positive(40_000, 'J/K'),
      /** Heat that passes between the fluid and the engine's coolant. */
      coolantContact: nonNegative(200, 'W/K'),
      coolingAtRest: nonNegative(10, 'W/K'),
      coolingPerSpeed: nonNegative(2, 'W/K per m/s'),
      /** Multiplies `transmission.efficiency`, against fluid temperature. */
      efficiency: curve('degC', 'multiplier', [
        [-20, 0.9],
        [20, 0.96],
        [55, 1],
        [135, 1],
        [170, 0.95],
      ]),
    }),
    /** What harms the gearbox and its gears, with `mechanicalDamage.gearbox` and `mechanicalDamage.gears` on. */
    damage: object({
      /** Fluid temperature that harms them, sooner if hotter. */
      temperature: positive(190, 'degC'),
      /** Multiplies `transmission.efficiency` once the fluid is gone. */
      dryEfficiency: unit(0.8),
      /** Multiplies `shiftTime` just before the gearbox breaks. */
      slowShifts: num(5, { min: 1, max: 50 }),
      /** Multiplies `transmission.efficiency` just before the gearbox breaks. */
      efficiency: num(0.8, { min: 0.05, max: 1 }),
    }),
  }),

  drivetrain: object({
    layout: oneOf(driveLayouts, 'rwd'),
    /**
     * Share of torque sent forward when `layout` is `awd`, before the center differential locks. With a `clutch`
     * there, give 0 for a car that drives its rear wheels first, or 1 for one that drives the front.
     */
    frontTorqueSplit: unit(0.4),
    frontDifferential: differential(['open', 'limitedSlip', 'locked'], 'open', 30, 0.2, 0.1),
    rearDifferential: differential(['open', 'limitedSlip', 'locked'], 'limitedSlip', 30, 0.18, 0.12),
    /** Only for `awd`. `clutch` is one that a computer opens and closes, as `centerClutch` says. */
    centerDifferential: differential(['open', 'limitedSlip', 'locked', 'clutch'], 'limitedSlip', 50, 0.3, 0.2),
    /** The computer of a center differential of type `clutch`. It opens under braking, so that ABS can work. */
    centerClutch: object({
      /** Most torque it can move to the other axle, measured at the wheels. */
      maxTorque: nonNegative(4000, 'N*m'),
      /** Share of the drive torque it lets through before anything slips, against speed. */
      feed: curve('m/s', 'fraction', [[0, 0.4]]),
      /** Torque added for every m/s that the first axle spins faster than the other, beyond what normal driving needs. */
      slipGain: nonNegative(2500, 'N*m per m/s'),
      /** Share of it that is let go at 1 g of cornering, which keeps the car willing to turn. */
      corneringRelease: unit(0.2),
      /** Time it needs to follow. */
      response: nonNegative(0.1, 's'),
    }),
  }),

  steering: object({
    maxAngle: num(35, { min: 1, max: 80, unit: 'deg' }),
    /**
     * How far the contact patch trails behind the steering axis. Keeps weight in `steeringTorque` once the front
     * tires let go. Only matters for force feedback.
     */
    casterTrail: num(0.02, { min: -0.2, max: 0.5, unit: 'm' }),
    /** How fast the road wheels turn at most. */
    rate: positive(400, 'deg/s'),
    /**
     * How often per second they could turn from straight ahead to the full lock available, against speed. Lower
     * values smooth input that comes in jumps, such as keys, but every bit of it is felt as delay.
     */
    response: curve('m/s', '1/s', [
      [0, 14],
      [50, 11],
    ]),
    /**
     * Share of the available lock against how far `input.steer` is pushed, both 0 to 1. Straight by default. For a
     * thumb stick, bend it so that small movements do little: `[[0, 0], [0.5, 0.3], [1, 1]]`.
     */
    curve: curve('input', 'fraction', [
      [0, 0],
      [1, 1],
    ]),
    /** 1 is perfect Ackermann geometry, 0 is parallel steer. */
    ackermann: unit(0.6),
    /** Fraction of full lock available against speed. */
    speedLimit: curve('m/s', 'fraction', [
      [0, 1],
      [10, 0.68],
      [25, 0.27],
      [50, 0.13],
      [80, 0.085],
    ]),
  }),

  suspension: object({
    front: suspension({
      spring: 36_000,
      bump: 2300,
      rebound: 3900,
      arb: 27_000,
      camber: -1.4,
      toe: 0.05,
      rollCenter: 0.06,
      antiPitch: 0.08,
    }),
    rear: suspension({
      spring: 38_000,
      bump: 2300,
      rebound: 3900,
      arb: 14_500,
      camber: -1.6,
      toe: 0.15,
      rollCenter: 0.1,
      antiPitch: 0.1,
    }),
  }),

  tires: object({
    front: tire({ width: 0.235, radius: 0.33, grip: 1.09, peak: 7.6 }),
    rear: tire({ width: 0.265, radius: 0.335, grip: 1.165, peak: 6.7 }),
  }),

  brakes: object({
    /**
     * Share of the brake torque at the front. Moves torque between the axles and keeps the sum of both `maxTorque`.
     * Without it, both count as they are. Once set it stays, until you give another share. More at the front is stable, more at the rear helps the car turn in.
     */
    balance: optional(unit(0.64)),
    front: brake({ torque: 2700, radius: 0.18, mass: 9, cooling: 9 }),
    rear: brake({ torque: 1500, radius: 0.17, mass: 7.5, cooling: 8 }),
    /** Handbrake torque per rear wheel. */
    handbrakeTorque: nonNegative(2800, 'N*m'),
    fade: object({
      enabled: bool(true),
      /** Brake torque multiplier against disc temperature. */
      curve: curve('degC', 'multiplier', [
        [0, 0.88],
        [120, 1],
        [420, 1],
        [560, 0.82],
        [700, 0.55],
        [900, 0.32],
      ]),
    }),
    /** Brake fluid in the lines and calipers. It boils long after the discs got hot, and then the pedal goes soft. */
    lines: object({
      /** Energy to heat one caliper and its fluid by one degree. */
      heatCapacity: positive(4000, 'J/K'),
      /** Heat from the disc. Already part of the disc's own cooling. */
      discContact: nonNegative(10, 'W/K'),
      coolingAtRest: nonNegative(4, 'W/K'),
      coolingPerSpeed: nonNegative(0.3, 'W/K per m/s'),
      /** Share of the pedal that reaches the brake against fluid temperature. Ignored while `fade.enabled` is off. */
      pressure: curve('degC', 'multiplier', [
        [230, 1],
        [260, 0.55],
        [300, 0.15],
      ]),
    }),
    glow: object({
      enabled: bool(true),
      /** Temperature at which the disc first visibly glows. */
      startTemperature: num(460, { min: 0, unit: 'degC' }),
      /** Temperature of full brightness. */
      fullTemperature: num(880, { min: 1, unit: 'degC' }),
      intensity: nonNegative(1.5),
      /** `blackbody` follows real incandescence; `fixed` always uses `color`. */
      mode: oneOf(['blackbody', 'fixed'], 'blackbody'),
      color: color('#ff4a12'),
    }),
  }),

  aero: object({
    /** Drag coefficient times frontal area. Sets top speed. */
    dragArea: nonNegative(0.66, 'm^2'),
    /** Downforce coefficient times area at the front axle. Negative is lift. */
    downforceAreaFront: num(0.08, { min: -10, max: 50, unit: 'm^2' }),
    downforceAreaRear: num(0.22, { min: -10, max: 50, unit: 'm^2' }),
    /** Share of the downforce that is lost once the front wheels hang free, because the gap under the car is gone. */
    groundEffect: unit(0.6),
    /** Drag coefficient times area of the flank, for a car that slides sideways. */
    sideArea: nonNegative(4, 'm^2'),
    /** Lift of the floor per unit of sine of the angle at which air meets it. Once the nose is up, this can take the car off the ground. 0 rules out blowovers. */
    floorArea: nonNegative(12, 'm^2'),
    /** What a full draft takes away. How strong it is comes from your game: `car.emit('draft', { strength })`. */
    draft: object({
      dragLoss: unit(0.4),
      frontDownforceLoss: unit(0.35),
      rearDownforceLoss: unit(0.15),
    }),
    airDensity: nonNegative(1.2, 'kg/m^3'),
  }),

  assists: object({
    abs: bool(true),
    tractionControl: bool(true),
    /** Brakes single wheels when the car turns more or less than the steering asks for. Waits while the handbrake is on. */
    stabilityControl: bool(true),
    /** In automatic mode, braking to a stop and holding the pedal selects reverse. */
    autoReverse: bool(true),
  }),

  softBody: object({
    enabled: bool(true),
    /** Lattice nodes across, up and along the car. More is finer and slower. */
    resolution: vec3([6, 4, 10], { min: 2, max: 24, integer: true }),
    /** Crushing pressure of the body. Lower crumples more easily. */
    crushStrength: positive(200_000, 'Pa'),
    /** How much stronger the passenger cell is than the crumple zones. */
    cabinStrength: num(2.5, { min: 0.1, max: 50 }),
    /** Deflection that springs back before the metal yields. */
    elasticLimit: num(0.018, { min: 0.001, max: 0.5, unit: 'm' }),
    /** Strength gained by the time deformation reaches its maximum. */
    hardening: nonNegative(1.2),
    /** Beyond this the structure is solid. */
    maxDeformation: num(0.75, { min: 0, max: 5, unit: 'm' }),
    /** Strain at which beams between nodes bend for good. Lower localises dents. */
    beamYieldStrain: num(0.06, { min: 0, max: 2 }),
    /** How strongly neighbouring nodes drag each other. */
    beamStiffness: unit(0.5),
    /** Vibration decay after an impact. */
    damping: nonNegative(14, '1/s'),
    /** Share of elastic force returned on rebound. */
    restitution: unit(0.35),
    /** Bodywork friction against the world. */
    friction: num(0.45, { min: 0, max: 3 }),
    /** How much body damage bends the suspension mounts. */
    wheelDamage: unit(0.5),
    /** Fine creasing drawn on top of the lattice shape. */
    creaseDepth: num(0.022, { min: 0, max: 0.5, unit: 'm' }),
    creaseFrequency: positive(4.5, '1/m'),
  }),

  /** Damage that driving does to tires. All of it is off until you turn it on. Can be changed while driving. */
  tireDamage: object({
    /** Wheels that slide while locked grind flat spots into their tires, which then shake and thump. */
    flatSpots: bool(false),
    /** Tread wears off where tires slide, until they are bald. */
    wear: bool(false),
    /** Tires burst from heat, hard hits and when worn through. */
    blowouts: bool(false),
    /** How fast tires suffer. 1 is realistic, 0 stops all damage and wear. */
    rate: num(1, { min: 0, max: 1000 }),
  }),

  /** Pieces of the body that break. It bends either way, see `softBody`. */
  bodyDamage: object({
    /** Bumpers and mirrors come off in hard hits. */
    panels: bool(false),
    /** Windows crack and break, from hits and from the body bending around them. */
    glass: bool(false),
    /** Multiplies the speed and the bend that it takes. */
    toughness: num(1, { min: 0.01, max: 100 }),
  }),

  /** Damage to engine, gearbox and fluids. All of it is off until you turn it on. Can be changed while driving. */
  mechanicalDamage: object({
    /** Hard hits make fluids leak: coolant at the nose, oils under the car, brake fluid at the wheels, fuel at the tank. */
    leaks: bool(false),
    /** The engine suffers from heat, missing oil, too many revs and hard hits. */
    engine: bool(false),
    /** Gears break when driven hard while the gearbox is too hot or has lost its fluid. */
    gears: bool(false),
    /**
     * The gearbox wears from crashes, heat, missing fluid, broken gears and botched shifts. It gets slow and noisy,
     * and in the end passes on nothing at all.
     */
    gearbox: bool(false),
    /** The clutch wears when it slips, and burns when it slips while hot. */
    clutch: bool(false),
    /** Differentials break when one wheel spins for too long. */
    differentials: bool(false),
    /** How fast all of this happens, leaking included. 0 stops it. */
    rate: num(1, { min: 0, max: 1000 }),
    /** Closing speed from which a hit at the nose causes a leak. Other places take more. */
    leakSpeed: nonNegative(12, 'm/s'),
    /** Share of a full system that a leak loses per second. */
    leakRate: nonNegative(0.02, '1/s'),
  }),

  /** Ground types by name. A world reports one of these names for each hit. Add your own freely. */
  surfaces: record(surface, {
    asphalt: { grip: 1, roughness: 0.0015, wetGrip: 0.76 },
    concrete: { grip: 0.96, roughness: 0.001, wetGrip: 0.74 },
    // In any weather, so rain changes nothing.
    wet: { grip: 0.68, roughness: 0.0015, baldLoss: 0.5, wetGrip: 1 },
    dirt: {
      grip: 0.68,
      rollingResistance: 0.03,
      roughness: 0.014,
      looseness: 0.7,
      digIn: 1.05,
      baldLoss: 0.2,
      wetGrip: 0.72,
      sticks: 0.6,
    },
    gravel: {
      grip: 0.6,
      rollingResistance: 0.045,
      roughness: 0.016,
      looseness: 1,
      digIn: 1.15,
      baldLoss: 0.2,
      wetGrip: 0.95,
      sticks: 0.35,
      color: '#a3957c',
    },
    grass: {
      grip: 0.5,
      rollingResistance: 0.06,
      roughness: 0.02,
      looseness: 0.55,
      digIn: 1.1,
      baldLoss: 0.35,
      wetGrip: 0.7,
      sticks: 0.4,
      color: '#51472f',
    },
    snow: {
      grip: 0.32,
      rollingResistance: 0.04,
      roughness: 0.008,
      looseness: 0.5,
      digIn: 0.6,
      baldLoss: 0.45,
      wetGrip: 0.9,
      sticks: 0.8,
      color: '#e9f0f4',
      temperature: -3,
    },
    ice: { grip: 0.12, looseness: 0.05, baldLoss: 0.15, wetGrip: 0.6, temperature: -5 },
  }),

  audio: object({
    masterVolume: volume(1),
    /** Distance at which positional volume starts to fall. */
    referenceDistance: positive(6, 'm'),
    /** Simulated by firing-order: cylinders, valves and pressure waves in real pipes. */
    engine: object({
      volume: volume(1),
      /** Which engine to simulate. Idle and redline follow the `engine` section. */
      model: oneOf(engineModelIds, 'turbo-straight-six'),
      /** Where you listen from. */
      microphone: oneOf(['outside', 'engineBay', 'cabin'], 'outside'),
      /** 1 levels loudness like a recorder, 0 keeps idle truly quiet next to full throttle. */
      levelControl: unit(0.8),
      /** Changes to the chosen model. Anything left out keeps the model's own value. */
      overrides: object({
        /** One entry per cylinder. */
        cylinders: optional(
          array(
            object({
              /** Crank angle at which it fires. A cycle is 720 degrees, or 360 for two-strokes and 1080 for rotaries. */
              fireAngle: num(0, { min: 0, max: 1080, unit: 'deg' }),
              /** Exhaust bank. Uneven firing within a bank makes a V8 burble. */
              bank: num(0, { min: 0, max: 3, integer: true }),
              /** Unequal headers give a boxer its rumble. */
              headerLength: num(0.5, { min: 0.05, max: 5, unit: 'm' }),
            }),
          ),
        ),
        /** Pipe sections from collector to tip, the same for each bank. A short wide one is a muffler. */
        exhaust: optional(
          array(
            object({
              length: num(1, { min: 0.01, max: 10, unit: 'm' }),
              diameter: num(0.06, { min: 0.01, max: 1, unit: 'm' }),
              /** Wall friction: frequencies above this fade. */
              lossFrequency: num(7000, { min: 100, max: 40_000, unit: 'Hz' }),
              /** Share of the wave that survives the section. */
              gain: num(0.97, { min: 0, max: 1 }),
            }),
          ),
        ),
        /** Joins both banks after this exhaust section. -1 keeps them separate. */
        crossoverAfter: optional(num(-1, { min: -1, max: 16, integer: true })),
        crossoverMix: optional(unit(0.4)),
        headerDiameter: optional(num(0.042, { min: 0.01, max: 0.3, unit: 'm' })),
        displacement: optional(num(3, { min: 0.05, max: 200, unit: 'L' })),
        boreStrokeRatio: optional(num(1, { min: 0.3, max: 3 })),
        compressionRatio: optional(num(10.5, { min: 1.5, max: 30 })),
        /** Valve area. */
        breathing: optional(num(1, { min: 0.1, max: 4 })),
        /** How much each combustion differs. Gives idle its lope. */
        combustionVariation: optional(num(0.03, { min: 0, max: 0.5 })),
        intakeRunnerLength: optional(num(0.32, { min: 0.02, max: 3, unit: 'm' })),
        intakeDuctLength: optional(num(0.45, { min: 0.02, max: 5, unit: 'm' })),
        plenumVolume: optional(num(3, { min: 0.1, max: 100, unit: 'L' })),
        induction: optional(oneOf(['natural', 'turbo', 'supercharger'], 'natural')),
        boostPressure: optional(num(1, { min: 0, max: 5, unit: 'bar' })),
        spoolTime: optional(num(1, { min: 0.05, max: 10, unit: 's' })),
        /** What the turbo does on lift-off. */
        reliefValve: optional(oneOf(['none', 'blowOff', 'flutter'], 'blowOff')),
        whistle: optional(nonNegative(1)),
        /** Wave steepening: the rasp of a loud exhaust. */
        rasp: optional(num(1, { min: 0, max: 4 })),
        /** Pops and bangs on the overrun. */
        crackle: optional(unit(0.5)),
        /** Catalysts burn stray fuel before it can pop. */
        catalyst: optional(unit(0)),
        exhaustHiss: optional(num(1, { min: 0, max: 5 })),
        intakeHiss: optional(num(1, { min: 0, max: 5 })),
        exhaustLevel: optional(num(1, { min: 0, max: 5 })),
        intakeLevel: optional(num(0.35, { min: 0, max: 5 })),
        mechanicalLevel: optional(num(0.18, { min: 0, max: 5 })),
      }),
    }),
    transmission: object({
      volume: volume(0.7),
      /** Overall gear whine. */
      whineVolume: volume(0.5),
      /** 0 is quiet helical gears, 1 is straight-cut racing gears. Reverse is always straight-cut. */
      straightCut: unit(0.15),
      /** Teeth on the input gear. Sets gearbox whine pitch. */
      inputTeeth: num(27, { min: 5, max: 200, integer: true }),
      /** Teeth on the final-drive pinion. Sets differential whine pitch. */
      pinionTeeth: num(11, { min: 5, max: 200, integer: true }),
      /** Clunk on gear engagement. */
      shiftVolume: volume(0.8),
      /** Loose-gear rattle at idle. */
      rattleVolume: volume(0.25),
    }),
    tires: object({
      volume: volume(0.8),
      squealVolume: volume(0.7),
      /** Base pitch of tire squeal. */
      squealPitch: num(720, { min: 50, max: 6000, unit: 'Hz' }),
      rollVolume: volume(0.5),
      windVolume: volume(0.4),
    }),
    impactVolume: volume(1),
    /** The tick of the indicator relay. */
    indicatorVolume: volume(0.5),
  }),

  /** Used by the built-in procedural model. */
  lights: object({
    /** Lit while the engine runs and the headlights are off. */
    daytimeRunningLights: bool(true),
    indicators: object({
      /** Blinks per minute. */
      rate: num(88, { min: 20, max: 300, unit: '1/min' }),
      /** Turns them off after the car has turned this far and the steering is straight again. 0 disables it. */
      selfCancelAngle: num(35, { min: 0, max: 360, unit: 'deg' }),
    }),
    rainLight: object({
      /** Flashes per minute. */
      rate: num(240, { min: 20, max: 600, unit: '1/min' }),
      /** Also comes on by itself on ground named `wet`, and stays on for a few seconds after. */
      automatic: bool(false),
    }),
    /** Real light on the road, from spotlights without shadows. */
    beams: object({
      /** Each car with beams costs three lights. Turn this off for traffic: its lamps still glow. */
      enabled: bool(true),
      low: beam({ intensity: 1300, range: 90, angle: 30, tilt: 2.4 }),
      high: beam({ intensity: 2800, range: 240, angle: 20, tilt: 0.4 }),
      fog: beam({ intensity: 110, range: 35, angle: 62, tilt: 7 }),
    }),
  }),

  visuals: object({
    /** Shape of the built-in body. A look only: sizes come from `chassis`, and it drives the same. Windows and mirrors break where this has them. */
    body: oneOf(['coupe', 'hatchback', 'muscle', 'rally', 'pickup'], 'coupe'),
    paint: color('#c8281e'),
    paintMetalness: unit(0.35),
    paintRoughness: unit(0.38),
    trim: color('#15171a'),
    /** On the number plates: up to ten letters, digits, dots and dashes. */
    plate: text('OPENCAR'),
    /** Two stripes over bonnet and boot. Leave it out for none. */
    stripes: optional(color('#f2f3ee')),
    glass: color('#0b1014'),
    rim: color('#b9bdc2'),
    caliper: color('#e0a11b'),
    /** Whether the low beams start switched on. Later, use `car.send('headlights.off')` and so on. */
    headlights: bool(true),
    /** Draws contact-patch flattening and sidewall shear. */
    tireDeformation: bool(true),
  }),

  simulation: object({
    /** Fixed physics steps per second. */
    rate: num(240, { min: 80, max: 2000, unit: 'Hz' }),
    /** Tire and drivetrain sub-steps inside each physics step. */
    tireSubsteps: num(4, { min: 1, max: 32, integer: true }),
    /** Rays per wheel, fore to aft. 1 is cheapest; 3 or more roll over kerbs smoothly. Even numbers get one more. */
    wheelRays: num(3, { min: 1, max: 9, integer: true }),
    /** Longest frame simulated. Longer ones slow down instead of spiralling. */
    maxFrameTime: num(0.1, { min: 0.005, max: 1, unit: 's' }),
    gravity: num(9.81, { min: 0, max: 100, unit: 'm/s^2' }),
    /** Air temperature. Cools brakes, tires, engine and gearbox. */
    ambientTemperature: num(22, { min: -100, max: 200, unit: 'degC' }),
    /** Temperature of the road. Sun can make tarmac much hotter than the air. */
    roadTemperature: num(30, { min: -100, max: 300, unit: 'degC' }),
  }),
});

/** A complete, validated configuration. */
export type CarConfig = Infer<typeof carSchema>;
/** What you write: any subset of {@link CarConfig}. */
export type CarConfigInput = DeepInput<CarConfig>;

export type TireConfig = CarConfig['tires']['front'];
export type SuspensionConfig = CarConfig['suspension']['front'];
export type BrakeConfig = CarConfig['brakes']['front'];
export type DifferentialConfig = CarConfig['drivetrain']['rearDifferential' | 'centerDifferential'];
export type SurfaceConfig = CarConfig['surfaces'][string];
export type AudioConfig = CarConfig['audio'];
export type EngineSoundOverrides = AudioConfig['engine']['overrides'];
