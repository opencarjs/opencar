import { Quaternion, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import { breakagePoint, type CarPart, type PartInstance } from '../parts/part.js';
import { type CarCommand, type CarState, type Fluid, fluidNames } from '../state/carState.js';
import type {
  AnyCarEventListener,
  BlowoutCause,
  CarEventListener,
  CarEventName,
  CollisionEvent,
  LeakCause,
  WheelIndex,
} from '../state/events.js';
import { EventSpine } from '../state/EventSpine.js';
import { callEach, type ReadonlyStore } from '../state/store.js';
import type { VehicleWorld } from '../world/VehicleWorld.js';
import { Drivetrain } from './Drivetrain.js';
import { Fluids } from './Fluids.js';
import { Lights } from './Lights.js';
import { clamp, clamp01, DEG, lerp, noise3, sampleCurve } from './math.js';
import { RigidBody } from './RigidBody.js';
import { SoftBody } from './SoftBody.js';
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

export interface Pose {
  /** Ground-level point midway between the axles. */
  readonly position?: Vector3;
  /** Keeps the current heading if left out. */
  readonly quaternion?: Quaternion;
  /** Rolling speed in m/s, with wheels, gear and revs to match. Defaults to 0. */
  readonly speed?: number;
}

export interface CarTemperatures {
  readonly air: number;
  /** Ground under each wheel. */
  readonly road: readonly number[];
  readonly tires: readonly number[];
  /** Discs. */
  readonly brakes: readonly number[];
  /** Brake fluid at each wheel. */
  readonly brakeLines: readonly number[];
  /** Metal and oil. */
  readonly engine: number;
  readonly coolant: number;
  /** Gearbox fluid. */
  readonly transmission: number;
}

/** How full each system is, from 1 down to 0. */
export type CarFluids = Readonly<Record<Fluid, number>>;

export interface Headlamp {
  level: number;
  height?: number;
}

/** Distance in metres from the steering axis to the middle of the contact patch. */
const SCRUB_RADIUS = 0.03;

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
  readonly wheels: readonly Wheel[];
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
  /** Sum of front self-aligning torque in N*m, for force feedback. Pulses with flat spots. */
  steeringTorque = 0;
  /** Brake pedal as the brakes see it, 0..1, after the pedals were swapped for reversing. */
  brakePedal = 0;
  /** Left and right headlamp: how much of its light gets out, 0..1, and its height if it is not in the nose. */
  readonly headlamps: readonly [Headlamp, Headlamp] = [{ level: 1 }, { level: 1 }];
  /** What was added to the car, with this car's own instance of each. */
  readonly parts: readonly { readonly definition: CarPart; readonly instance: PartInstance }[];
  /** True while the pedals are swapped because the car is reversing. */
  reversing = false;

  private readonly events = new EventSpine();
  private readonly lights = new Lights(this.events);
  private readonly fluidSystems = new Fluids(this.events);
  /** Fastest hit near the engine so far in this crash, and how long ago the last one was. */
  private readonly engineHit = { speed: 0, age: 0 };
  /** Switches, lamps, gear, engine and tire conditions. Read it or subscribe to parts of it. */
  readonly state: ReadonlyStore<CarState> = this.events.store;
  private readonly centerOfMass = new Vector3();
  private readonly previousPosition = new Vector3();
  private readonly previousQuaternion = new Quaternion();
  private sprungRatio = 1;
  private accumulator = 0;
  private dragThrottle = 0;
  private readonly up = new Vector3();
  private readonly forward = new Vector3();
  private readonly left = new Vector3();
  private readonly origin = new Vector3();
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
    public world: VehicleWorld,
    parts: readonly CarPart[] = [],
  ) {
    this.wheels = ([0, 1, 2, 3] as const).map((i) => new Wheel(i, config));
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
          const { body } = this;
          body.addForceAt(
            push.copy(force).applyQuaternion(body.quaternion),
            offset.copy(point).applyQuaternion(body.quaternion).add(this.origin),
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

  /** Breaks a forward gear, or reverse with -1. */
  breakGear(gear: number): void {
    this.drivetrain.breakGear(gear, 'command');
  }

  /** What a hit does to the engine and to everything that holds a fluid. */
  private breakMechanics({ point, speed }: CollisionEvent): void {
    const { leaks, engine, rate, leakSpeed } = this.config.mechanicalDamage,
      { length, wheelbase } = this.config.chassis;
    if (rate === 0 || speed < leakSpeed) return;
    const at = this.toCar(point, this.tmp.a),
      near = (x: number, y: number, z: number, radius: number): boolean =>
        at.distanceTo(this.tmp.c.set(x, y, z)) <= radius;
    const atEngine = near(0, 0.2, wheelbase / 2, 1),
      hit: Fluid[] = [],
      errors: unknown[] = [];
    if (leaks) {
      if (near(0, 0.5, length * 0.45, 0.9)) hit.push('coolant');
      if (speed >= leakSpeed * 1.3 && this.wheels.some(({ restPosition: p }) => near(p.x, p.y, p.z, 0.7)))
        hit.push('brakeFluid');
      if (speed >= leakSpeed * 1.5 && atEngine) hit.push('engineOil');
      if (speed >= leakSpeed * 1.5 && near(0, 0.2, 0, 1)) hit.push('transmissionFluid');
    }
    callEach(new Set(hit), (fluid) => this.leak(fluid, 'impact'), errors);
    if (engine && atEngine) {
      // One crash lasts several steps. Only its peak counts.
      const harm = (rate * (speed - Math.max(this.engineHit.speed, leakSpeed * 1.5))) / 40;
      this.engineHit.age = 0;
      this.engineHit.speed = Math.max(this.engineHit.speed, speed);
      callEach(new Set([harm]), (amount) => this.drivetrain.damageEngine(amount, 'impact'), errors);
    }
    if (errors.length > 0) throw errors[0];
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
  /** Works a light switch or a part, such as `'indicators.left'` or `'wing.break'`. Returns whether that changed anything. */
  send(command: CarCommand | `${string}.${string}`): boolean {
    return this.events.send(command);
  }
  /** Bursts a tire. Does nothing if it has burst already. */
  blowTire(wheel: WheelIndex, cause: BlowoutCause = 'command'): void {
    if (this.events.state.tires[wheel] !== 'blown') this.events.emit('blowout', { wheel, cause });
  }

  /** Applies a new configuration without disturbing the car's motion. */
  configure(config: CarConfig): void {
    // Keep the chassis where it is even if its centre of mass moves.
    const origin = this.carOrigin(new Vector3());
    if (config.visuals.headlights !== this.config.visuals.headlights)
      this.send(config.visuals.headlights ? 'headlights.low' : 'headlights.off');
    this.config = config;
    const { chassis: c, tires } = config;
    const unsprung = 2 * (tires.front.mass + tires.rear.mass);
    this.sprungRatio = (c.mass - unsprung) / c.mass;
    this.body.mass = c.mass - unsprung;
    this.centerOfMass.set(0, c.centerOfMassHeight, c.wheelbase * (c.frontWeight - 0.5));
    const tall = c.height - c.groundClearance,
      k = this.body.mass / 12;
    this.body.inertia.set(
      k * (tall ** 2 + c.length ** 2) * c.inertiaScale[0],
      k * (c.width ** 2 + c.length ** 2) * c.inertiaScale[1],
      k * (c.width ** 2 + tall ** 2) * c.inertiaScale[2],
    );
    this.body.position.copy(this.centerOfMass).applyQuaternion(this.body.quaternion).add(origin);
    for (const w of this.wheels) w.configure(config);
    this.drivetrain.configure(config);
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
    const { body } = this;
    if (pose.quaternion) body.quaternion.copy(pose.quaternion).normalize();
    const ground = pose.position ? pose.position.clone() : this.carOrigin(new Vector3());
    const lift = (this.config.suspension.front.rideHeight + this.config.suspension.rear.rideHeight) / 2;
    if (pose.position) ground.addScaledVector(new Vector3(0, 1, 0).applyQuaternion(body.quaternion), lift);
    body.position.copy(this.centerOfMass).applyQuaternion(body.quaternion).add(ground);
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
    for (const w of this.wheels) w.reset(this.config);
    this.drivetrain.reset();
    if (pose.speed) {
      body.velocity.set(0, 0, pose.speed).applyQuaternion(body.quaternion);
      for (const w of this.wheels) w.spin = pose.speed / w.tireConfig.radius;
      this.drivetrain.matchSpeed(this.wheels);
    }
    this.forwardSpeed = pose.speed ?? 0;
    this.steerAngle = this.accumulator = 0;
    this.tractionLimit = 1;
    this.dragThrottle = 0;
    this.reversing = false;
    this.repair();
    this.updateState(0, 0);
    this.previousPosition.copy(ground);
    this.previousQuaternion.copy(body.quaternion);
    this.position.copy(ground);
    this.quaternion.copy(body.quaternion);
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

  /** Everything that has a temperature, in degC. Lists go front left, front right, rear left, rear right. */
  get temperatures(): CarTemperatures {
    const each = (read: (w: Wheel) => number): readonly number[] => this.wheels.map(read);
    const { engine, coolant, transmission } = this.drivetrain.heat;
    return {
      air: this.config.simulation.ambientTemperature,
      road: each((w) => w.surface.temperature ?? this.config.simulation.roadTemperature),
      tires: each((w) => w.tire.temperature),
      brakes: each((w) => w.brakeTemperature),
      brakeLines: each((w) => w.brakeLineTemperature),
      engine,
      coolant,
      transmission,
    };
  }

  /** Straightens the body, fits new tires, mends engine and gearbox, and fills everything up. */
  repair(): void {
    const { seized } = this.drivetrain;
    for (const fluid of fluidNames) this.fluidSystems.fill(fluid);
    this.drivetrain.repair();
    this.engineHit.speed = 0;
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
        if (seized) this.drivetrain.startEngine();
      } finally {
        this.sendToParts(this.parts, 'repair');
      }
    }
  }

  /** Advances by a variable frame time using fixed steps, then interpolates the render pose. */
  advance(dt: number): void {
    const step = 1 / this.config.simulation.rate;
    this.accumulator += clamp(dt, 0, this.config.simulation.maxFrameTime);
    while (this.accumulator >= step) {
      this.accumulator -= step;
      this.carOrigin(this.previousPosition);
      this.previousQuaternion.copy(this.body.quaternion);
      this.step(step);
    }
    const alpha = this.accumulator / step;
    this.carOrigin(this.position).lerpVectors(this.previousPosition, this.position.clone(), alpha);
    this.quaternion.slerpQuaternions(this.previousQuaternion, this.body.quaternion, alpha);
  }

  /** One fixed physics step. Prefer {@link advance}. */
  step(dt: number): void {
    const { body, config, wheels, drivetrain } = this;
    this.up.set(0, 1, 0).applyQuaternion(body.quaternion);
    this.forward.set(0, 0, 1).applyQuaternion(body.quaternion);
    this.left.set(1, 0, 0).applyQuaternion(body.quaternion);
    this.carOrigin(this.origin);
    this.forwardSpeed = body.velocity.dot(this.forward);

    const { gas, brake } = this.pedals();
    this.brakePedal = brake;
    for (const { instance } of this.parts) instance.step?.(dt);
    this.steer(dt);
    this.controlTraction(dt);
    if (config.transmission.mode === 'automatic')
      drivetrain.updateAutomatic(gas, brake > 0.05, Math.max(0, this.forwardSpeed), dt);
    drivetrain.update(Math.max(gas, this.cancelEngineBraking(dt)), clamp01(this.input.clutch), this.tractionLimit, dt);
    this.brake(brake, dt);
    for (const w of wheels) this.findGround(w);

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
              (1 - w.tire.pressure) * w.tireConfig.blowout.rollingResistance) *
            w.load *
            w.tireConfig.radius
          : 0;
        w.applyFriction(resistance, h);
      }
    }
    this.applyWheelForces(substeps, dt);
    this.applyBodyForces();
    for (const w of wheels) this.wearTire(w, dt);
    this.fluidSystems.step(config, dt);
    drivetrain.updateDamage(dt);
    if ((this.engineHit.age += dt) > 0.5) this.engineHit.speed = 0;
    this.updateState(brake, dt);

    this.softBody?.step(body, this.centerOfMass, this.world, dt);
    body.integrateVelocity(dt);
    this.softBody?.resolveHardContacts(body);
    body.integratePosition(dt);
    const event = this.softBody?.describeImpact();
    if (event) {
      this.bendSuspension();
      // Even if a listener throws.
      try {
        this.events.emit('collision', event);
      } finally {
        try {
          this.breakMechanics(event);
        } finally {
          this.breakParts(event);
        }
      }
    }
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
    const { steering: s, chassis: c } = this.config;
    const limit = s.maxAngle * DEG * clamp01(sampleCurve(s.speedLimit, Math.abs(this.forwardSpeed)));
    const target = -clamp(this.input.steer, -1, 1) * limit,
      rate = s.rate * DEG * dt;
    this.steerAngle += clamp(target - this.steerAngle, -rate, rate);
    const tan = Math.tan(this.steerAngle);
    for (const w of this.wheels) {
      const ackermann =
        w.axle === 'front'
          ? Math.atan((c.wheelbase * tan) / Math.max(0.1, c.wheelbase - (w.side * c.trackFront * tan) / 2))
          : 0;
      const base = w.axle === 'front' ? lerp(this.steerAngle, ackermann, s.ackermann) : 0;
      // A mount knocked backwards drags the wheel out of line.
      w.steerAngle =
        base -
        w.side * w.suspension.toe * DEG +
        w.side * clamp(w.damage.z * 0.9 - w.damage.x * w.side * 0.5, -0.25, 0.25);
      w.camber =
        (w.suspension.camber + w.suspension.camberGain * (w.compression + w.suspension.rideHeight)) * DEG +
        clamp(w.damage.x * w.side * 0.8, -0.2, 0.2);
    }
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
      slip = Math.max(
        slip,
        (Math.abs(w.spin) * w.tireConfig.radius - Math.abs(this.forwardSpeed)) / (road * w.tireConfig.peakSlipRatio),
      );
    }
    // Integrate towards peak slip, cutting faster than it gives back.
    const error = this.config.assists.tractionControl ? 0.9 - slip : 1;
    this.tractionLimit = clamp(this.tractionLimit + dt * clamp(error * (error < 0 ? 2 : 4), -3, 4), 0.4, 1);
  }

  private brake(pedal: number, dt: number): void {
    const { config, wheels } = this,
      speed = Math.abs(this.forwardSpeed),
      fluid = this.fluidSystems.supply('brakeFluid');
    for (const w of wheels) {
      w.updateAbs(config.assists.abs, speed, dt);
      const hand = w.axle === 'rear' ? clamp01(this.input.handbrake) * config.brakes.handbrakeTorque : 0;
      w.brakeTorque = (pedal * w.brake.maxTorque * w.absRelease * w.brakeLinePressure * fluid + hand) * w.brakeFade;
    }
    if (config.assists.stabilityControl && this.forwardSpeed > 5) {
      // Compare the turn rate with what the steering asks for, and brake one wheel to correct it.
      const limit = (config.tires.front.lateralGrip * 9.81) / speed;
      const wanted = clamp(
        (speed * Math.tan(this.steerAngle)) / (config.chassis.wheelbase * (1 + (speed / 28) ** 2)),
        -limit,
        limit,
      );
      const error = this.body.angularVelocity.dot(this.up) - wanted;
      if (Math.abs(error) > 0.1) {
        const turningLeftTooMuch = error > 0;
        const oversteer = Math.abs(wanted + error) > Math.abs(wanted);
        const target = oversteer ? wheels[turningLeftTooMuch ? 1 : 0]! : wheels[turningLeftTooMuch ? 3 : 2]!;
        target.brakeTorque = Math.max(
          target.brakeTorque,
          Math.min(1, (Math.abs(error) - 0.1) * 3) *
            target.brake.maxTorque *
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
      rays = this.config.simulation.wheelRays;
    c.mount.copy(w.restPosition).add(w.damage).applyQuaternion(body.quaternion).add(this.origin);
    const sin = Math.sin(w.steerAngle),
      cos = Math.cos(w.steerAngle);
    const heading = t.a.copy(forward).multiplyScalar(cos).addScaledVector(left, sin);
    const lift = w.suspension.bumpTravel + radius * 0.6;
    const range = lift + radius + w.suspension.droopTravel + Math.abs(w.suspension.rideHeight) + 0.1;
    t.down.copy(up).negate();
    w.grounded = false;
    c.reach = Infinity;
    for (let i = 0; i < rays; i++) {
      const offset = rays === 1 ? 0 : ((2 * i) / (rays - 1) - 1) * radius * 0.75;
      // The tread curves upwards away from the middle.
      const rise = radius - Math.sqrt(radius * radius - offset * offset);
      t.ray.copy(c.mount).addScaledVector(up, lift).addScaledVector(heading, offset);
      if (!this.world.raycast(t.ray, t.down, range, w.hit.reset())) continue;
      const normal = w.hit.normal.dot(t.down) > 0 ? t.b.copy(w.hit.normal).negate() : t.b.copy(w.hit.normal);
      const tilt = normal.dot(up);
      if (tilt < MIN_GROUND_COSINE) continue;
      const reach = w.hit.distance - lift + rise;
      if (reach >= c.reach) continue;
      c.reach = reach;
      c.tilt = tilt;
      c.groundSpeed = w.hit.velocity.dot(up);
      w.grounded = true;
      w.contactPoint.copy(t.ray).addScaledVector(t.down, w.hit.distance);
      w.contactNormal.copy(normal);
      w.surfaceName = w.hit.surface;
      t.c.copy(w.hit.velocity);
    }
    c.mountSpeed = body.velocityAt(c.mount, t.v).dot(up);
    c.lift = c.fx = c.fy = c.power = 0;
    if (!w.grounded) return;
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
    // Lean of the wheel to its own right, measured from the road.
    const lean = -w.side * w.camber;
    c.lean = left.dot(w.contactNormal) * Math.cos(lean) + c.tilt * Math.sin(lean);
  }

  private stepCorner(w: Wheel, h: number): void {
    const c = this.corners[w.index]!,
      tire = w.tireConfig;
    c.reach += (c.mountSpeed - c.groundSpeed) * h;
    w.rotation += w.spin * h;
    const flat = w.tire.flatSpots.at(w.rotation);
    w.deflection = w.grounded ? Math.max(0, tire.radius - flat - c.reach - w.compression) : 0;
    w.load = 0;
    if (w.deflection > 0) {
      const sidewall = (tire.radius - tire.rimRadius) * 0.75;
      const rim = Math.max(0, w.deflection - sidewall) * tire.verticalStiffness * 5;
      w.load = Math.max(0, w.tireStiffness * w.deflection + rim - tire.verticalDamping * (w.hubSpeed - c.groundSpeed));
    }
    w.tire.update(w.load, c.vx, c.vy, w.spin * tire.radius - c.vx, c.lean, flat, w.surface, h);
    w.spin -= (w.tire.forceX * tire.radius * h) / tire.inertia;

    const strut = w.strut(this.wheels[w.index ^ 1]!, w.hubSpeed - c.mountSpeed);
    const halfTrack = Math.abs(w.restPosition.x);
    const jacking = (-w.tire.forceY * w.side * w.suspension.rollCenterHeight) / halfTrack;
    w.suspensionForce = strut + jacking;
    w.hubSpeed += ((w.load * c.tilt - w.suspensionForce) / tire.mass - this.config.simulation.gravity * this.up.y) * h;
    w.compression = clamp(w.compression + (w.hubSpeed - c.mountSpeed) * h, -1, 1);
    c.lift += w.suspensionForce;
    c.fx += w.tire.forceX;
    c.fy += w.tire.forceY;
    c.power += w.tire.slidingPower;
  }

  private applyWheelForces(substeps: number, dt: number): void {
    const { body, up, tmp: t } = this,
      speed = body.velocity.length(),
      { ambientTemperature: air, roadTemperature } = this.config.simulation,
      { rate } = this.config.tireDamage;
    this.steeringTorque = 0;
    this.drivetrain.updateHeat(air, speed, dt);
    for (const w of this.wheels) {
      const c = this.corners[w.index]!;
      body.addForceAt(t.a.copy(up).multiplyScalar(c.lift / substeps), c.mount);
      if (w.grounded) {
        // The body carries only its sprung mass, so scale road forces to keep the whole car's acceleration.
        const k = this.sprungRatio / substeps;
        t.a
          .copy(c.heading)
          .multiplyScalar(c.fx * k)
          .addScaledVector(c.leftward, c.fy * k);
        body.addForceAt(t.a, w.contactPoint);
      }
      w.roadTemperature = w.surface.temperature ?? roadTemperature;
      w.tire.updateCondition(c.power / substeps, w.load, speed, air, w.roadTemperature, rate, dt);
      w.updateBrakeHeat(this.config, speed, dt);
      // A flat spot jolts its wheel, which tugs at the steering from its side.
      if (w.axle === 'front' && w.grounded)
        this.steeringTorque +=
          w.tire.aligningTorque + w.side * w.tire.flatSpots.beat(w.rotation) * w.tireStiffness * SCRUB_RADIUS;
    }
  }

  /** Air pressure, flat spots, and everything that bursts a tire. */
  private wearTire(w: Wheel, dt: number): void {
    const { tire, tireConfig: c } = w,
      { flatSpots: spots, blowout } = c,
      { flatSpots, blowouts, rate } = this.config.tireDamage,
      corner = this.corners[w.index]!;
    if (this.events.state.tires[w.index] === 'blown') {
      tire.pressure *= Math.exp(-dt / 0.12);
      return;
    }
    tire.pressure = Math.min(1, tire.pressure + dt / 0.6);
    const sliding = Math.hypot(corner.vx, corner.vy);
    if (flatSpots && w.grounded && sliding > 1 && Math.abs(w.spin) * c.radius < sliding * 0.04) {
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
    if (rate > 0 && (tire.wear >= 1 || tire.flatSpots.depth >= blowout.flatSpotDepth)) this.blowTire(w.index, 'wear');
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
        wet: this.wheels.some((w) => w.grounded && w.surfaceName === 'wet'),
      },
      dt,
    );
  }

  private applyBodyForces(): void {
    const { body, up, tmp: t } = this,
      { aero, chassis, simulation } = this.config;
    body.force.y -= body.mass * simulation.gravity;
    const pressure = 0.5 * aero.airDensity * body.velocity.length();
    body.force.addScaledVector(body.velocity, -pressure * aero.dragArea);
    const dynamic = 0.5 * aero.airDensity * this.forwardSpeed ** 2;
    for (const [area, end] of [
      [aero.downforceAreaFront, 0.5],
      [aero.downforceAreaRear, -0.5],
    ] as const) {
      t.b
        .set(0, this.centerOfMass.y, chassis.wheelbase * end)
        .applyQuaternion(body.quaternion)
        .add(this.origin);
      body.addForceAt(t.a.copy(up).multiplyScalar(-dynamic * area), t.b);
    }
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
