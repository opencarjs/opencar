import { Quaternion, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import { sprungFrontWeight, unsprungMass } from '../config/index.js';
import { breakagePoint, type CarPart, type PartInstance } from '../parts/part.js';
import {
  attitudeMachine,
  type BodyPart,
  bodyPartMachine,
  bodyPartNames,
  type CarCommand,
  type CarState,
  type Differential,
  type Fluid,
  fluidNames,
} from '../state/carState.js';
import type {
  AnyCarEventListener,
  BlowoutCause,
  CarEventListener,
  CarEventName,
  CollisionEvent,
  GameEventMap,
  GameEventName,
  Impact,
  LeakCause,
  WheelIndex,
} from '../state/events.js';
import { EventSpine } from '../state/EventSpine.js';
import { callEach, type ReadonlyStore } from '../state/store.js';
import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import { Air } from './Air.js';
import { isWindow, judge, placeOf } from './bodyParts.js';
import { Drivetrain } from './Drivetrain.js';
import { Fluids } from './Fluids.js';
import { Lights } from './Lights.js';
import { clamp, clamp01, DEG, ease, frameTime, lerp, noise3, sampleCurve, smoothstep } from './math.js';
import { noWater, soak, waterAt } from './Rain.js';
import { RigidBody } from './RigidBody.js';
import { asFields, asList, loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';
import { combinedMass, SoftBody } from './SoftBody.js';
import { Surroundings } from './Surroundings.js';
import { Wheel } from './Wheel.js';

/** Driver controls. Write to these at any time. */
export interface CarInput {
  /** 0..1 */
  throttle: number;
  /** 0..1. Reverses the car from a standstill when `assists.autoReverse` is on. */
  brake: number;
  /** -1 (left) to 1 (right) */
  steer: number;
  /** 0..1 */
  handbrake: number;
  /** 0..1, where 1 is the pedal on the floor. Only used when `transmission.autoClutch` is off. */
  clutch: number;
}

const INPUTS = ['throttle', 'brake', 'steer', 'handbrake', 'clutch'] as const satisfies readonly (keyof CarInput)[];

export interface Pose {
  /** Ground-level point midway between the axles. */
  readonly position?: Vector3;
  /** Keeps the current heading if left out. */
  readonly quaternion?: Quaternion;
  /** Rolling speed in m/s, with wheels, gear and revs to match. Defaults to 0. */
  readonly speed?: number;
}

/** Front left, front right, rear left, rear right. */
export type PerWheel<T> = readonly [T, T, T, T];

export interface CarTemperatures {
  readonly air: number;
  /** Ground under each wheel. */
  readonly road: PerWheel<number>;
  readonly tires: PerWheel<number>;
  /** Discs. */
  readonly brakes: PerWheel<number>;
  /** Brake fluid at each wheel. */
  readonly brakeLines: PerWheel<number>;
  /** Metal and oil. */
  readonly engine: number;
  readonly coolant: number;
  /** Gearbox fluid. */
  readonly transmission: number;
  readonly clutch: number;
  readonly differentials: Readonly<Record<Differential, number>>;
}

/** See `car.fuel`. */
export interface CarFuel {
  readonly litres: number;
  readonly capacity: number;
  /** Burnt at this rate, in l/h. Known even with `fuel.consumption` off. */
  readonly perHour: number;
  /** The same in l/100 km, or `null` while the car hardly moves. */
  readonly per100km: number | null;
}

/** How full each system is, from 1 down to 0. */
export type CarFluids = Readonly<Record<Fluid, number>>;

export interface Headlamp {
  level: number;
  height?: number;
}

/** Share of a beam's mass that resists turning, as if it sat at the wheels. */
const BEAM_INERTIA = 0.25;
const SAVE_FORMAT = 1;
/** What `car.save()` returns. Plain data: keep it, send it, or turn it into JSON. */
export interface CarSave {
  readonly format: typeof SAVE_FORMAT;
  readonly [part: string]: Saved;
}
const SAVED = [
  'forwardSpeed',
  'steerAngle',
  'tractionLimit',
  'tractionSlip',
  'steeringTorque',
  'brakePedal',
  'reversing',
  'engineHit',
  'gearboxHit',
  'previousPosition',
  'previousQuaternion',
  'weighedFuel',
  'slosh',
  'lastVelocity',
  'accumulator',
  'dragThrottle',
  'tumbling',
  'floating',
] as const;
const SAVED_BODY = ['position', 'quaternion', 'velocity', 'angularVelocity'] as const;
const SAVED_CORNER = ['sinceKerb', 'hit'] as const;

/** Steps in the ground lower than this, in metres, are just rough ground. */
const MIN_STEP = 0.012;
/** How far above its bottom a tire feels for a kerb beside it, in metres. Anything lower it slides over. */
const KERB_HEIGHT = 0.04;
/** Most force a rim takes from the side before it gives way, in N. */
const RIM_STRENGTH = 600_000;

/** Distance in metres from the steering axis to the middle of the contact patch. */
const SCRUB_RADIUS = 0.03;

/** Most that water slows a car down with each of its wheels, in m/s^2. */
const MOST_DRAG = 15;

/** Steepest ground a wheel can stand on, as the cosine against the car's up axis. */
const MIN_GROUND_COSINE = 0.25;

/**
 * The whole car without graphics or sound. Runs anywhere three's math runs, including
 * Node and workers. The car's frame is +Z forward, +Y up, +X left, with its origin on the
 * ground midway between the axles.
 */
export class CarSimulation {
  readonly input: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 };
  readonly body = new RigidBody();
  /** Front left, front right, rear left, rear right. */
  readonly wheels: PerWheel<Wheel>;
  readonly drivetrain: Drivetrain;
  softBody: SoftBody | null = null;
  /** Interpolated pose for rendering. */
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  /** Road speed along the car's heading in m/s. Negative in reverse. */
  forwardSpeed = 0;
  /** Steering angle before Ackermann, in radians. Positive turns left. */
  steerAngle = 0;
  /** 1 lets the throttle through, lower is traction control cutting in. */
  tractionLimit = 1;
  /** Driven slip that traction control saw last. */
  private tractionSlip = 0;
  /** Sum of front self-aligning torque in N*m, for force feedback. Pulses with flat spots. */
  steeringTorque = 0;
  /** Drag, downforce, lift and draft. */
  readonly air = new Air();
  /** Brake pedal as the brakes see it, 0..1, after the pedals were swapped for reversing. */
  brakePedal = 0;
  /** Left and right headlamp: how much of its light gets out, 0..1, and its height if it is not in the nose. */
  readonly headlamps: readonly [Headlamp, Headlamp] = [{ level: 1 }, { level: 1 }];
  /** What was added to the car, with this car's own instance of each. */
  readonly parts: readonly { readonly definition: CarPart; readonly instance: PartInstance }[];
  /** What the car can touch: its world, and other cars in the same {@link CarGroup}. */
  readonly surroundings: Surroundings;
  /** What collision events call this car. Set by `Car`. */
  owner: unknown = null;
  /** True while the pedals are swapped because the car is reversing. */
  reversing = false;

  protected readonly events = new EventSpine();
  private readonly lights = new Lights(this.events);
  private readonly fluidSystems = new Fluids(this.events);
  /** Fastest hit near the engine so far in this crash, and how long ago the last one was. */
  private readonly engineHit = { speed: 0, age: 0 };
  private readonly gearboxHit = { speed: 0, age: 0 };
  /** Switches, lamps, gear, engine and tire conditions. Read it or subscribe to parts of it. */
  readonly state: ReadonlyStore<CarState> = this.events.store;
  private readonly centerOfMass = new Vector3();
  private readonly previousPosition = new Vector3();
  private readonly previousQuaternion = new Quaternion();
  private sprungRatio = 1;
  /** Fuel level that the mass was worked out for. */
  private weighedFuel = 1;
  /** How hard the fuel is thrown about, in g. */
  private slosh = 0;
  private readonly lastVelocity = new Vector3();
  private accumulator = 0;
  /** Seconds simulated, and when the car last touched what. */
  private clock = 0;
  private readonly touched = new Map<unknown, number>();
  /** How often the car was put somewhere. Tells a jump from a drive. */
  placed = 0;
  private dragThrottle = 0;
  /** From the start of a blowover or rollover until the car stands on its wheels again. */
  private tumbling = false;
  /** Which axles float on water, until they have grip again. */
  private readonly floating = { front: false, rear: false };
  private readonly groundHit = new RayHit();
  private readonly up = new Vector3();
  private readonly forward = new Vector3();
  private readonly left = new Vector3();
  /** Ground-level point midway between the axles, in the last physics step. */
  readonly origin = new Vector3();
  private readonly tmp = {
    a: new Vector3(),
    b: new Vector3(),
    c: new Vector3(),
    ray: new Vector3(),
    down: new Vector3(),
    v: new Vector3(),
    q: new Quaternion(),
  };
  private readonly corners = Array.from({ length: 4 }, () => ({
    mount: new Vector3(),
    heading: new Vector3(),
    leftward: new Vector3(),
    mountSpeed: 0,
    groundSpeed: 0,
    reach: 0,
    /** Depth of water that the world says is there, if it says so. */
    water: null as number | null,
    /** Slope of the tire where it rests on the edge of a kerb, positive if that is in front. */
    slope: 0,
    /** Force from that edge against the way it rolls, added up over the sub-steps. */
    pushed: 0,
    /** Seconds since it last hit a kerb. */
    sinceKerb: 1,
    tilt: 1,
    vx: 0,
    vy: 0,
    lean: 0,
    lift: 0,
    /** Hardest hit so far while the load stays high, as a share of what bursts the tire. */
    hit: 0,
    fx: 0,
    fy: 0,
    power: 0,
  }));

  constructor(
    public config: CarConfig,
    world: VehicleWorld,
    parts: readonly CarPart[] = [],
  ) {
    this.surroundings = new Surroundings(world);
    this.wheels = [new Wheel(0, config), new Wheel(1, config), new Wheel(2, config), new Wheel(3, config)];
    this.drivetrain = new Drivetrain(config, this.events, this.fluidSystems);
    if (config.visuals.headlights) this.send('headlights.low');
    for (const { name, machine, breakage } of parts) {
      if (breakage && !machine?.events.includes('break'))
        throw new Error(`The part "${name}" has a breakage, but no machine that knows the event "break"`);
      if (machine) this.events.addPart(name, machine);
    }
    this.parts = [];
    this.configure(config);
    this.reset();
    this.parts = parts.map((definition) => ({ definition, instance: this.createPart(definition) }));
    this.events.store.settle();
  }

  private createPart(part: CarPart): PartInstance {
    const { events } = this,
      offset = new Vector3(),
      push = new Vector3();
    return (
      part.create?.({
        simulation: this,
        get state() {
          return events.state.parts[part.name]!;
        },
        send: (event) => events.send(`${part.name}.${event}`),
        applyForce: (force, point) => {
          const { body, sprungRatio } = this;
          // Forwards and sideways it has to move the wheels as well, see `weigh`.
          push.set(force.x * sprungRatio, force.y, force.z * sprungRatio);
          offset.set(point.x, point.y / sprungRatio, point.z);
          body.addForceAt(
            push.applyQuaternion(body.quaternion),
            offset.applyQuaternion(body.quaternion).add(this.origin),
          );
        },
      }) ?? {}
    );
  }

  /** Opens a leak. Does nothing if there is one already. */
  leak(fluid: Fluid, cause: LeakCause = 'command'): void {
    if (!this.events.state.leaks[fluid]) this.events.emit('leak', { fluid, cause });
  }

  /** Seals leaks and fills up, the given fluids or all of them. Works while driving. */
  refill(...fluids: readonly Fluid[]): void {
    const errors: unknown[] = [],
      air = this.config.simulation.ambientTemperature;
    const fill = (fluid: Fluid): void => {
      if (fluid === 'coolant') this.drivetrain.heat.addCoolant(air);
      else if (fluid === 'fuel') this.setFuel(this.config.fuel.capacity);
      else this.fluidSystems.fill(fluid);
      if (fluid === 'brakeFluid') for (const w of this.wheels) w.renewBrakeFluid(this.config);
      this.events.emit('refill', { fluid });
    };
    callEach(new Set(fluids.length > 0 ? fluids : fluidNames), fill, errors);
    if (errors.length > 0) throw errors[0];
  }

  get fluids(): CarFluids {
    return { ...this.fluidSystems.levels };
  }

  /** Harms the engine by a share of its health: 1 makes it seize. */
  damageEngine(amount = 1): void {
    this.drivetrain.damageEngine(amount, 'command');
  }

  /** Harms the gearbox by a share of its health: 1 breaks it. */
  damageGearbox(amount = 1): void {
    this.drivetrain.damageGearbox(amount, 'command');
  }

  /** Breaks a forward gear, or reverse with -1. */
  breakGear(gear: number): void {
    this.drivetrain.breakGear(gear, 'command');
  }

  /** Wears the clutch by a share of its life. 1, the default, burns it through. */
  wearClutch(amount = 1): void {
    this.drivetrain.wearClutch(amount, 'command');
  }

  /** Breaks a differential, so that its axle gets no drive. */
  breakDifferential(differential: Differential): void {
    this.drivetrain.breakDifferential(differential, 'command');
  }

  /** What a hit does to the engine and to everything that holds a fluid. */
  private breakMechanics({ point, speed }: CollisionEvent): void {
    const { leaks, engine, gearbox, rate, leakSpeed } = this.config.mechanicalDamage,
      { length, wheelbase } = this.config.chassis,
      { position } = this.config.engine;
    // The gearbox sits behind a front engine, or next to it with front-wheel drive, and otherwise at the rear axle.
    const gearboxZ =
      position !== 'front'
        ? -wheelbase / 2
        : this.config.drivetrain.layout === 'fwd'
          ? wheelbase / 2
          : wheelbase * 0.15;
    if (rate === 0 || speed < leakSpeed) return;
    const at = this.toCar(point, this.tmp.a),
      near = (x: number, y: number, z: number, radius: number): boolean =>
        at.distanceTo(this.tmp.c.set(x, y, z)) <= radius;
    const atEngine = near(
        0,
        0.2,
        { front: wheelbase / 2, middle: -wheelbase * 0.25, rear: -length * 0.42 }[position],
        1,
      ),
      hit: Fluid[] = [],
      errors: unknown[] = [];
    if (leaks) {
      if (near(0, 0.5, length * 0.45, 0.9)) hit.push('coolant');
      if (speed >= leakSpeed * 1.3 && this.wheels.some(({ restPosition: p }) => near(p.x, p.y, p.z, 0.7)))
        hit.push('brakeFluid');
      if (speed >= leakSpeed * 1.3 && near(...this.config.fuel.tank, 1.1)) hit.push('fuel');
      if (speed >= leakSpeed * 1.5 && atEngine) hit.push('engineOil');
      if (speed >= leakSpeed * 1.5 && near(0, 0.2, position === 'front' ? 0 : gearboxZ, 1))
        hit.push('transmissionFluid');
    }
    callEach(new Set(hit), (fluid) => this.leak(fluid, 'impact'), errors);
    if (engine && atEngine) {
      // One crash lasts several steps. Only its peak counts.
      const harm = (rate * (speed - Math.max(this.engineHit.speed, leakSpeed * 1.5))) / 40;
      this.engineHit.age = 0;
      this.engineHit.speed = Math.max(this.engineHit.speed, speed);
      callEach(new Set([harm]), (amount) => this.drivetrain.damageEngine(amount, 'impact'), errors);
    }
    // Through a crumpled nose it feels less.
    const share = near(0, 0.2, gearboxZ, 1.2) ? 1 : near(0, 0.2, gearboxZ, 2.4) ? 0.4 : 0;
    if (gearbox && share > 0) {
      const harm = (rate * share * (speed - Math.max(this.gearboxHit.speed, leakSpeed * 1.5))) / 40;
      this.gearboxHit.age = 0;
      this.gearboxHit.speed = Math.max(this.gearboxHit.speed, speed);
      callEach(new Set([harm]), (amount) => this.drivetrain.damageGearbox(amount, 'impact'), errors);
    }
    if (errors.length > 0) throw errors[0];
  }

  /** What a hit does to bumpers, mirrors and windows. */
  private breakBody({ point, speed }: CollisionEvent): void {
    const { panels, glass, toughness } = this.config.bodyDamage;
    if (!panels && !glass) return;
    const at = this.toCar(point, this.tmp.a),
      { b: place, c: bend } = this.tmp,
      { body } = this.events.state,
      broken: [BodyPart, 'crack' | 'lose'][] = [];
    for (const part of bodyPartNames) {
      const isGlass = isWindow(part);
      if (body[part] === 'gone' || !(isGlass ? glass : panels)) continue;
      placeOf(part, this.config, place);
      const bent = isGlass ? (this.softBody?.displacementAt(place, bend).length() ?? 0) : 0,
        verdict = judge(part, at.distanceTo(place), speed, bent, toughness);
      if (verdict) broken.push([part, verdict]);
    }
    const errors: unknown[] = [];
    callEach(new Set(broken), ([part, verdict]) => this.changeBody(part, verdict), errors);
    if (errors.length > 0) throw errors[0];
  }

  private changeBody(part: BodyPart, event: 'crack' | 'lose'): void {
    const from = this.events.state.body[part],
      to = bodyPartMachine.next(from, event);
    if (to !== from) this.events.emit('bodyPart', { part, from, to });
  }

  /** Takes off a bumper or a mirror, or breaks a window. `crack` only cracks it, which does nothing to a bumper. */
  breakBodyPart(part: BodyPart, how: 'crack' | 'lose' = 'lose'): void {
    if (!bodyPartNames.includes(part)) throw new Error(`The body has no part "${part}"`);
    if (how === 'lose' || isWindow(part)) this.changeBody(part, how);
  }

  /** A point in the world, as the car sees it. */
  private toCar(point: Vector3, out: Vector3): Vector3 {
    return out
      .copy(point)
      .sub(this.carOrigin(this.tmp.b))
      .applyQuaternion(this.tmp.q.copy(this.body.quaternion).invert());
  }

  /** Breaks the parts that a hit reached. */
  private breakParts({ point, speed }: CollisionEvent): void {
    const at = this.toCar(point, this.tmp.a);
    const hit = this.parts.filter(({ definition: { breakage: b } }) => {
      if (!b || speed < b.speed) return false;
      return at.distanceTo(this.tmp.c.set(...breakagePoint(b, this.config))) <= b.radius;
    });
    this.sendToParts(hit, 'break');
  }

  /** Reaches every part, even if a listener throws on the way. */
  private sendToParts(parts: CarSimulation['parts'], event: string): void {
    const errors: unknown[] = [];
    for (const { definition: d } of parts)
      try {
        if (d.machine) this.events.send(`${d.name}.${event}`);
      } catch (error) {
        errors.push(error);
      }
    if (errors.length > 0) throw errors[0];
  }

  on<K extends CarEventName>(name: K, listener: CarEventListener<K>): () => void {
    return this.events.on(name, listener);
  }
  /** Hears every event, in order. */
  onAny(listener: AnyCarEventListener): () => void {
    return this.events.onAny(listener);
  }
  /**
   * Tells the car something only your game knows. It stays true until you say otherwise, so send it
   * when it changes. Returns whether it did.
   */
  emit<K extends GameEventName>(name: K, event: GameEventMap[K]): boolean {
    const { state } = this.events;
    const valid = (value: number, what: string): number => {
      if (!Number.isFinite(value)) throw new TypeError(`The ${what} must be a number, got ${value}`);
      return value;
    };
    if (name === 'draft') {
      const strength = clamp01(valid((event as GameEventMap['draft']).strength, 'strength of a draft'));
      if (strength === state.draft) return false;
      this.events.emit('draft', { strength });
      return true;
    }
    if (name === 'rain') {
      const { water, puddles = 0 } = event as GameEventMap['rain'],
        next = {
          water: clamp(valid(water, 'depth of the water'), 0, 100),
          puddles: clamp(valid(puddles, 'depth of the puddles'), 0, 1000),
        };
      if (next.water === state.rain.water && next.puddles === state.rain.puddles) return false;
      this.events.emit('rain', next);
      return true;
    }
    const { velocity, gusts = 0 } = event as GameEventMap['wind'];
    const [x, y, z] = velocity.map((v) => valid(v, 'velocity of the wind')) as [number, number, number],
      next = { velocity: [x, y, z] as const, gusts: clamp01(valid(gusts, 'gusts')) };
    const before = state.wind;
    if (next.gusts === before.gusts && next.velocity.every((v, i) => v === before.velocity[i])) return false;
    this.events.emit('wind', next);
    return true;
  }

  /** Works a light switch or a part, such as `'indicators.left'` or `'wing.break'`. Returns whether that changed anything. */
  send(command: CarCommand | `${string}.${string}`): boolean {
    return this.events.send(command);
  }
  /** Bursts a tire. Does nothing if it has burst already. */
  blowTire(wheel: WheelIndex, cause: BlowoutCause = 'command'): void {
    if (!this.hasBurst(wheel)) this.events.emit('blowout', { wheel, cause });
  }

  private hasBurst(wheel: WheelIndex): boolean {
    const condition = this.events.state.tires[wheel];
    return condition === 'blown' || condition === 'gone';
  }

  /** How wet the roads are, from 0 (dry) to 1 (wet through), without what the world itself says. For effects and sounds. */
  get wetness(): number {
    const { water, puddles } = this.events.state.rain;
    return smoothstep(0, 0.35, Math.max(water, puddles * 0.05));
  }

  /** What the car drives on. May be swapped at any time. */
  get world(): VehicleWorld {
    return this.surroundings.world;
  }
  set world(world: VehicleWorld) {
    this.surroundings.world = world;
  }

  /** Applies a new configuration without disturbing the car's motion. */
  /** Works out mass, balance and inertia, which change as the tank empties. */
  private weigh(level = this.fluidSystems.levels.fuel): void {
    const { chassis: c, fuel } = this.config;
    this.weighedFuel = level;
    const unsprung = unsprungMass(this.config, 'front') + unsprungMass(this.config, 'rear'),
      full = c.mass - unsprung,
      // Most of a very light car cannot be fuel.
      missing = Math.min((1 - level) * fuel.capacity * fuel.density, 0.5 * full);
    this.body.mass = full - missing;
    this.sprungRatio = this.body.mass / (c.mass - missing);
    // The body stands for the whole car without having all of its mass. Forces along the road are made smaller for that,
    // and heights larger, so that braking and cornering shift as much weight as they do with the wheels counted.
    this.centerOfMass.set(
      0,
      (c.centerOfMassHeight * c.mass) / full,
      c.wheelbase * (sprungFrontWeight(this.config) - 0.5),
    );
    if (missing > 0)
      this.centerOfMass
        .multiplyScalar(full)
        .addScaledVector(this.tmp.a.fromArray(fuel.tank), -missing)
        .divideScalar(this.body.mass);
    const tall = c.height - c.groundClearance,
      k = this.body.mass / 12;
    this.body.inertia.set(
      k * (tall ** 2 + c.length ** 2) * c.inertiaScale[0],
      k * (c.width ** 2 + c.length ** 2) * c.inertiaScale[1],
      k * (c.width ** 2 + tall ** 2) * c.inertiaScale[2],
    );
  }

  /** Empties the tank by what the engine burns, and the car gets lighter. */
  private useFuel(dt: number): void {
    const { body, lastVelocity } = this;
    // Sideways and lengthwise only, smoothed like fuel that takes a moment to move.
    const pull = this.tmp.a
      .copy(body.velocity)
      .sub(lastVelocity)
      .divideScalar(9.81 * dt);
    lastVelocity.copy(body.velocity);
    this.slosh += (Math.min(3, Math.hypot(pull.x, pull.z)) - this.slosh) * ease(dt, 0.25);
    this.drivetrain.updateFuel(this.slosh, dt);
    // A tenth of a litre or so is not worth weighing.
    if (Math.abs(this.weighedFuel - this.fluidSystems.levels.fuel) < 0.002) return;
    const origin = this.carOrigin(this.tmp.b);
    this.weigh();
    body.position.copy(this.centerOfMass).applyQuaternion(body.quaternion).add(origin);
  }

  /** False while the engine gets no fuel: the tank is empty, or what is left sloshes away from the pump. */
  get feeding(): boolean {
    return this.fluidSystems.feeding;
  }

  /**
   * Everything about the car as plain data that survives JSON: where it is, how fast, how dented, worn, hot and full.
   * It does not hold the config or the pedals.
   */
  save(): CarSave {
    return {
      format: SAVE_FORMAT,
      car: saveFields(this, SAVED),
      body: saveFields(this.body, SAVED_BODY),
      corners: this.corners.map((c) => saveFields(c, SAVED_CORNER)),
      wheels: this.wheels.map((w) => w.save()),
      drivetrain: this.drivetrain.save(),
      fluids: this.fluidSystems.save(),
      softBody: this.softBody?.save() ?? null,
      air: this.air.save(),
      lights: this.lights.save(),
      state: this.events.save(),
      parts: Object.fromEntries(
        this.parts.flatMap(({ definition: { name }, instance }) => (instance.save ? [[name, instance.save()]] : [])),
      ),
    };
  }

  /**
   * Puts the car back into a saved state. With the same config, world and pedals it then drives on exactly as it
   * did. Throws and changes nothing if the save does not fit.
   */
  load(save: CarSave): void {
    const before = this.save();
    try {
      this.restore(upgrade(this.recentre(save)));
    } catch (error) {
      this.restore(before);
      throw error;
    }
    this.events.emit('load', {});
  }

  /** Moves the car part of the way, 0 to 1, to where another save has it. Smooths the steps between two saves. */
  blend(save: CarSave, share: number): void {
    const { body } = this,
      position = new Vector3(),
      quaternion = new Quaternion();
    const towards = (
      at: Vector3,
      turn: Quaternion,
      saved: Saved | undefined,
      keys: readonly [string, string],
    ): void => {
      const pose = { [keys[0]]: position, [keys[1]]: quaternion };
      loadFields(pose, keys, saved, 'pose');
      at.lerp(position, share);
      turn.slerp(quaternion, share);
    };
    towards(body.position, body.quaternion, this.recentre(save)['body'], ['position', 'quaternion']);
    towards(this.previousPosition, this.previousQuaternion, save['car'], ['previousPosition', 'previousQuaternion']);
    const time = { accumulator: 0 };
    loadFields(time, ['accumulator'], save['car'], 'car');
    this.accumulator = lerp(this.accumulator, time.accumulator, share);
    this.locate();
    this.interpolate(this.accumulator * this.config.simulation.rate);
  }

  /**
   * Saves up to 0.4.0, which know no rain, have the body around a center of mass that left the wheels out. Moves it to
   * where it is now, or the car would be pressed into the road.
   */
  private recentre(save: CarSave): CarSave {
    const state = (save as CarSave | null)?.['state'];
    if (typeof state !== 'object' || state === null || 'rain' in state) return save;
    const { chassis: c, fuel } = this.config,
      body = {
        position: new Vector3(),
        quaternion: new Quaternion(),
        velocity: new Vector3(),
        angularVelocity: new Vector3(),
      },
      tank = { weighedFuel: 1 };
    loadFields(body, SAVED_BODY, save['body'], 'body');
    loadFields(tank, ['weighedFuel'], save['car'], 'car');
    const now = this.weighedFuel;
    this.weigh(tank.weighedFuel);
    const mass = this.body.mass / this.sprungRatio,
      old = new Vector3(0, c.centerOfMassHeight, c.wheelbase * (c.frontWeight - 0.5))
        .multiplyScalar(c.mass)
        .addScaledVector(new Vector3().fromArray(fuel.tank), mass - c.mass)
        .divideScalar(mass),
      shift = this.centerOfMass.clone().sub(old).applyQuaternion(body.quaternion);
    this.weigh(now);
    body.position.add(shift);
    body.velocity.add(shift.cross(body.angularVelocity).negate());
    return { ...save, body: saveFields(body, SAVED_BODY) };
  }

  private restore(save: CarSave): void {
    const data = asFields(save, 'the save');
    if (data['format'] !== SAVE_FORMAT)
      throw new Error(`Cannot load a save of format ${JSON.stringify(data['format'])}`);
    // First, because the rest asks the state what is broken.
    this.events.load(data['state'], 'state');
    this.fluidSystems.load(data['fluids'], 'fluids');
    loadFields(this, SAVED, data['car'], 'car');
    loadFields(this.body, SAVED_BODY, data['body'], 'body');
    this.body.force.set(0, 0, 0);
    this.body.torque.set(0, 0, 0);
    asList(data['corners'], 'corners', 4).forEach((c, i) =>
      loadFields(this.corners[i]!, SAVED_CORNER, c, `corners.${i}`),
    );
    asList(data['wheels'], 'wheels', 4).forEach((w, i) => this.wheels[i]!.restore(w, `wheels.${i}`, this.config));
    this.drivetrain.load(data['drivetrain'], 'drivetrain');
    this.softBody?.load(data['softBody'], 'softBody');
    this.air.load(data['air'], 'air');
    this.lights.load(data['lights'], 'lights');
    const parts = asFields(data['parts'], 'parts');
    for (const { definition, instance } of this.parts) {
      const part = parts[definition.name];
      if (part !== undefined) instance.load?.(part);
    }
    this.weigh(this.weighedFuel);
    this.locate();
    this.interpolate(this.accumulator * this.config.simulation.rate);
  }

  /** Litres in the tank and what the engine burns. */
  get fuel(): CarFuel {
    const { capacity, rate } = this.config.fuel,
      { flow, levels } = this.fluidSystems,
      speed = this.body.velocity.length();
    return {
      litres: levels.fuel * capacity,
      capacity,
      perHour: flow * rate * 3600,
      per100km: speed > 1.5 ? ((flow * rate) / speed) * 100_000 : null,
    };
  }

  /** Fills the tank to this many litres, or drains it. Starts an engine that had run dry. */
  setFuel(litres: number): void {
    if (!Number.isFinite(litres)) throw new TypeError(`Litres must be a number, got ${litres}`);
    const { levels } = this.fluidSystems,
      wasEmpty = levels.fuel === 0;
    levels.fuel = clamp01(litres / this.config.fuel.capacity);
    if (wasEmpty) this.drivetrain.startEngine();
  }

  configure(config: CarConfig): void {
    // Keep the chassis where it is even if its centre of mass moves.
    const origin = this.carOrigin(new Vector3());
    if (config.visuals.headlights !== this.config.visuals.headlights)
      this.send(config.visuals.headlights ? 'headlights.low' : 'headlights.off');
    const before = this.config;
    this.config = config;
    this.weigh();
    this.body.position.copy(this.centerOfMass).applyQuaternion(this.body.quaternion).add(origin);
    for (const w of this.wheels) w.configure(config);
    this.drivetrain.configure(config);
    // Nobody is going to pick first gear for an automatic.
    if (
      config.transmission.mode === 'automatic' &&
      before.transmission.mode === 'manual' &&
      this.drivetrain.targetGear === 0
    )
      this.drivetrain.selectGear(1);
    if (!config.softBody.enabled) this.softBody = null;
    else if (!this.softBody?.configure(config)) {
      this.softBody = new SoftBody(config);
      for (const w of this.wheels) w.damage.set(0, 0, 0);
    }
  }

  private carOrigin(out: Vector3): Vector3 {
    return out.copy(this.centerOfMass).negate().applyQuaternion(this.body.quaternion).add(this.body.position);
  }

  /** Puts the car somewhere, repaired and at rest unless `speed` is given. */
  reset(pose: Pose = {}): void {
    for (const w of this.wheels) w.reset(this.config);
    this.drivetrain.heat.reset();
    this.place(pose);
    this.repair();
    this.emit('draft', { strength: 0 });
  }

  /** Puts the car back on its wheels where it is, at rest and as damaged as it was. */
  recover(): void {
    const { body, tmp: t, world } = this;
    const nose = t.a.set(0, 0, 1).applyQuaternion(body.quaternion);
    // Standing on end, the nose points up or down. Then the roof or the belly tells where it was going.
    if (Math.hypot(nose.x, nose.z) < 0.2) nose.set(0, -Math.sign(nose.y), 0).applyQuaternion(body.quaternion);
    const quaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(nose.x, nose.z));
    const position = body.position.clone();
    // Looks for ground from just above the car first, so that a bridge over it is not taken for the road.
    for (const above of [0.5, this.config.chassis.length]) {
      t.ray.copy(body.position).setY(body.position.y + above);
      if (!world.raycast(t.ray, t.down.set(0, -1, 0), above + 50, this.groundHit.reset())) continue;
      position.y = t.ray.y - this.groundHit.distance;
      break;
    }
    this.place({ position, quaternion });
  }

  private place(pose: Pose): void {
    const { body } = this;
    this.placed++;
    const lift = (this.config.suspension.front.rideHeight + this.config.suspension.rear.rideHeight) / 2;
    if (pose.quaternion) body.quaternion.copy(pose.quaternion).normalize();
    if (!Number.isFinite(body.quaternion.length())) body.quaternion.identity();
    const ground = pose.position ? new Vector3().copy(pose.position) : this.carOrigin(new Vector3());
    // Nobody knows where it was, so it starts over.
    if (!Number.isFinite(ground.length())) ground.set(0, lift, 0);
    if (pose.position) ground.addScaledVector(new Vector3(0, 1, 0).applyQuaternion(body.quaternion), lift);
    body.position.copy(this.centerOfMass).applyQuaternion(body.quaternion).add(ground);
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
    for (const w of this.wheels) w.stop();
    this.drivetrain.reset();
    if (pose.speed) {
      body.velocity.set(0, 0, pose.speed).applyQuaternion(body.quaternion);
      for (const w of this.wheels) w.spin = pose.speed / w.tireConfig.radius;
      this.drivetrain.matchSpeed(this.wheels);
    }
    this.forwardSpeed = pose.speed ?? 0;
    this.steerAngle = this.accumulator = 0;
    this.tractionLimit = 1;
    this.tractionSlip = 0;
    this.touched.clear();
    this.air.reset();
    this.dragThrottle = 0;
    this.reversing = false;
    this.up.set(0, 1, 0).applyQuaternion(body.quaternion);
    // Putting it down on its roof is not a rollover.
    this.tumbling = this.up.y < 0.9;
    this.updateState(0, 0);
    this.watchAttitude();
    this.previousPosition.copy(ground);
    this.previousQuaternion.copy(body.quaternion);
    this.position.copy(ground);
    this.quaternion.copy(body.quaternion);
    this.lastVelocity.copy(body.velocity);
    this.slosh = 0;
  }

  /** Fits new tires, on the given wheels or on all of them. Works while driving. */
  repairTires(...wheels: readonly WheelIndex[]): void {
    const errors: unknown[] = [];
    for (const w of this.wheels) {
      if (wheels.length > 0 && !wheels.includes(w.index)) continue;
      w.tire.repair();
      try {
        this.events.emit('tireRepair', { wheel: w.index });
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw errors[0];
  }

  /** Wears tires down to this much, from 0 (new) to 1 (worn through), on the given wheels or on all. Never makes them newer. */
  wearTires(wear: number, ...wheels: readonly WheelIndex[]): void {
    for (const { index, tire } of this.wheels)
      if (wheels.length === 0 || wheels.includes(index))
        tire.tread.forEach((worn, i) => (tire.tread[i] = Math.max(worn, clamp01(wear))));
  }

  /** Temperature of the ground under a wheel. Rain brings a road to that of the air. */
  private roadUnder({ surface, wet }: Wheel): number {
    const { ambientTemperature, roadTemperature } = this.config.simulation;
    return (
      surface.temperature ?? (wet.amount > 0 ? lerp(roadTemperature, ambientTemperature, wet.amount) : roadTemperature)
    );
  }

  /** Everything that has a temperature, in degC. Lists go front left, front right, rear left, rear right. */
  get temperatures(): CarTemperatures {
    const [fl, fr, rl, rr] = this.wheels;
    const each = (read: (w: Wheel) => number): PerWheel<number> => [read(fl), read(fr), read(rl), read(rr)];
    const { engine, coolant, transmission, clutch, differentials } = this.drivetrain.heat;
    return {
      air: this.config.simulation.ambientTemperature,
      road: each((w) => this.roadUnder(w)),
      tires: each((w) => w.tire.temperature),
      brakes: each((w) => w.brakeTemperature),
      brakeLines: each((w) => w.brakeLineTemperature),
      engine,
      coolant,
      transmission,
      clutch,
      differentials: { ...differentials },
    };
  }

  /** Straightens the body, fits new tires, mends everything from the engine to the differentials, and fills everything up. */
  repair(): void {
    const { seized } = this.drivetrain,
      dry = this.fluidSystems.levels.fuel === 0;
    for (const fluid of fluidNames) this.fluidSystems.fill(fluid);
    this.drivetrain.repair();
    this.engineHit.speed = this.gearboxHit.speed = 0;
    this.softBody?.repair();
    for (const w of this.wheels) {
      w.damage.set(0, 0, 0);
      w.tire.repair();
      w.renewBrakeFluid(this.config);
    }
    try {
      this.events.emit('repair', {});
    } finally {
      try {
        if (seized || dry) this.drivetrain.startEngine();
      } finally {
        this.sendToParts(this.parts, 'repair');
      }
    }
  }

  /** Advances by a variable frame time using fixed steps, then interpolates the render pose. */
  advance(dt: number): void {
    const step = 1 / this.config.simulation.rate,
      errors: unknown[] = [];
    this.accumulator += frameTime(dt, this.config.simulation.maxFrameTime);
    while (this.accumulator >= step) {
      this.accumulator -= step;
      this.remember();
      try {
        this.step(step);
      } catch (error) {
        // From a listener. Time goes on, or it would pile up and run all at once later.
        errors.push(error);
      }
    }
    // Written like in `restore`, which has to get the same to the last bit.
    this.interpolate(this.accumulator * this.config.simulation.rate);
    if (errors.length > 0) throw errors[0];
  }

  /** Remembers the pose before a step, for {@link interpolate}. */
  remember(): void {
    this.carOrigin(this.previousPosition);
    this.previousQuaternion.copy(this.body.quaternion);
  }

  /** Places the car between its last two steps, for rendering. */
  interpolate(alpha: number): void {
    this.carOrigin(this.position).lerpVectors(this.previousPosition, this.position.clone(), alpha);
    this.quaternion.slerpQuaternions(this.previousQuaternion, this.body.quaternion, alpha);
  }

  /** One fixed physics step. Prefer {@link advance}. */
  step(dt: number): void {
    this.push(dt);
    this.body.integrateVelocity(dt);
    this.stop(dt);
    this.move(dt);
  }

  /** Works out where the car is and which way it points. */
  locate(): void {
    const { body } = this;
    this.up.set(0, 1, 0).applyQuaternion(body.quaternion);
    this.forward.set(0, 0, 1).applyQuaternion(body.quaternion);
    this.left.set(1, 0, 0).applyQuaternion(body.quaternion);
    this.carOrigin(this.origin);
  }

  /** First part of a step: all forces on the car. A {@link CarGroup} runs each part for all its cars in turn. */
  push(dt: number): void {
    const { body, config, wheels, drivetrain } = this;
    this.clock += dt;
    // A controller that was just unplugged reads undefined. One such value would spoil every number in here for good.
    for (const pedal of INPUTS) if (!(this.input[pedal] >= -Infinity)) this.input[pedal] = 0;
    this.locate();
    this.forwardSpeed = body.velocity.dot(this.forward);

    const { gas, brake } = this.pedals();
    this.brakePedal = brake;
    for (const { instance } of this.parts) instance.step?.(dt);
    this.steer(dt);
    this.controlTraction(dt);
    if (config.transmission.mode === 'automatic')
      drivetrain.updateAutomatic(gas, brake > 0.05, Math.max(0, this.forwardSpeed), dt);
    drivetrain.update(Math.max(gas, this.cancelEngineBraking(dt)), clamp01(this.input.clutch), this.tractionLimit, dt);
    drivetrain.controlCenter(
      wheels,
      Math.max(brake, this.input.handbrake),
      Math.abs(this.body.angularVelocity.dot(this.up) * this.forwardSpeed) / 9.81,
      Math.abs(this.forwardSpeed),
      dt,
    );
    this.brake(brake, dt);
    const { placed } = this;
    for (const w of wheels) this.findGround(w);
    // A listener moved the car away. Forces from where it was would throw it about.
    if (this.placed !== placed) return;

    const substeps = config.simulation.tireSubsteps,
      h = dt / substeps;
    for (let i = 0; i < substeps; i++) {
      for (const w of wheels) this.stepCorner(w, h);
      drivetrain.step(wheels, h);
      for (const w of wheels) {
        const resistance = w.grounded
          ? (w.tireConfig.rollingResistance +
              w.surface.rollingResistance +
              w.tire.flatSpots.depth * w.tireConfig.flatSpots.rollingResistance +
              this.brokenTireResistance(w)) *
            w.load *
            w.rollingRadius
          : 0;
        w.applyFriction(resistance, h);
      }
    }
    if (this.placed !== placed) return;
    this.applyWheelForces(substeps, dt);
    this.applyBodyForces(dt);
    for (const w of wheels) this.wearTire(w, dt);
    this.fluidSystems.step(config, dt);
    drivetrain.updateDamage(dt);
    this.useFuel(dt);
    for (const hit of [this.engineHit, this.gearboxHit]) if ((hit.age += dt) > 0.5) hit.speed = 0;
    this.updateState(brake, dt);
    this.watchAttitude();
    this.watchWater();

    this.softBody?.step(body, this.centerOfMass, this.surroundings, dt);
  }

  /** Second part: what bodywork could not stop is stopped hard. */
  stop(dt: number): void {
    this.softBody?.resolveHardContacts(this.body);
    for (const w of this.wheels) this.hitSideways(w, dt);
  }

  /** Last part: moves the car and tells what it hit. Returns that, unless it was nothing. */
  move(dt: number): Impact | null {
    this.body.integratePosition(dt);
    const event = this.softBody?.describeImpact() ?? null;
    if (event) this.takeHit(event);
    return event;
  }

  /** Everything a collision does besides denting the body. */
  takeHit(impact: Impact): void {
    const last = this.touched.get(impact.object) ?? -Infinity,
      event: CollisionEvent = { ...impact, first: this.clock - last > 0.25 };
    if (this.touched.size > 16) this.touched.clear();
    this.touched.set(impact.object, this.clock);
    this.bendSuspension();
    const errors: unknown[] = [];
    // Listeners hear about the hit last, so that a repair in one of them is not undone by the same hit.
    callEach(
      new Set([
        () => this.breakMechanics(event),
        () => this.breakBody(event),
        () => this.breakParts(event),
        () => this.events.emit('collision', event),
      ]),
      (act) => act(),
      errors,
    );
    if (errors.length > 0) throw errors[0];
  }

  /** Reads the pedals, swapping them while the car is being driven backwards. */
  private pedals(): { gas: number; brake: number } {
    const { config, drivetrain, forwardSpeed } = this;
    const gas = clamp01(this.input.throttle),
      brake = clamp01(this.input.brake);
    if (config.transmission.mode !== 'automatic' || !config.assists.autoReverse) {
      this.reversing = false;
      return { gas, brake };
    }
    if (drivetrain.targetGear >= 0) {
      if (brake > 0.1 && gas < 0.05 && Math.abs(forwardSpeed) < 0.4) drivetrain.selectGear(-1);
    } else if (gas > 0.1 && forwardSpeed > -0.6) drivetrain.selectGear(1);
    this.reversing = drivetrain.targetGear < 0;
    return this.reversing ? { gas: brake, brake: gas } : { gas, brake };
  }

  private steer(dt: number): void {
    const { steering: s } = this.config;
    let limit = s.maxAngle * DEG * clamp01(sampleCurve(s.speedLimit, Math.abs(this.forwardSpeed)));
    // In a slide, steering into it may always reach the way the car really goes, and a bit further.
    if (this.forwardSpeed > 3) {
      const slide = Math.atan2(this.body.velocity.dot(this.left), this.forwardSpeed);
      if (slide * this.input.steer < 0) limit = clamp(Math.abs(slide) + 0.12, limit, s.maxAngle * DEG);
    }
    const push = clamp(this.input.steer, -1, 1),
      target = -Math.sign(push) * clamp01(sampleCurve(s.curve, Math.abs(push))) * limit,
      rate = Math.min(s.rate * DEG, Math.max(0, sampleCurve(s.response, Math.abs(this.forwardSpeed))) * limit) * dt;
    this.steerAngle += clamp(target - this.steerAngle, -rate, rate);
    this.align();
  }

  /** Turns and leans each wheel, by `steerAngle`, its suspension and what is bent. */
  protected align(): void {
    const { steering: s, chassis: c } = this.config,
      tan = Math.tan(this.steerAngle);
    for (const w of this.wheels) {
      const ackermann =
        w.axle === 'front'
          ? Math.atan((c.wheelbase * tan) / Math.max(0.1, c.wheelbase - (w.side * c.trackFront * tan) / 2))
          : 0;
      const base = w.axle === 'front' ? lerp(this.steerAngle, ackermann, s.ackermann) : 0;
      // A mount knocked backwards drags the wheel out of line.
      w.steerAngle =
        base -
        w.side * (w.suspension.toe + w.suspension.bumpSteer * this.steeringTravel(w)) * DEG +
        w.side * clamp(w.damage.z * 0.9 - w.damage.x * w.side * 0.5, -0.25, 0.25);
      w.camber =
        (w.suspension.camber + w.suspension.camberGain * (w.compression + w.suspension.rideHeight)) * DEG +
        clamp(w.damage.x * w.side * 0.8, -0.2, 0.2);
      // Joined wheels lean together, whichever of them stands on the bump.
      if (w.joined)
        w.camber -= Math.atan(
          (w.compression - this.wheels[w.index ^ 1]!.compression) / (2 * Math.abs(w.restPosition.x)),
        );
    }
  }

  /** Travel that turns a wheel. A beam going straight up turns neither of its wheels. */
  private steeringTravel(w: Wheel): number {
    return w.joined
      ? (w.compression - this.wheels[w.index ^ 1]!.compression) / 2
      : w.compression + w.suspension.rideHeight;
  }

  /**
   * On ice, engine braking alone can make the driven wheels slide. Once ABS has let go of their brakes and
   * they still slide, this opens the throttle just enough to let them roll. Returns that throttle.
   */
  private cancelEngineBraking(dt: number): number {
    const dragged =
      this.config.assists.abs &&
      this.input.handbrake < 0.05 &&
      this.wheels.some(
        (w) =>
          this.drivetrain.isDriven(w) &&
          w.grounded &&
          w.absRelease < 0.1 &&
          w.tire.slipRatio < -w.tireConfig.peakSlipRatio,
      );
    this.dragThrottle = clamp(this.dragThrottle + (dragged ? 0.7 : -2) * dt, 0, 0.1);
    return this.dragThrottle;
  }

  private controlTraction(dt: number): void {
    let slip = 0;
    // Slip ratio explodes near a standstill, so measure slip speed against a minimum road speed.
    const road = Math.max(Math.abs(this.forwardSpeed), 7);
    for (const w of this.wheels) {
      if (!this.drivetrain.isDriven(w) || !w.grounded) continue;
      // What the tire needs for cornering is not there for driving. Full throttle would push the car sideways.
      const cornering = Math.tan(w.tire.slipAngle) / Math.tan(w.tireConfig.peakSlipAngle * DEG),
        room = Math.sqrt(Math.max(0.05, 1 - cornering * cornering));
      slip = Math.max(
        slip,
        (Math.abs(w.spin) * w.rollingRadius - Math.abs(this.forwardSpeed)) / (road * w.tireConfig.peakSlipRatio * room),
      );
    }
    slip = Math.min(slip, 4);
    // Steers towards peak slip, and holds against slip that is building up before it gets there.
    const error = this.config.assists.tractionControl ? 0.9 - slip : 1,
      rise = this.config.assists.tractionControl && slip > 0.3 ? slip - this.tractionSlip : 0;
    this.tractionSlip = slip;
    this.tractionLimit = clamp(this.tractionLimit + dt * clamp(error * 4, -3, 4) - 0.4 * rise, 0.2, 1);
  }

  private brake(pedal: number, dt: number): void {
    const { config, wheels } = this,
      speed = Math.abs(this.forwardSpeed),
      fluid = this.fluidSystems.supply('brakeFluid');
    for (const w of wheels) {
      w.updateAbs(config.assists.abs, this.forwardSpeed, dt);
      const hand = w.axle === 'rear' ? clamp01(this.input.handbrake) * config.brakes.handbrakeTorque : 0;
      w.brakeTorque = (pedal * w.maxBrakeTorque * w.absRelease * w.brakeLinePressure * fluid + hand) * w.brakeFade;
    }
    if (config.assists.stabilityControl && this.forwardSpeed > 5 && !(this.input.handbrake > 0.1)) {
      // Compare the turn rate with what the steering asks for, and brake one wheel to correct it.
      // On slippery ground a car cannot turn as fast as it is asked to. Pulling it round anyway would spin it.
      const grip = config.tires.front.lateralGrip * Math.min(wheels[0].groundGrip, wheels[1].groundGrip),
        limit = (grip * 9.81) / speed;
      const wanted = clamp(
        (speed * Math.tan(this.steerAngle)) / (config.chassis.wheelbase * (1 + (speed / 28) ** 2)),
        -limit,
        limit,
      );
      const error = this.body.angularVelocity.dot(this.up) - wanted;
      if (Math.abs(error) > 0.1) {
        const turningLeftTooMuch = error > 0;
        const oversteer = Math.abs(wanted + error) > Math.abs(wanted);
        const target = oversteer ? wheels[turningLeftTooMuch ? 1 : 0] : wheels[turningLeftTooMuch ? 3 : 2];
        target.brakeTorque = Math.max(
          target.brakeTorque,
          Math.min(1, (Math.abs(error) - 0.1) * 3) *
            target.maxBrakeTorque *
            0.7 *
            target.absRelease *
            target.brakeLinePressure *
            fluid *
            target.brakeFade,
        );
      }
    }
  }

  /** Casts rays down from the hub and prepares the contact frame for the sub-steps. */
  private findGround(w: Wheel): void {
    const { body, up, forward, left, tmp: t } = this,
      c = this.corners[w.index]!;
    const { radius } = w.tireConfig,
      // An even number has none in the middle, where the wheel stands.
      rays = this.config.simulation.wheelRays | 1;
    c.mount.copy(w.restPosition).add(w.damage).applyQuaternion(body.quaternion).add(this.origin);
    const sin = Math.sin(w.steerAngle),
      cos = Math.cos(w.steerAngle);
    const heading = t.a.copy(forward).multiplyScalar(cos).addScaledVector(left, sin);
    const lift = w.suspension.bumpTravel + radius * 0.6;
    const range = lift + radius + w.suspension.droopTravel + Math.abs(w.suspension.rideHeight) + 0.1;
    t.down.copy(up).negate();
    w.grounded = false;
    c.reach = Infinity;
    let edge = 0;
    /** Looks for ground at some distance ahead of the hub. Returns how far below the mount it is. */
    const probe = (offset: number): number => {
      t.ray.copy(c.mount).addScaledVector(up, lift).addScaledVector(heading, offset);
      if (!this.surroundings.raycast(t.ray, t.down, range, w.hit.reset())) return Infinity;
      const normal = w.hit.normal.dot(t.down) > 0 ? t.b.copy(w.hit.normal).negate() : t.b.copy(w.hit.normal);
      const tilt = normal.dot(up);
      // The face of a kerb: whatever is below counts as far down, so that its edge is still found.
      if (tilt < MIN_GROUND_COSINE) return range;
      const depth = w.hit.distance - lift,
        // The tread curves upwards away from the middle.
        reach = depth + radius - Math.sqrt(radius * radius - offset * offset);
      if (reach < c.reach) {
        c.reach = reach;
        c.tilt = tilt;
        c.groundSpeed = w.hit.velocity.dot(up);
        w.grounded = true;
        w.contactPoint.copy(t.ray).addScaledVector(t.down, w.hit.distance);
        w.contactNormal.copy(normal);
        w.surfaceName = w.hit.surface;
        w.groundBody = w.hit.body;
        c.water = w.hit.water;
        t.c.copy(w.hit.velocity);
        edge = offset;
      }
      return depth;
    };
    let before = 0,
      last = 0,
      step = 0;
    for (let i = 0; i < rays; i++) {
      const offset = rays === 1 ? 0 : ((2 * i) / (rays - 1) - 1) * radius * 0.9,
        depth = probe(offset);
      if (i > 0 && Math.abs(depth - before) > MIN_STEP && depth + before < Infinity) {
        // A step in between. Close in on its edge, so that the wheel rolls over it instead of jumping onto it.
        let low = depth > before ? offset : last,
          high = depth > before ? last : offset;
        let bottom = Math.max(depth, before),
          top = Math.min(depth, before);
        for (let k = 0; k < 6; k++) {
          const middle = (low + high) / 2,
            found = probe(middle);
          if (Math.abs(found - top) < Math.abs(found - bottom)) [high, top] = [middle, found];
          else [low, bottom] = [middle, found];
        }
        // On a slope the two sides meet. On a kerb they stay apart.
        if (bottom - top > MIN_STEP && Math.abs(edge - high) < 1e-9) step = bottom - top;
      }
      before = depth;
      last = offset;
    }
    // A round tire resting on an edge in front of it is pushed back as well as up.
    c.slope = step > 0 ? edge / Math.sqrt(radius * radius - edge * edge) : 0;
    c.pushed = 0;
    c.mountSpeed = body.velocityAt(c.mount, t.v).dot(up);
    c.lift = c.fx = c.fy = c.power = 0;
    if (!w.grounded) {
      w.dryOff();
      return;
    }
    w.surface = this.config.surfaces[w.surfaceName] ?? this.config.surfaces['asphalt']!;
    if (w.surface.roughness > 0) {
      const p = w.contactPoint;
      c.reach -= w.surface.roughness * noise3(p.x * 2.6, p.y * 2.6, p.z * 2.6);
    }
    c.heading.copy(heading).addScaledVector(w.contactNormal, -heading.dot(w.contactNormal)).normalize();
    c.leftward.crossVectors(w.contactNormal, c.heading);
    body.velocityAt(w.contactPoint, t.v).sub(t.c);
    c.vx = t.v.dot(c.heading);
    c.vy = t.v.dot(c.leftward);
    const { rain } = this.events.state,
      { x, z } = w.contactPoint;
    // There may be ground below a wheel that does not touch it.
    if (w.load <= 0) w.dryOff();
    else {
      w.waterDepth = c.water ?? (rain.water + rain.puddles > 0 ? waterAt(rain, x, z) : 0);
      soak(w.wet, w.waterDepth, Math.hypot(c.vx, c.vy), w.load, w.tire.wearUnderLoad, w.tireConfig, w.surface);
    }
    if (step > 0.03 && edge * c.vx > 0 && !w.groundBody) this.reportKerb(w, Math.abs(c.vx), 'front');
    // Lean of the wheel to its own right, measured from the road.
    const lean = -w.side * w.camber;
    c.lean = left.dot(w.contactNormal) * Math.cos(lean) + c.tilt * Math.sin(lean);
  }

  /** Stops a wheel that slides sideways into a kerb or a wall. Low down as it is, that can tip the car over. */
  private hitSideways(w: Wheel, dt: number): void {
    const { body, up, tmp: t } = this,
      c = this.corners[w.index]!,
      { width } = w.tireConfig;
    c.sinceKerb += dt;
    const sin = Math.sin(w.steerAngle),
      cos = Math.cos(w.steerAngle);
    const side = t.a.copy(this.left).multiplyScalar(cos).addScaledVector(this.forward, -sin);
    // Just above the bottom of the tire, in its middle.
    const from = t.ray.copy(c.mount).addScaledVector(up, w.compression - w.rollingRadius + w.deflection + KERB_HEIGHT);
    const across = body.velocityAt(from, t.v).dot(side);
    if (Math.abs(across) < 0.2) return;
    side.multiplyScalar(Math.sign(across));
    // Lying on its side, the car has its bodywork to land on.
    if (Math.abs(side.y) > 0.7) return;
    if (!this.surroundings.raycast(from, side, width / 2 + Math.abs(across) * dt, w.hit.reset())) return;
    const normal = w.hit.normal.dot(side) > 0 ? t.b.copy(w.hit.normal).negate() : t.b.copy(w.hit.normal);
    if (normal.dot(side) > -0.6) return;
    const point = t.c.copy(from).addScaledVector(side, w.hit.distance),
      closing = body.velocityAt(point, t.v).sub(w.hit.velocity).dot(normal);
    if (closing >= 0) return;
    const other = w.hit.body,
      mass = combinedMass(body, other, point, normal);
    const along = t.v.addScaledVector(normal, -closing);
    const push = Math.min(-closing * mass * 0.7, RIM_STRENGTH * dt),
      scrape = Math.min(along.length() * mass * 0.5, push * 0.5);
    const impulse = normal.multiplyScalar(push);
    if (scrape > 1e-6) impulse.addScaledVector(along.normalize(), -scrape);
    body.applyImpulseAt(impulse, point);
    other?.applyImpulseAt(impulse.negate(), point);
    // Another car is no kerb.
    if (closing < -1 && !other) this.reportKerb(w, -closing, 'side');
  }

  private reportKerb(w: Wheel, speed: number, from: 'front' | 'side'): void {
    const c = this.corners[w.index]!,
      { blowout } = w.tireConfig,
      { blowouts, rate } = this.config.tireDamage;
    const first = c.sinceKerb > 0.25;
    c.sinceKerb = 0;
    if (!first || speed < 1) return;
    this.events.emit('kerb', { wheel: w.index, speed, from });
    // Rolling over one, the load on the tire tells whether it bursts.
    if (from === 'front' || !blowouts || speed < blowout.impactSpeed) return;
    w.tire.damage += (rate * speed) / blowout.impactSpeed;
    if (w.tire.damage >= 1) this.blowTire(w.index, 'impact');
  }

  /** Added rolling resistance of a flat tire or a bare rim. */
  private brokenTireResistance({ tire, tireConfig: { blowout }, surface }: Wheel): number {
    if (tire.pressure === 1 && tire.bare === 0) return 0;
    return lerp(
      (1 - tire.pressure) * blowout.rollingResistance,
      // A narrow rim also cuts into soft ground.
      blowout.rimRollingResistance + 2 * surface.rollingResistance,
      tire.bare,
    );
  }

  private stepCorner(w: Wheel, h: number): void {
    const c = this.corners[w.index]!,
      tire = w.tireConfig,
      radius = w.rollingRadius;
    c.reach += (c.mountSpeed - c.groundSpeed) * h;
    w.rotation += w.spin * h;
    const flat = w.tire.bare > 0 ? 0 : w.tire.flatSpots.at(w.rotation);
    w.deflection = w.grounded ? Math.max(0, radius - flat - c.reach - w.compression) : 0;
    w.load = 0;
    if (w.deflection > 0) {
      const sidewall = (tire.radius - tire.rimRadius) * 0.75 * (1 - w.tire.bare);
      const rim = Math.max(0, w.deflection - sidewall) * tire.verticalStiffness * 5;
      w.load = Math.max(0, w.tireStiffness * w.deflection + rim - tire.verticalDamping * (w.hubSpeed - c.groundSpeed));
    }
    const vx = c.vx + w.twistSpeed;
    w.tire.update(w.load, vx, c.vy + this.rocking(w), w.spin * radius - vx, c.lean, flat, w.surface, h, w.wet);
    w.spin -= (w.tire.forceX * radius * h) / tire.inertia;
    if (w.surface.digIn > 0) {
      // Broadside, the tires push up a ridge. Going mostly forwards, they ride over it.
      const broadside = Math.abs(c.vy) / Math.hypot(c.vx, c.vy, 1);
      w.tire.forceY -=
        Math.sign(c.vy) *
        w.load *
        w.surface.digIn *
        smoothstep(0.75, 0.95, broadside) *
        smoothstep(6, 16, Math.abs(c.vy));
    }

    const opposite = this.wheels[w.index ^ 1]!;
    if (!w.joined) {
      this.pressHub(w, opposite, w.tire.forceY, h);
      this.moveHub(w, this.hubForce(w) / w.unsprung, h);
    } else if (w.side < 0) {
      // Both tires of the axle are done. Side forces reach the body through one point in its middle.
      const sideways = (w.tire.forceY + opposite.tire.forceY) / 2;
      this.pressHub(opposite, w, sideways, h);
      this.pressHub(w, opposite, sideways, h);
      // A beam moves up and turns as one piece. Most of its mass is near the middle, where turning hardly moves it.
      const a = this.hubForce(opposite),
        b = this.hubForce(w),
        { beamMass } = w.suspension;
      const up = (a + b) / (2 * w.unsprung),
        turn = (a - b) / (2 * w.tireConfig.mass + beamMass * BEAM_INERTIA);
      this.moveHub(opposite, up + turn, h);
      this.moveHub(w, up - turn, h);
    }
    c.pushed += w.load * c.slope;
    c.fx += w.windUp(w.tire.forceX, h);
    c.fy += w.tire.forceY;
    c.power += w.tire.slidingPower;
  }

  /** How fast a tilting axle drags its tires sideways. It turns about the point that holds it, above the road. */
  private rocking(w: Wheel): number {
    if (!w.joined) return 0;
    const rise = (side: Wheel): number => side.hubSpeed - this.corners[side.index]!.mountSpeed;
    return (
      (w.side * w.suspension.rollCenterHeight * (rise(w) - rise(this.wheels[w.index ^ 1]!))) /
      (2 * Math.abs(w.restPosition.x))
    );
  }

  private hubForce(w: Wheel): number {
    return w.load * this.corners[w.index]!.tilt - w.suspensionForce;
  }

  private moveHub(w: Wheel, acceleration: number, h: number): void {
    const c = this.corners[w.index]!;
    w.hubSpeed += (acceleration - this.config.simulation.gravity * this.up.y) * h;
    w.compression = clamp(w.compression + (w.hubSpeed - c.mountSpeed) * h, -1, 1);
  }

  /** What the suspension presses between a wheel and the body. */
  private pressHub(w: Wheel, opposite: Wheel, sideways: number, h: number): void {
    const c = this.corners[w.index]!,
      strut = w.strut(
        opposite,
        w.hubSpeed - c.mountSpeed,
        opposite.hubSpeed - this.corners[opposite.index]!.mountSpeed,
        h,
      );
    const halfTrack = Math.abs(w.restPosition.x);
    const jacking = (-sideways * w.side * w.suspension.rollCenterHeight) / halfTrack;
    // Links that slope in side view turn braking and drive into a vertical force, which holds the nose up.
    const pitching = (w.axle === 'front' ? -1 : 1) * w.tire.forceX * w.suspension.antiPitch;
    w.suspensionForce = strut + jacking + pitching;
    c.lift += w.suspensionForce;
  }

  private applyWheelForces(substeps: number, dt: number): void {
    const { body, up, tmp: t } = this,
      speed = body.velocity.length(),
      { ambientTemperature: air } = this.config.simulation;
    this.steeringTorque = 0;
    this.drivetrain.updateHeat(air, speed, dt);
    for (const w of this.wheels) {
      const c = this.corners[w.index]!;
      body.addForceAt(t.a.copy(up).multiplyScalar(c.lift / substeps), c.mount);
      if (w.grounded) {
        // The body carries only its sprung mass, so scale road forces to keep the whole car's acceleration.
        const k = this.sprungRatio / substeps,
          // Water pushes against the way the wheel goes. Very light cars would be thrown about by deep water. All of it
          // acts here: if it slowed the wheel down as well, the tire would pass it on to the car a second time.
          water =
            (this.sprungRatio * Math.min(w.wet.drag, MOST_DRAG * body.mass)) / Math.max(1, Math.hypot(c.vx, c.vy));
        t.a
          .copy(c.heading)
          .multiplyScalar(c.fx * k - water * c.vx)
          .addScaledVector(c.leftward, c.fy * k - water * c.vy);
        body.addForceAt(t.a, w.contactPoint);
        // Standing on another car or on something else that gives way, the wheel presses on it.
        if (w.groundBody)
          w.groundBody.applyImpulseAt(
            t.b.copy(t.a).addScaledVector(w.contactNormal, w.load).multiplyScalar(-dt),
            w.contactPoint,
          );
        if (c.pushed !== 0) {
          body.addForceAt(t.a.copy(c.heading).multiplyScalar(-c.pushed / substeps), w.contactPoint);
          w.groundBody?.applyImpulseAt(t.a.multiplyScalar(-dt), w.contactPoint);
        }
      }
      w.roadTemperature = this.roadUnder(w);
      w.tire.updateCondition(c.power / substeps, w.load, speed, air, w.roadTemperature, dt, w.wet.amount);
      w.updateBrakeHeat(this.config, speed, dt);
      // A flat spot jolts its wheel, which tugs at the steering from its side.
      if (w.axle === 'front' && w.grounded)
        this.steeringTorque +=
          w.tire.aligningTorque +
          w.side * w.tire.flatSpots.beat(w.rotation) * w.tireStiffness * SCRUB_RADIUS -
          w.tire.forceY * this.config.steering.casterTrail;
    }
  }

  /** Air pressure, tread, flat spots, and everything that bursts a tire. */
  private wearTire(w: Wheel, dt: number): void {
    const { tire, tireConfig: c } = w,
      { flatSpots: spots, blowout } = c,
      { flatSpots, wear, blowouts, rate } = this.config.tireDamage,
      corner = this.corners[w.index]!,
      { state } = this.events;
    if (tire.deepestWear >= c.wear.baldAt && !state.baldTires.includes(w.index))
      this.events.emit('bald', { wheel: w.index });
    if (this.hasBurst(w.index)) {
      tire.pressure *= Math.exp(-dt / 0.12);
      const { staysOnFor } = blowout;
      if (state.tires[w.index] === 'gone') tire.bare = Math.min(1, tire.bare + dt / 0.15);
      else if (staysOnFor > 0 && w.grounded) {
        const speed = Math.max(Math.abs(corner.vx), Math.abs(w.spin) * c.radius);
        tire.shredded = Math.min(1, tire.shredded + (rate * speed * dt) / staysOnFor);
        if (tire.shredded >= 1 && speed > 1) this.events.emit('tireLost', { wheel: w.index });
      }
      return;
    }
    // A new tire takes a moment to fill and to lift the car, or the car would jump.
    tire.bare = Math.max(0, tire.bare - dt / 0.6);
    tire.pressure = Math.min(1, tire.pressure + dt / 0.6);
    // Leaning presses one edge down, and so does cornering, which rolls the tire over its outer one.
    tire.pressed = w.grounded
      ? clamp(-w.side * (corner.lean * 6 + (0.35 * tire.forceY) / Math.max(w.load, 1)), -0.9, 0.9)
      : 0;
    const sliding = Math.hypot(corner.vx, corner.vy);
    const locked = flatSpots && w.grounded && sliding > 1 && Math.abs(w.spin) * c.radius < sliding * 0.04;
    // A locked wheel loses its tread in one place, which is the flat spot.
    if (wear && !locked && corner.power > 0)
      tire.scrub((rate * corner.power * dt) / this.config.simulation.tireSubsteps, tire.pressed);
    if (locked) {
      tire.flatSpots.grind(w.rotation, (rate * spots.rate * tire.slidingPower * dt) / 1e6, blowout.flatSpotDepth);
      const { depth } = tire.flatSpots;
      if (depth >= spots.minDepth && this.events.state.tires[w.index] === 'intact')
        this.events.emit('flatSpot', { wheel: w.index, depth });
    }
    const hit = w.load / blowout.impactLoad,
      before = corner.hit;
    // One hit lasts several steps. Only its peak counts.
    corner.hit = hit < 0.5 ? 0 : Math.max(before, hit);
    if (!blowouts) return;
    const over = tire.temperature - blowout.temperature;
    if (over >= 0) {
      tire.damage += rate * (0.5 + over / 40) * dt;
      if (tire.damage >= 1) this.blowTire(w.index, 'heat');
    }
    if (hit >= 1 && hit > before && this.body.velocity.length() >= blowout.impactSpeed) {
      tire.damage += rate * (hit - (before < 1 ? 0 : before));
      if (tire.damage >= 1) this.blowTire(w.index, 'impact');
    }
    if (rate > 0 && (tire.deepestWear >= 1 || tire.flatSpots.depth >= blowout.flatSpotDepth))
      this.blowTire(w.index, 'wear');
  }

  /** Notices when the car takes off, rolls over, or comes back onto its wheels. */
  private watchAttitude(): void {
    const { body, events, air, up } = this,
      { attitude } = events.state;
    // Some room between the limits, so that a car balancing on an edge does not flicker.
    const way =
      up.y > (attitude === 'upright' ? 0.3 : 0.6)
        ? 'wheels'
        : up.y < (attitude === 'onRoof' ? -0.3 : -0.6)
          ? 'roof'
          : 'side';
    const speed = body.velocity.length(),
      to = attitudeMachine.next(attitude, way);
    if (!this.tumbling) {
      const flying = this.wheels.every((w) => w.axle === 'rear' || !w.grounded);
      // Once the air carries half of it at that angle, nothing brings the nose down again.
      if (flying && air.angle > 0.2 && air.lift > 0.5 * body.mass * this.config.simulation.gravity) {
        this.tumbling = true;
        events.emit('blowover', { speed });
      } else if (to !== 'upright') {
        this.tumbling = true;
        const spin = this.tmp.a.copy(body.angularVelocity).applyQuaternion(this.tmp.q.copy(body.quaternion).invert());
        const towards =
          Math.abs(spin.x) > Math.abs(spin.z) ? (spin.x > 0 ? 'front' : 'rear') : spin.z < 0 ? 'left' : 'right';
        events.emit('rollover', { towards, speed });
      }
    } else if (up.y > 0.9 && this.wheels.every((w) => w.grounded && w.load > 0)) this.tumbling = false;
    if (to !== attitude) events.emit('attitude', { from: attitude, to });
  }

  /** Notices when an axle starts to float. */
  private watchWater(): void {
    for (const axle of ['front', 'rear'] as const) {
      const first = axle === 'front' ? 0 : 2,
        a = this.wheels[first],
        b = this.wheels[first + 1]!,
        both = a.grounded && b.grounded ? Math.min(a.wet.floating, b.wet.floating) : 0;
      if (this.floating[axle]) this.floating[axle] = Math.max(a.wet.floating, b.wet.floating) > 0.1;
      else if (both > 0.5) {
        this.floating[axle] = true;
        this.events.emit('aquaplaning', { axle, speed: this.body.velocity.length() });
      }
    }
  }

  /** Lights the right lamps, and catches what changed without an event, such as the gear after a reset. */
  private updateState(brake: number, dt: number): void {
    const { drivetrain, body, events } = this;
    events.store.setState({ gear: drivetrain.gear, engine: drivetrain.ignition ? 'running' : 'stalled' });
    this.lights.update(
      this.config,
      {
        brake,
        steer: this.input.steer,
        yawRate: body.angularVelocity.dot(this.up),
        wet: this.wheels.some((w) => w.grounded && (w.surfaceName === 'wet' || w.waterDepth > 0.15)),
      },
      dt,
    );
  }

  private applyBodyForces(dt: number): void {
    const { body } = this;
    body.force.y -= body.mass * this.config.simulation.gravity;
    this.air.apply(body, this.origin, this.wheels, this.config, this.events.state, this.sprungRatio, dt);
  }

  private bendSuspension(): void {
    const { softBody, config } = this;
    if (!softBody) return;
    for (const w of this.wheels)
      softBody
        .displacementAt(w.restPosition, w.damage)
        .multiplyScalar(config.softBody.wheelDamage)
        .clampLength(0, 0.14);
  }
}

/**
 * Saves from 0.2.0 know nothing about the health of the gearbox, those from 0.3.0 nothing about leaf springs and
 * center clutches, and those from 0.4.0 nothing about rain.
 */
function upgrade(save: CarSave): CarSave {
  // Not a save at all. Whoever reads it says so better.
  if (typeof save !== 'object' || save === null) return save;
  const fill = (part: Saved | undefined, missing: SavedFields): Saved | undefined =>
    typeof part === 'object' && part !== null && !Array.isArray(part) ? { ...missing, ...(part as SavedFields) } : part;
  const withTire = (wheel: Saved): Saved | undefined => {
    const filled = fill(wheel, {}) as SavedFields | undefined,
      tire = filled?.['tire'];
    return tire === undefined ? wheel : { ...filled, tire: fill(tire, { pressed: 0 })! };
  };
  return {
    ...save,
    car: fill(save['car'], { gearboxHit: { speed: 0, age: 0 }, floating: { front: false, rear: false } }),
    drivetrain: fill(save['drivetrain'], { gearboxHealth: 1, axleSpeed: 0, centerTorque: 0, moved: 0 }),
    state: fill(save['state'], { gearboxCondition: 'healthy', rain: { water: 0, puddles: 0 } }),
    wheels: Array.isArray(save['wheels'])
      ? save['wheels'].map((wheel: Saved) =>
          fill(withTire(wheel), { stuck: 0, twist: 0, twistSpeed: 0, waterDepth: 0, wet: { ...noWater() } }),
        )
      : save['wheels'],
  } as CarSave;
}
