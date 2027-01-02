import type { Vec3 } from '../config/index.js';
import type { WheelIndex } from './events.js';
import { createMachine, type EventOf, type StateOf } from './machine.js';

const toggle = createMachine('off', {
  off: { toggle: 'on', on: 'on' },
  on: { toggle: 'off', off: 'off' },
});

/** The switches a driver has. Each is a machine of its own. */
export const lightMachines = {
  headlights: createMachine('off', {
    off: { toggle: 'low', next: 'low', low: 'low', high: 'high', highBeam: 'high' },
    low: { toggle: 'off', next: 'high', off: 'off', high: 'high', highBeam: 'high' },
    high: { toggle: 'off', next: 'off', off: 'off', low: 'low', highBeam: 'low' },
  }),
  /** Pressing the same side again turns it off. `cancel` is what the steering does: hazard lights ignore it. */
  indicators: createMachine('off', {
    off: { left: 'left', right: 'right', hazard: 'hazard' },
    left: { left: 'off', right: 'right', hazard: 'hazard', off: 'off', cancel: 'off' },
    right: { left: 'left', right: 'off', hazard: 'hazard', off: 'off', cancel: 'off' },
    hazard: { hazard: 'off', off: 'off' },
  }),
  frontFog: toggle,
  rearFog: toggle,
  /** The flashing red light of race cars. Works without the headlights. */
  rainLight: toggle,
} as const;

export const tireMachine = createMachine('intact', {
  intact: { flatSpot: 'flatSpotted', blowout: 'blown' },
  flatSpotted: { blowout: 'blown', repair: 'intact' },
  blown: { lose: 'gone', repair: 'intact' },
  /** It came off, and the wheel runs on its rim. */
  gone: { repair: 'intact' },
});

export const engineMachine = createMachine('healthy', {
  healthy: { damage: 'damaged', seize: 'seized' },
  damaged: { seize: 'seized', repair: 'healthy' },
  seized: { repair: 'healthy' },
});

/** A `damaged` gearbox shifts slowly, grinds and wastes power. A `broken` one gives no drive in any gear. */
export const gearboxMachine = createMachine('healthy', {
  healthy: { damage: 'damaged', break: 'broken' },
  damaged: { break: 'broken', repair: 'healthy' },
  broken: { repair: 'healthy' },
});
export type GearboxCondition = StateOf<typeof gearboxMachine>;

/** A `worn` clutch slips under high torque. A `burnt` one hardly passes any on. */
export const clutchMachine = createMachine('healthy', {
  healthy: { wear: 'worn', burn: 'burnt' },
  worn: { burn: 'burnt', repair: 'healthy' },
  burnt: { repair: 'healthy' },
});
export type ClutchCondition = StateOf<typeof clutchMachine>;

export const differentialNames = ['front', 'center', 'rear'] as const;
export type Differential = (typeof differentialNames)[number];

export const windowNames = ['windscreen', 'rearWindow', 'leftWindow', 'rightWindow'] as const;
export const bodyPartNames = ['frontBumper', 'rearBumper', 'leftMirror', 'rightMirror', ...windowNames] as const;
/** A piece of the body that can break. */
export type BodyPart = (typeof bodyPartNames)[number];
export const bodyPartMachine = createMachine('intact', {
  intact: { crack: 'cracked', lose: 'gone' },
  cracked: { lose: 'gone', repair: 'intact' },
  gone: { repair: 'intact' },
});
export type BodyPartCondition = StateOf<typeof bodyPartMachine>;

export const fluidNames = ['coolant', 'engineOil', 'transmissionFluid', 'brakeFluid', 'fuel'] as const;

export const fuelMachine = createMachine('ok', {
  ok: { low: 'low', empty: 'empty' },
  low: { ok: 'ok', empty: 'empty' },
  empty: { ok: 'ok', low: 'low' },
});
export type FuelLevel = StateOf<typeof fuelMachine>;

/** Something that can leak out of the car. */
export type Fluid = (typeof fluidNames)[number];
/** A `damaged` engine has lost some of its torque. A `seized` one does not turn until it is repaired. */
export type EngineCondition = StateOf<typeof engineMachine>;

/** Moving air around the car. */
export interface Wind {
  /** Where it blows to and how fast, in world space and m/s. */
  readonly velocity: Vec3;
  /** How much its speed comes and goes, as a share of it, 0 to 1. */
  readonly gusts: number;
}

/** Water on the ground. Roads all around the car get it, and loose ground turns slippery. */
export interface Rain {
  /** Depth of the water on a level road, in mm. 0.3 is a wet road, 1 heavy rain. */
  readonly water: number;
  /** How much deeper puddles are, in mm. Where they lie is up to `puddleAt`. */
  readonly puddles: number;
}

