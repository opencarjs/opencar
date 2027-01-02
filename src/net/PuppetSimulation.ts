import { Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarPart } from '../parts/part.js';
import { CarSimulation } from '../physics/CarSimulation.js';
import { gather } from '../physics/Coat.js';
import { clamp, clamp01, RPM } from '../physics/math.js';
import { soak, waterAt } from '../physics/Rain.js';
import type { Wheel } from '../physics/Wheel.js';
import {
  attitudeMachine,
  type BodyPart,
  bodyPartMachine,
  bodyPartNames,
  type CarState,
  clutchMachine,
  engineMachine,
  fluidNames,
  gearboxMachine,
  lampNames,
  lightMachines,
  tireMachine,
} from '../state/carState.js';
import type { Impact } from '../state/events.js';
import { callEach } from '../state/store.js';
import type { VehicleWorld } from '../world/VehicleWorld.js';
import {
  type CarFrame,
  FLAT_STEP,
  lightSwitches,
  MOST_PARTS,
  NUMBER,
  partState,
  STEP,
  surfaceNames,
} from './CarFrame.js';

/** A part that only follows what it is told, so that it does not act on its own or push the car. */
const follower = (part: CarPart): CarPart => ({
  ...part,
  create: (context) =>
    part.create?.({
      simulation: context.simulation,
      get state() {
        return context.state;
      },
      send: () => false,
      applyForce: () => undefined,
    }),
});
const isSet = (flags: number, i: number): boolean => Math.floor(flags / 2 ** i) % 2 === 1;
const named = <K extends string, V>(names: readonly K[], value: (i: number) => V): Record<K, V> =>
  Object.fromEntries(names.map((name, i) => [name, value(i)])) as Record<K, V>;

/**
 * A car that is driven elsewhere. Looks the same from outside, to a view, to sound and to other cars, but nothing in
 * it moves by itself: {@link show} puts it where a frame says. In a `CarGroup`, others can hit it but not push it away.
 */
export class PuppetSimulation extends CarSimulation {
  /** The steps of the frame that is shown, to notice new ones. */
  private shown: Uint16Array | null = null;
  /** How far the last step of a group went past the picture, in s. */
  private ahead = 0;
  private stepTime = 0;
  private readonly forwards = new Vector3();
  private readonly point = new Vector3();

  constructor(config: CarConfig, world: VehicleWorld, parts: readonly CarPart[] = []) {
    super(config, world, parts.map(follower));
  }

  override advance(): void {}
  override step(): void {}
  override push(): void {}
  override stop(): void {}
  override remember(): void {}
  override takeHit(): void {}

  /** Within a picture it goes on as fast as it is, so that cars close to it do not bump into where it was. */
  override move(dt: number): Impact | null {
    this.stepTime = dt;
    this.body.integratePosition(dt);
    return null;
  }

  override interpolate(alpha: number): void {
    this.ahead = (1 - alpha) * this.stepTime;
  }

  /**
   * Puts everything where the frame has it.
   * @param dt since the last one, in s. Negative in a ghost that runs backwards
   * @param jumped whether it did not drive here. What changed on the way is then no event
   */
  show(frame: CarFrame, dt: number, jumped: boolean): void {
    const { body } = this,
      { numbers } = frame;
    this.position.copy(frame.position);
    this.quaternion.copy(frame.quaternion);
    body.quaternion.copy(frame.quaternion);
    body.angularVelocity.copy(frame.angularVelocity);
    // From the ground below the car to its centre of mass.
    body.position.copy(frame.position);
    this.locate();
    body.position.multiplyScalar(2).sub(this.origin);
    this.locate();
    body.velocity.copy(frame.velocity);
    const { point } = this;
    body.velocity.copy(body.velocityAt(point.copy(body.position).multiplyScalar(2).sub(frame.position), point));
    // Pictures show cars between their last two steps. In the next one, they have to meet this one further on.
    body.position.addScaledVector(body.velocity, this.ahead);
    this.forwardSpeed = body.velocity.dot(this.forwards.set(0, 0, 1).applyQuaternion(body.quaternion));
    this.air.speed = body.velocity.length();
    this.air.ahead = this.forwardSpeed;

    this.steerAngle = numbers[NUMBER.steer]!;
    this.brakePedal = clamp01(numbers[NUMBER.brake]!);
    const steps = frame.steps === this.shown ? null : frame.steps,
      before = this.state.getState();
    this.shown = frame.steps;
    if (steps) this.takeSteps(steps);
    for (const w of this.wheels) this.showWheel(w, frame, dt, jumped);
    this.align();
    this.showDrivetrain(frame);
    for (const { instance } of this.parts) instance.step?.(jumped ? 1 : clamp(Math.abs(dt), 0, 0.1));
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
    if (steps && !jumped) this.tell(before);
  }

