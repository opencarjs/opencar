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
  blown: { repair: 'intact' },
});

export const engineMachine = createMachine('healthy', {
  healthy: { damage: 'damaged', seize: 'seized' },
  damaged: { seize: 'seized', repair: 'healthy' },
  seized: { repair: 'healthy' },
});

export const fluidNames = ['coolant', 'engineOil', 'transmissionFluid', 'brakeFluid'] as const;
/** Something that can leak out of the car. */
export type Fluid = (typeof fluidNames)[number];
/** A `damaged` engine has lost some of its torque. A `seized` one does not turn until it is repaired. */
export type EngineCondition = StateOf<typeof engineMachine>;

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
  /** Gears that are gone, lowest first. `-1` is reverse. */
  readonly brokenGears: readonly number[];
  /** The gear that is engaged. `0` is neutral, `-1` reverse. */
  readonly gear: number;
  /** Where the switches are. */
  readonly lights: LightSwitches;
  readonly lamps: Lamps;
  /** Front left, front right, rear left, rear right. */
  readonly tires: readonly [TireCondition, TireCondition, TireCondition, TireCondition];
  /** What state each added part is in, by name. */
  readonly parts: P;
}

export const initialCarState = (): CarState => ({
  engine: 'running',
  engineCondition: engineMachine.initial,
  leaks: { coolant: false, engineOil: false, transmissionFluid: false, brakeFluid: false },
  brokenGears: [],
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
  parts: {},
});