/** Which way up the car is. */
export const attitudeMachine = createMachine('upright', {
  upright: { side: 'onSide', roof: 'onRoof' },
  onSide: { wheels: 'upright', roof: 'onRoof' },
  onRoof: { wheels: 'upright', side: 'onSide' },
});
export type Attitude = StateOf<typeof attitudeMachine>;

type LightMachines = typeof lightMachines;
export type LightSwitch = keyof LightMachines;
export type LightSwitches = { readonly [K in LightSwitch]: StateOf<LightMachines[K]> };
/** Something to do with a switch, such as `'indicators.left'` or `'headlights.highBeam'`. */
export type CarCommand = { [K in LightSwitch]: `${K}.${EventOf<LightMachines[K]>}` }[LightSwitch];
export type TireCondition = StateOf<typeof tireMachine>;

export const lampNames = [
  'drl',
  'lowBeam',
  'highBeam',
  'frontFog',
  'tail',
  'brake',
  'reverse',
  'rearFog',
  'rainLight',
  'left',
  'right',
] as const;
export type LampName = (typeof lampNames)[number];
/** What is lit right now. `left`, `right` and `rainLight` go on and off as they flash. */
export type Lamps = Readonly<Record<LampName, boolean>>;

/** Everything about the car that changes in steps rather than smoothly. Plain data, so it can be saved or sent. */
export interface CarState<P extends object = Readonly<Record<string, string>>> {
  readonly engine: 'running' | 'stalled';
  readonly engineCondition: EngineCondition;
  /** What is leaking. For how much is left, read `car.fluids`. */
  readonly leaks: Readonly<Record<Fluid, boolean>>;
  /** `low` from `fuel.reserve` down. For litres, read `car.fuel`. */
  readonly fuelLevel: FuelLevel;
  /** Gears that are gone, lowest first. `-1` is reverse. */
  readonly brokenGears: readonly number[];
  /** Of the gearbox as a whole. Single gears are in `brokenGears`. */
  readonly gearboxCondition: GearboxCondition;
  readonly clutchCondition: ClutchCondition;
  /** Differentials that no longer pass on torque, front to rear. */
  readonly brokenDifferentials: readonly Differential[];
  /** The gear that is engaged. `0` is neutral, `-1` reverse. */
  readonly gear: number;
  /** Where the switches are. */
  readonly lights: LightSwitches;
  readonly lamps: Lamps;
  /** Front left, front right, rear left, rear right. */
  readonly tires: readonly [TireCondition, TireCondition, TireCondition, TireCondition];
  /** Bumpers, mirrors and windows. */
  readonly body: Readonly<Record<BodyPart, BodyPartCondition>>;
  readonly attitude: Attitude;
  /** How deep the car is in the draft of another, 0 to 1. Set by your game with `car.emit('draft', { strength })`. */
  readonly draft: number;
  /** Set by your game with `car.emit('wind', { velocity })`. */
  readonly wind: Wind;
  /** Set by your game with `car.emit('rain', { water })`. */
  readonly rain: Rain;
  /** Wheels whose tires have no tread left, at least on one edge, lowest first. */
  readonly baldTires: readonly WheelIndex[];
  /** What state each added part is in, by name. */
  readonly parts: P;
}

export const initialCarState = (): CarState => ({
  engine: 'running',
  engineCondition: engineMachine.initial,
  leaks: { coolant: false, engineOil: false, transmissionFluid: false, brakeFluid: false, fuel: false },
  fuelLevel: fuelMachine.initial,
  brokenGears: [],
  gearboxCondition: gearboxMachine.initial,
  clutchCondition: clutchMachine.initial,
  brokenDifferentials: [],
  baldTires: [],
  gear: 0,
  lights: {
    headlights: lightMachines.headlights.initial,
    indicators: lightMachines.indicators.initial,
    frontFog: lightMachines.frontFog.initial,
    rearFog: lightMachines.rearFog.initial,
    rainLight: lightMachines.rainLight.initial,
  },
  lamps: Object.fromEntries(lampNames.map((name) => [name, false])) as Record<LampName, boolean>,
  tires: ['intact', 'intact', 'intact', 'intact'],
  body: Object.fromEntries(bodyPartNames.map((name) => [name, 'intact'])) as Record<BodyPart, BodyPartCondition>,
  attitude: attitudeMachine.initial,
  draft: 0,
  wind: { velocity: [0, 0, 0], gusts: 0 },
  rain: { water: 0, puddles: 0 },
  parts: {},
});