  private showWheel(w: Wheel, { numbers }: CarFrame, dt: number, jumped: boolean): void {
    const at = (what: number): number => numbers[what + w.index]!,
      { tire, tireConfig: t } = w;
    w.spin = at(NUMBER.spin);
    w.rotation += w.spin * dt;
    w.compression = at(NUMBER.compression);
    w.damage.fromArray(numbers, NUMBER.bend + 3 * w.index);
    w.brakeTemperature = Math.max(this.config.simulation.ambientTemperature, at(NUMBER.heat));

    // Air leaves and comes back over a moment, as it does in a car that is simulated.
    const condition = this.state.getState().tires[w.index],
      burst = condition === 'blown' || condition === 'gone',
      time = jumped ? 1 : Math.abs(dt);
    tire.pressure = burst ? tire.pressure * Math.exp(-time / 0.12) : Math.min(1, tire.pressure + time / 0.6);
    tire.bare = clamp01(tire.bare + (condition === 'gone' ? time / 0.15 : -time / 0.6));

    w.load = Math.max(0, at(NUMBER.load)) * w.usualLoad;
    w.grounded = w.load > 0;
    // The tire gives way under its load until the rim stands on it.
    const sidewall = (t.radius - t.rimRadius) * 0.75 * (1 - tire.bare),
      soft = w.load / w.tireStiffness,
      hard = t.verticalStiffness * 5;
    w.deflection = soft <= sidewall ? soft : (w.load + hard * sidewall) / (w.tireStiffness + hard);
    tire.slip = Math.max(0, at(NUMBER.slip));
    tire.slidingPower = Math.max(0, at(NUMBER.sliding)) * w.load * Math.max(0.1, w.surface.grip);
    w.contactNormal.set(0, 1, 0).applyQuaternion(this.quaternion);
    w.contactPoint
      .copy(w.restPosition)
      .add(w.damage)
      .applyQuaternion(this.quaternion)
      .add(this.position)
      .addScaledVector(w.contactNormal, w.compression - w.rollingRadius + w.deflection);
    this.showGround(w);
    // Dirt does not travel either. This wheel drives over the same ground, so it gets as dirty by itself.
    const { coat } = tire;
    gather(
      coat,
      w,
      this.body.velocity.length(),
      at(NUMBER.sliding),
      this.config.surfaces[coat.of],
      Math.min(time, 0.1),
    );
  }

  private showGround(w: Wheel): void {
    if (!w.grounded) return w.dryOff();
    // Rain does not travel, because whoever shows this car knows the weather. Spray and sound live on this.
    const { rain } = this.state.getState(),
      { x, z } = w.contactPoint;
    w.waterDepth = rain.water + rain.puddles > 0 ? waterAt(rain, x, z) : 0;
    soak(w.wet, w.waterDepth, this.body.velocity.length(), w.load, w.tire.wear, w.tireConfig, w.surface);
  }

  private showDrivetrain({ numbers, steps }: CarFrame): void {
    const d = this.drivetrain,
      { engine: e, transmission: t } = this.config;
    d.gear = Math.min(steps[STEP.gear]! - 1, t.gears.length);
    d.ignition = steps[STEP.stalled] === 0;
    d.limiting = steps[STEP.cut] !== 0;
    d.engineSpeed = Math.max(numbers[NUMBER.rpm]!, d.ignition ? e.idleRpm * 0.8 : 0) * RPM;
    d.throttle = clamp01(numbers[NUMBER.throttle]!);
    d.clutchEngagement = clamp01(numbers[NUMBER.clutch]!);
    d.engineTorque = d.clutchTorque = clamp(numbers[NUMBER.drive]!, -1, 1) * t.clutchTorque;
    d.health = 1 - steps[STEP.harm]! / 15;
    const driven = this.wheels.filter((w) => d.isDriven(w));
    d.shaftSpeed = (driven.reduce((sum, w) => sum + w.spin, 0) / Math.max(1, driven.length)) * d.ratio();
  }

