import { Quaternion, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import {
  attitudeMachine,
  bodyPartMachine,
  bodyPartNames,
  clutchMachine,
  engineMachine,
  fluidNames,
  gearboxMachine,
  lampNames,
  lightMachines,
  tireMachine,
} from '../state/carState.js';
import type { Machine } from '../state/machine.js';
import { type BitReader, type BitWriter, fromCode, type Scale, toCode, zeroOf } from './bits.js';

/** Where each number of a frame is. From `spin` on there is one per wheel, and for `bend` three. */
export const NUMBER = {
  steer: 0,
  rpm: 1,
  throttle: 2,
  brake: 3,
  clutch: 4,
  /** Torque through the clutch, as a share of what it can hold. */
  drive: 5,
  spin: 6,
  compression: 10,
  /** Relative to the load at rest. 0 in the air. */
  load: 14,
  slip: 18,
  /** Speed of the tread over the road while the tire slides, in m/s. */
  sliding: 22,
  /** Of the discs, in degC, as far as it shows. */
  heat: 26,
  /** How far a crash moved each wheel: x, y and z. */
  bend: 30,
} as const;
const NUMBERS = 42;

/** Where each thing that changes in steps is. From `engine` on, all of them are zero on a healthy car. */
export const STEP = {
  /** One more than the gear, so that reverse is 0. */
  gear: 0,
  cut: 1,
  stalled: 2,
  lamps: 3,
  /** One per switch. */
  lights: 4,
  /** One per wheel. All but the first say how they differ from it. */
  surface: 9,
  engine: 13,
  gearbox: 14,
  clutch: 15,
  /** Lost health of the engine, in fifteenths. */
  harm: 16,
  leaks: 17,
  bald: 18,
  attitude: 19,
  /** One per wheel, like the next two. */
  tires: 20,
  wear: 24,
  flat: 28,
  /** One per piece of the body. */
  body: 32,
  /** One per part with a state, as far as there is room. */
  parts: 40,
} as const;
const STEPS = 48;
/** Parts beyond this many keep their first state on other machines. */
export const MOST_PARTS = 8;
/** Depth of a flat spot for each of its fifteen steps, in metres. */
export const FLAT_STEP = 0.0008;

const TIME = 2 ** 14;
/** Seconds after which the time in a packet starts over. */
export const TIME_TURN = 2 ** 24 / TIME;

// Steps of half a millimetre, 32 km each way and 4 km up.
const ACROSS: Scale = { bits: 27, most: 32_768, signed: true },
  UP: Scale = { bits: 24, most: 4096, signed: true },
  VELOCITY: Scale = { bits: 15, most: 160, signed: true },
  TURNING: Scale = { bits: 11, most: 16, signed: true },
  /** The three smaller parts of a unit quaternion are never larger than this. */
  QUATERNION: Scale = { bits: 13, most: Math.SQRT1_2, signed: true };

interface Section {
  readonly numbers: readonly (readonly [at: number, scale: Scale])[];
  readonly steps: readonly (readonly [at: number, bits: number])[];
}
const each = <T>(at: number, count: number, how: T): (readonly [number, T])[] =>
  Array.from({ length: count }, (_, i) => [at + i, how] as const);

const ALWAYS: Section = {
  numbers: [
    [NUMBER.steer, { bits: 10, most: 1.4, signed: true }],
    [NUMBER.rpm, { bits: 12, most: 30_000, fine: true }],
    [NUMBER.throttle, { bits: 5, most: 1 }],
    [NUMBER.brake, { bits: 3, most: 1 }],
    [NUMBER.clutch, { bits: 3, most: 1 }],
    [NUMBER.drive, { bits: 6, most: 1, signed: true }],
    ...each<Scale>(NUMBER.spin, 4, { bits: 11, most: 600, signed: true, fine: true }),
    ...each<Scale>(NUMBER.compression, 4, { bits: 10, most: 0.6, signed: true }),
    ...each<Scale>(NUMBER.load, 4, { bits: 6, most: 8, fine: true }),
  ],
  steps: [
    [STEP.gear, 5],
    [STEP.cut, 1],
    [STEP.stalled, 1],
    [STEP.lamps, lampNames.length],
    [STEP.lights, 2],
    [STEP.lights + 1, 2],
    ...each(STEP.lights + 2, 3, 1),
    [STEP.surface, 5],
  ],
};
/** What is usually all zero. Each of these costs one bit until it says something. */
const SOMETIMES: readonly Section[] = [
  { numbers: [], steps: each(STEP.surface + 1, 3, 5) },
  {
    numbers: [
      ...each<Scale>(NUMBER.slip, 4, { bits: 4, most: 3 }),
      ...each<Scale>(NUMBER.sliding, 4, { bits: 4, most: 25, fine: true }),
    ],
    steps: [],
  },
  { numbers: each<Scale>(NUMBER.heat, 4, { bits: 6, most: 1260 }), steps: [] },
  {
    numbers: [],
    steps: [
      [STEP.engine, 2],
      [STEP.gearbox, 2],
      [STEP.clutch, 2],
      [STEP.harm, 4],
      [STEP.leaks, fluidNames.length],
      [STEP.bald, 4],
      [STEP.attitude, 2],
      ...each(STEP.tires, 4, 2),
      ...each(STEP.wear, 4, 4),
      ...each(STEP.flat, 4, 4),
      ...each(STEP.body, bodyPartNames.length, 2),
    ],
  },
  { numbers: each<Scale>(NUMBER.bend, 12, { bits: 6, most: 0.15, signed: true }), steps: [] },
  { numbers: [], steps: each(STEP.parts, MOST_PARTS, 4) },
];

export const lightSwitches = Object.keys(lightMachines) as (keyof typeof lightMachines)[];
const flags = (all: readonly unknown[]): number => all.reduce<number>((sum, on, i) => sum + (on ? 2 ** i : 0), 0);
const stepOf = (machine: Machine<string, string>, state: string): number => Math.max(0, machine.states.indexOf(state));

/** The state of a part as a number, where 0 is the one it starts in. */
export function partStep({ initial, states }: Machine<string, string>, state: string): number {
  const step = (stepOf({ states } as Machine<string, string>, state) - states.indexOf(initial)) % states.length,
    from = step < 0 ? step + states.length : step;
  return from < 16 ? from : 0;
}
export const partState = ({ initial, states }: Machine<string, string>, step: number): string =>
  states[(states.indexOf(initial) + step) % states.length]!;

const surfaceLists = new WeakMap<object, readonly string[]>();
/** Names of the ground, in an order that does not depend on how a config was put together. */
export function surfaceNames({ surfaces }: CarConfig): readonly string[] {
  let names = surfaceLists.get(surfaces);
  if (!names) surfaceLists.set(surfaces, (names = Object.keys(surfaces).sort()));
  return names;
}

/** What others need to know about a car at one moment, to show it. */
export class CarFrame {
  /** Seconds on the clock of whoever drives. */
  time = 0;
  /** Changes whenever the car is put somewhere. */
  placed = 0;
  /** Ground-level point midway between the axles, and how fast it moves. */
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly quaternion = new Quaternion();
  /** In world space, in rad/s. */
  readonly angularVelocity = new Vector3();
  /** What changes smoothly. See {@link NUMBER}. */
  readonly numbers = new Float64Array(NUMBERS);
  /** What changes in steps. See {@link STEP}. */
  steps = new Uint16Array(STEPS);
}

export function captureFrame(car: CarSimulation, time: number): CarFrame {
  const frame = new CarFrame(),
    { numbers, steps } = frame,
    { body, config, drivetrain: d } = car,
    state = car.state.getState();
  frame.time = time;
  frame.placed = car.placed % 8;
  frame.position.copy(car.position);
  frame.quaternion.copy(car.quaternion);
  frame.angularVelocity.copy(body.angularVelocity);
  // Every step begins with this as well, so it changes nothing.
  car.locate();
  body.velocityAt(car.origin, frame.velocity);

  numbers[NUMBER.steer] = car.steerAngle;
  numbers[NUMBER.rpm] = d.rpm;
  numbers[NUMBER.throttle] = d.throttle;
  numbers[NUMBER.brake] = car.brakePedal;
  numbers[NUMBER.clutch] = d.clutchEngagement;
  numbers[NUMBER.drive] = d.clutchTorque / Math.max(1, config.transmission.clutchTorque);
  const names = surfaceNames(config),
    ground = (name: string): number => {
      const at = names.indexOf(name);
      return at >= 0 && at < 32 ? at : Math.max(0, names.indexOf('asphalt'));
    },
    first = ground(car.wheels[0].surfaceName);
  for (const w of car.wheels) {
    const { index: i, tire } = w,
      load = w.grounded ? w.load : 0;
    numbers[NUMBER.spin + i] = w.spin;
    numbers[NUMBER.compression + i] = w.compression;
    numbers[NUMBER.load + i] = load / w.staticLoad;
    // Below this, a tire neither squeals nor leaves marks.
    if (load > 0 && tire.slip > 0.7) {
      numbers[NUMBER.slip + i] = tire.slip;
      numbers[NUMBER.sliding + i] = tire.slidingPower / (load * Math.max(0.1, w.surface.grip));
    }
    if (w.brakeTemperature > config.brakes.glow.startTemperature * 0.9) numbers[NUMBER.heat + i] = w.brakeTemperature;
    w.damage.toArray(numbers, NUMBER.bend + 3 * i);
    steps[STEP.surface + i] = i === 0 ? first : ground(w.surfaceName) ^ first;
    steps[STEP.tires + i] = stepOf(tireMachine, state.tires[i]);
    steps[STEP.wear + i] = Math.round(tire.wear * 15);
    steps[STEP.flat + i] = Math.min(15, Math.ceil(tire.flatSpots.depth / FLAT_STEP));
  }

  steps[STEP.gear] = Math.min(31, d.gear + 1);
  steps[STEP.cut] = Number(d.limiting || !car.feeding);
  steps[STEP.stalled] = Number(!d.ignition);
  steps[STEP.lamps] = flags(lampNames.map((name) => state.lamps[name]));
  lightSwitches.forEach((name, i) => (steps[STEP.lights + i] = stepOf(lightMachines[name], state.lights[name])));
  steps[STEP.engine] = stepOf(engineMachine, state.engineCondition);
  steps[STEP.gearbox] = stepOf(gearboxMachine, state.gearboxCondition);
  steps[STEP.clutch] = stepOf(clutchMachine, state.clutchCondition);
  steps[STEP.harm] = Math.round((1 - d.health) * 15);
  steps[STEP.leaks] = flags(fluidNames.map((name) => state.leaks[name]));
  steps[STEP.bald] = flags(([0, 1, 2, 3] as const).map((wheel) => state.baldTires.includes(wheel)));
  steps[STEP.attitude] = stepOf(attitudeMachine, state.attitude);
  bodyPartNames.forEach((name, i) => (steps[STEP.body + i] = stepOf(bodyPartMachine, state.body[name])));
  let part = 0;
  for (const { definition } of car.parts)
    if (definition.machine && part < MOST_PARTS)
      steps[STEP.parts + part++] = partStep(definition.machine, state.parts[definition.name]!);
  return frame;
}

export function writeFrame(frame: CarFrame, out: Pick<BitWriter, 'put'>): void {
  const put = (value: number, scale: Scale): void => out.put(toCode(value, scale), scale.bits);
  const { position: p, velocity: v, angularVelocity: w, numbers, steps } = frame;
  const ticks = Math.round(frame.time * TIME) % 2 ** 24;
  out.put(ticks < 0 ? ticks + 2 ** 24 : ticks, 24);
  out.put(frame.placed, 3);
  put(p.x, ACROSS);
  put(p.y, UP);
  put(p.z, ACROSS);
  for (const value of v) put(value, VELOCITY);
  for (const value of w) put(value, TURNING);
  // The largest part follows from the other three, because a quaternion has length 1.
  const q = frame.quaternion.toArray(),
    largest = q.reduce((best, value, i) => (Math.abs(value) > Math.abs(q[best]!) ? i : best), 0),
    sign = q[largest]! < 0 ? -1 : 1;
  out.put(largest, 2);
  q.forEach((value, i) => {
    if (i !== largest) put(value * sign, QUATERNION);
  });
  for (const section of [ALWAYS, ...SOMETIMES]) {
    const some =
      section.numbers.some(([at, scale]) => toCode(numbers[at]!, scale) !== zeroOf(scale)) ||
      section.steps.some(([at]) => steps[at] !== 0);
    if (section !== ALWAYS) out.put(Number(some), 1);
    if (section !== ALWAYS && !some) continue;
    for (const [at, scale] of section.numbers) put(numbers[at]!, scale);
    for (const [at, bits] of section.steps) out.put(Math.min(steps[at]!, 2 ** bits - 1), bits);
  }
}

/** Whatever the bits say, the frame then holds only finite numbers within their limits, and a unit quaternion. */
export function readFrame(from: Pick<BitReader, 'take'>): CarFrame {
  const frame = new CarFrame(),
    get = (scale: Scale): number => fromCode(from.take(scale.bits), scale);
  frame.time = from.take(24) / TIME;
  frame.placed = from.take(3);
  frame.position.set(get(ACROSS), get(UP), get(ACROSS));
  frame.velocity.set(get(VELOCITY), get(VELOCITY), get(VELOCITY));
  frame.angularVelocity.set(get(TURNING), get(TURNING), get(TURNING));
  const largest = from.take(2),
    rest = [get(QUATERNION), get(QUATERNION), get(QUATERNION)];
  rest.splice(largest, 0, Math.sqrt(Math.max(0, 1 - rest.reduce((sum, value) => sum + value * value, 0))));
  frame.quaternion.fromArray(rest).normalize();
  for (const section of [ALWAYS, ...SOMETIMES]) {
    if (section !== ALWAYS && from.take(1) === 0) continue;
    for (const [at, scale] of section.numbers) frame.numbers[at] = get(scale);
    for (const [at, bits] of section.steps) frame.steps[at] = from.take(bits);
  }
  return frame;
}