  /** Takes over what changes in steps. Only what is new gets a new place in the state, or everybody would be told. */
  private takeSteps(steps: Uint16Array): void {
    const before = this.state.getState(),
      step = (at: number): number => steps[at]!,
      kept = <T extends object>(old: T, now: T): T =>
        Object.entries(now).every(([key, value]) => Object.is((old as Record<string, unknown>)[key], value)) &&
        Object.keys(old).length === Object.keys(now).length
          ? old
          : now,
      pick = <S extends string>({ states }: { readonly states: readonly S[] }, at: number): S =>
        states[step(at)] ?? states[0]!;
    const names = surfaceNames(this.config),
      first = step(STEP.surface);
    for (const w of this.wheels) {
      const { index: i, tire } = w;
      w.surfaceName = names[i === 0 ? first : step(STEP.surface + i) ^ first] ?? 'asphalt';
      w.surface = this.config.surfaces[w.surfaceName] ?? w.surface;
      tire.wear = step(STEP.wear + i) / 15;
      const flat = step(STEP.flat + i) * FLAT_STEP;
      if (Math.abs(flat - tire.flatSpots.depth) < FLAT_STEP / 2) continue;
      tire.flatSpots.reset();
      tire.flatSpots.grind(0, flat);
    }
    const parts: Record<string, string> = { ...before.parts };
    this.parts
      .filter(({ definition }) => definition.machine)
      .slice(0, MOST_PARTS)
      .forEach(({ definition: { name, machine } }, i) => (parts[name] = partState(machine!, step(STEP.parts + i))));
    const gearbox = pick(gearboxMachine, STEP.gearbox);
    this.drivetrain.gearboxHealth = 1 - gearboxMachine.states.indexOf(gearbox) / 2;
    this.events.store.setState({
      gear: step(STEP.gear) - 1,
      engine: step(STEP.stalled) === 0 ? 'running' : 'stalled',
      engineCondition: pick(engineMachine, STEP.engine),
      gearboxCondition: gearbox,
      clutchCondition: pick(clutchMachine, STEP.clutch),
      attitude: pick(attitudeMachine, STEP.attitude),
      leaks: kept(
        before.leaks,
        named(fluidNames, (i) => isSet(step(STEP.leaks), i)),
      ),
      baldTires: kept(
        before.baldTires,
        ([0, 1, 2, 3] as const).filter((i) => isSet(step(STEP.bald), i)),
      ),
      lights: kept(
        before.lights,
        named(lightSwitches, (i) =>
          pick<string>(lightMachines[lightSwitches[i]!], STEP.lights + i),
        ) as CarState['lights'],
      ),
      lamps: kept(
        before.lamps,
        named(lampNames, (i) => isSet(step(STEP.lamps), i)),
      ),
      tires: kept(
        before.tires,
        [0, 1, 2, 3].map((i) => pick(tireMachine, STEP.tires + i)) as readonly string[] as CarState['tires'],
      ),
      body: kept(
        before.body,
        named(bodyPartNames, (i) => pick(bodyPartMachine, STEP.body + i)),
      ),
      parts: kept(before.parts, parts),
    });
  }

  /** Lets listeners know what happened to the car since: sound and loose parts live on that. */
  private tell(before: CarState): void {
    const now = this.state.getState(),
      errors: unknown[] = [],
      events = new Set<() => void>();
    if (now.gear !== before.gear) events.add(() => this.events.emit('shift', { from: before.gear, to: now.gear }));
    for (const { index: wheel } of this.wheels) {
      const from = before.tires[wheel],
        to = now.tires[wheel];
      if (from === to) continue;
      if ((to === 'blown' || to === 'gone') && from !== 'blown')
        events.add(() => this.events.emit('blowout', { wheel, cause: 'command' }));
      if (to === 'gone') events.add(() => this.events.emit('tireLost', { wheel }));
    }
    if (now.body !== before.body)
      for (const part of Object.keys(now.body) as BodyPart[]) {
        const from = before.body[part],
          to = now.body[part];
        if (from !== to) events.add(() => this.events.emit('bodyPart', { part, from, to }));
      }
    callEach(events, (emit) => emit(), errors);
    if (errors.length > 0) throw errors[0];
  }
}
