import type { CarConfig, DifferentialConfig } from '../config/index.js';
import { type Differential, differentialNames } from '../state/carState.js';
import type {
  ClutchDamageCause,
  DifferentialBreakCause,
  EngineDamageCause,
  GearboxDamageCause,
  GearBreakCause,
} from '../state/events.js';
import type { EventSpine } from '../state/EventSpine.js';
import type { Fluids } from './Fluids.js';
import { clamp, clamp01, ease, lerp, RPM, sampleCurve, smoothstep } from './math.js';
import { PowertrainHeat } from './PowertrainHeat.js';
import { asFields, asList, loadFields, misfit, type Saved, type SavedFields, saveFields } from './snapshot.js';
import type { Wheel } from './Wheel.js';

/** Health below which engine and gearbox count as damaged. */
const DAMAGED = 0.7;
/** Wear from which the clutch counts as worn. */
const WORN = 0.6;
/** Share of its torque that a burnt clutch still passes on. */
const BURNT = 0.02;
/** Share of the torque through any differential that rubs its gears when the wheels turn at different speeds. */
const SCUFF = 0.06;
/** Friction of a seized engine in N*m. */
const SEIZED_FRICTION = 600;

const SAVED = [
  'engineSpeed',
  'gear',
  'ignition',
  'throttle',
  'boost',
  'engineTorque',
  'clutchTorque',
  'clutchEngagement',
  'limiting',
  'health',
  'gearboxHealth',
  'axleSpeed',
  'clutchWear',
  'differentialHarm',
  'sinceShift',
  'shiftThrottle',
  'limiterTime',
  'starter',
  'shaftSpeed',
  'burnt',
  'centerTorque',
  'moved',
] as const;

interface Shift {
  readonly from: number;
  readonly to: number;
  time: number;
  engaged: boolean;
}

/**
 * Engine, clutch, gearbox and differentials. Couplings are solved as friction
 * constraints: each transmits just enough torque to lock up, capped by its capacity.
 */
export class Drivetrain {
  /** Crank speed in rad/s. */
  engineSpeed: number;
  /** 0 is neutral, -1 reverse. */
  gear = 0;
  ignition = true;
  /** Throttle after the throttle body, traction control and idle control. */
  throttle = 0;
  /** 0..1 of available boost. */
  boost = 0;
  /** Net crank torque in N*m. */
  engineTorque = 0;
  /** Torque through the clutch in N*m. */
  clutchTorque = 0;
  /** 0 is fully released, 1 fully engaged. */
  clutchEngagement = 0;
  limiting = false;
  readonly heat: PowertrainHeat;
  /** 1 is a healthy engine. At 0 it seizes. */
  health = 1;
  /** Harm done to each gear, from 0 to 1, where it breaks. */
  /** 1 is a new gearbox, 0 one that gives no drive any more. */
  gearboxHealth = 1;
  /** Turns of the wheels behind the differentials in rad/s, whatever gear is in. */
  private axleSpeed = 0;
  /** How badly the last shift went, 0 to 1. Fades within a moment. */
  private crunch = 0;
  private readonly gearHarm = new Map<number, number>();
  /** 0 is a new clutch. At 1 it burns through. */
  clutchWear = 0;
  /** Harm done to each differential, from 0 to 1, where it breaks. */
  private readonly differentialHarm: Record<Differential, number> = { front: 0, center: 0, rear: 0 };
  /** Heat made since the last update, in J. */
  private engineEnergy = 0;
  private gearEnergy = 0;
  /** Work of combustion since the last update, in J. */
  private burnt = 0;
  private clutchEnergy = 0;
  /** What the clutch lost in the last step, in J. */
  private slipped = 0;
  private readonly differentialEnergy: Record<Differential, number> = { front: 0, center: 0, rear: 0 };
  private shift: Shift | null = null;
  private sinceShift = 10;
  private shiftThrottle = 0;
  private limiterTime = 0;
  private starter = 0;
  /** False once broken differentials leave no way to any wheel. */
  private connected = true;
  /** What the clutch between the axles can hold now, in N*m at the wheels. */
  private centerTorque = 0;
  /** Torque the center differential moved to the front in the last step. */
  private moved = 0;
  /** Share of axle torque reaching each wheel. Sums to 1, or to 0 once nothing connects them any more. */
  private readonly share = [0, 0, 0, 0];

  constructor(
    private config: CarConfig,
    private readonly events: EventSpine,
    private readonly fluids: Fluids,
  ) {
    this.engineSpeed = config.engine.idleRpm * RPM;
    this.heat = new PowertrainHeat(config, fluids);
    this.configure(config);
  }

  get rpm(): number {
    return this.engineSpeed / RPM;
  }
  get shifting(): boolean {
    return this.shift !== null;
  }
  /** The gear being selected, or the current one. */
  get targetGear(): number {
    return this.shift?.to ?? this.gear;
  }

  get seized(): boolean {
    return this.events.state.engineCondition === 'seized';
  }
  isBroken(gear: number): boolean {
    const { brokenGears } = this.events.state;
    // Asked for many times a step, and nearly always there are none.
    return brokenGears.length > 0 && brokenGears.includes(gear);
  }

  /** Harms the engine by a share of its health. */
  damageEngine(amount: number, cause: EngineDamageCause): void {
    if (this.seized || amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    if (this.health === 0) {
      this.ignition = false;
      this.events.emit('engineDamage', { condition: 'seized', cause });
    } else if (this.health < DAMAGED && this.events.state.engineCondition === 'healthy')
      this.events.emit('engineDamage', { condition: 'damaged', cause });
  }

  breakGear(gear: number, cause: GearBreakCause): void {
    if (gear === 0 || !Number.isInteger(gear) || gear < -1 || gear > this.config.transmission.gears.length)
      throw new Error(`There is no gear ${gear} to break`);
    if (this.isBroken(gear)) return;
    this.events.emit('gearBreak', { gear, cause });
    // Its teeth go round with the others.
    const { gearbox, rate } = this.config.mechanicalDamage;
    if (gearbox && cause !== 'command') this.damageGearbox(0.2 * Math.min(1, rate), 'gear');
  }

  /** Harms the gearbox by a share of its health. */
  damageGearbox(amount: number, cause: GearboxDamageCause): void {
    const { gearboxCondition } = this.events.state;
    if (gearboxCondition === 'broken' || amount <= 0) return;
    this.gearboxHealth = Math.max(0, this.gearboxHealth - amount);
    if (this.gearboxHealth === 0) this.events.emit('gearboxDamage', { condition: 'broken', cause });
    else if (this.gearboxHealth < DAMAGED && gearboxCondition === 'healthy')
      this.events.emit('gearboxDamage', { condition: 'damaged', cause });
  }

  /** How loudly the gears grind, 0 to 1: in a botched shift, in a gear without teeth, or all the time once it is worn. */
  get grinding(): number {
    if (this.gear === 0) return this.crunch;
    const turning = clamp01(Math.abs(this.axleSpeed) / 10 + this.throttle);
    const worn =
      this.events.state.gearboxCondition === 'broken' || this.isBroken(this.gear)
        ? 0.25 + 0.5 * this.throttle
        : clamp01(0.85 - this.gearboxHealth) * 0.5;
    return clamp01(Math.max(this.crunch, worn * turning));
  }

  /** Time for a shift in s. Worn synchronisers need longer. */
  private get shiftTime(): number {
    const { shiftTime, damage } = this.config.transmission;
    return shiftTime * lerp(damage.slowShifts, 1, this.gearboxHealth);
  }

  /** Wears the clutch by a share of its life. */
  wearClutch(amount: number, cause: ClutchDamageCause): void {
    const { clutchCondition } = this.events.state;
    if (clutchCondition === 'burnt' || amount <= 0) return;
    this.clutchWear = Math.min(1, this.clutchWear + amount);
    if (this.clutchWear === 1) this.events.emit('clutchDamage', { condition: 'burnt', cause });
    else if (this.clutchWear > WORN && clutchCondition === 'healthy')
      this.events.emit('clutchDamage', { condition: 'worn', cause });
  }

  breakDifferential(differential: Differential, cause: DifferentialBreakCause): void {
    if (!this.fitted(differential)) throw new Error(`This car has no ${differential} differential to break`);
    if (!this.events.state.brokenDifferentials.includes(differential))
      this.events.emit('differentialBreak', { differential, cause });
  }

  private fitted(differential: Differential): boolean {
    const { layout } = this.config.drivetrain;
    return layout === 'awd' || differential === (layout === 'fwd' ? 'front' : 'rear');
  }

  /** Mends everything from the engine to the differentials. What the state says about them is up to the event that goes with it. */
  repair(): void {
    this.health = 1;
    this.gearHarm.clear();
    this.gearboxHealth = 1;
    this.clutchWear = 0;
    Object.assign(this.differentialHarm, { front: 0, center: 0, rear: 0 });
    this.heat.cool();
  }

  configure(config: CarConfig): void {
    this.config = config;
    this.heat.configure(config);
    this.shareTorque();
    const top = config.transmission.gears.length;
    if (this.gear > top) this.gear = top;
    if (this.shift && this.shift.to > top) this.shift = null;
  }

  /** Works out where torque goes. A broken differential leaves it to the other axle, if there is one. */
  private shareTorque(): void {
    const { layout, frontTorqueSplit } = this.config.drivetrain,
      { brokenDifferentials: broken } = this.events.state;
    let front = layout === 'fwd' ? 1 : layout === 'rwd' ? 0 : frontTorqueSplit,
      rear = 1 - front;
    if (broken.length > 0) {
      // Without the one in the middle, the gearbox only reaches the rear.
      if (layout === 'awd' && broken.includes('center'))
        [front, rear] = this.hasClutch && frontTorqueSplit > 0.5 ? [1, 0] : [0, 1];
      // The computer closes a clutch in the middle for good if that is the only way to move.
      const closed = this.hasClutch && !broken.includes('center');
      if (broken.includes('front')) [front, rear] = [0, closed ? 1 : rear && 1];
      if (broken.includes('rear')) [front, rear] = [(closed && !broken.includes('front')) || front ? 1 : 0, 0];
    }
    this.share[0] = this.share[1] = front / 2;
    this.share[2] = this.share[3] = rear / 2;
    this.connected = front + rear > 0;
  }

  /** Stops and lets the engine idle, unless it has seized. Harm and heat stay. */
  reset(): void {
    this.engineSpeed = this.seized || this.fluids.levels.fuel === 0 ? 0 : this.config.engine.idleRpm * RPM;
    this.gear = this.config.transmission.mode === 'automatic' ? 1 : 0;
    this.shift = null;
    this.ignition = !this.seized && this.fluids.levels.fuel > 0;
    this.limiting = false;
    this.sinceShift = 10;
    this.centerTorque = this.moved = 0;
    this.boost =
      this.throttle =
      this.shiftThrottle =
      this.limiterTime =
      this.starter =
      this.clutchTorque =
      this.engineTorque =
      this.shaftSpeed =
      this.axleSpeed =
      this.crunch =
      this.clutchEngagement =
      this.engineEnergy =
      this.gearEnergy =
      this.clutchEnergy =
      this.burnt =
        0;
    Object.assign(this.differentialEnergy, { front: 0, center: 0, rear: 0 });
  }

  /** Picks a gear for the speed the wheels already have, and brings the revs up to it. */
  matchSpeed(wheels: readonly Wheel[]): void {
    this.shareTorque();
    const { engine: e, transmission: t } = this.config;
    const enough = ((t.upshiftRpmLight + t.upshiftRpmFull) / 2) * RPM;
    if (wheels.reduce((sum, w) => sum + w.spin, 0) < 0) this.gear = -1;
    else {
      this.gear = 1;
      while (this.gear < t.gears.length && this.measureShaft(wheels, this.nominalRatio()) > enough) this.gear++;
    }
    this.engineSpeed = clamp(this.measureShaft(wheels, this.nominalRatio()), e.idleRpm * RPM, e.limiterRpm * RPM);
  }

  save(): SavedFields {
    return {
      ...saveFields(this, SAVED),
      heat: this.heat.save(),
      shift: this.shift && { ...this.shift },
      gearHarm: [...this.gearHarm].map(([gear, harm]) => [gear, harm]),
    };
  }

  /** Needs the state of the car to be loaded already. */
  load(saved: Saved | undefined, where: string): void {
    loadFields(this, SAVED, saved, where);
    const { heat, shift, gearHarm } = asFields(saved, where);
    this.heat.load(heat, `${where}.heat`);
    const going: Shift = { from: 0, to: 0, time: 0, engaged: false };
    if (shift !== null) loadFields(going, Object.keys(going), shift, `${where}.shift`);
    this.shift = shift === null ? null : going;
    this.gearHarm.clear();
    for (const entry of asList(gearHarm, `${where}.gearHarm`)) {
      const [gear, harm] = asList(entry, `${where}.gearHarm`, 2);
      if (typeof gear !== 'number' || typeof harm !== 'number') throw misfit(`${where}.gearHarm`);
      this.gearHarm.set(gear, harm);
    }
    // The save may come from a car with more gears.
    this.configure(this.config);
  }

  isDriven(wheel: Wheel): boolean {
    return this.share[wheel.index]! > 0 || (this.hasClutch && this.coupled);
  }

  /** Whether a computer decides how much reaches the second axle. */
  private get hasClutch(): boolean {
    const { layout, centerDifferential } = this.config.drivetrain;
    return layout === 'awd' && centerDifferential.type === 'clutch';
  }

  /** Whether anything between the two axles can still pass torque. */
  private get coupled(): boolean {
    if (this.config.drivetrain.layout !== 'awd') return false;
    // With one axle cut off, there is nothing left to hold together.
    return this.hasClutch
      ? this.events.state.brokenDifferentials.length === 0
      : this.share[0]! > 0 && this.share[2]! > 0;
  }

  /** Share of the drive torque that reaches the front wheels now, 0 to 1. */
  get frontShare(): number {
    const split = this.share[0]! + this.share[1]!,
      torque = Math.abs(this.clutchTorque * this.ratio());
    return torque < 50 ? split : clamp01(split + (this.moved * Math.sign(this.clutchTorque * this.ratio())) / torque);
  }

  /**
   * Runs once per physics step: how firmly the clutch between the axles closes.
   * @param cornering in g
   */
  controlCenter(wheels: readonly Wheel[], braking: number, cornering: number, speed: number, dt: number): void {
    if (!this.hasClutch) {
      this.centerTorque = 0;
      return;
    }
    const { centerClutch: c, frontTorqueSplit } = this.config.drivetrain,
      axle = (a: number): number =>
        (wheels[a]!.spin * wheels[a]!.rollingRadius + wheels[a + 1]!.spin * wheels[a + 1]!.rollingRadius) / 2;
    // A tire that drives always turns a little faster than the road goes by. Only more than that counts as slipping.
    const usual = 0.3 * wheels[frontTorqueSplit > 0.5 ? 0 : 2]!.tireConfig.peakSlipRatio * speed;
    const ahead = (axle(2) - axle(0)) * (frontTorqueSplit > 0.5 ? -1 : 1) * (this.gear < 0 ? -1 : 1) - usual,
      drive = Math.max(0, this.clutchTorque) * Math.abs(this.ratio());
    const wanted =
      braking > 0.1
        ? 0
        : (sampleCurve(c.feed, speed) * drive + c.slipGain * Math.max(0, ahead)) *
          (1 - c.corneringRelease * clamp01(cornering));
    this.centerTorque += (clamp(wanted, 0, c.maxTorque) - this.centerTorque) * ease(dt, c.response / 3);
  }

  /** Overall ratio from crank to wheels. Negative in reverse, 0 in neutral or if something between them is broken. */
  ratio(gear = this.gear): number {
    return this.isBroken(gear) || !this.connected || this.gearboxHealth === 0 ? 0 : this.nominalRatio(gear);
  }

  private nominalRatio(gear = this.gear): number {
    const t = this.config.transmission;
    return gear === 0 ? 0 : t.finalDrive * (gear < 0 ? -t.reverse : t.gears[gear - 1]!);
  }

  /** Does nothing for an engine that runs, has seized or has no fuel. */
  startEngine(): void {
    if (this.seized || this.fluids.levels.fuel === 0) return;
    if (this.ignition && this.rpm > this.config.engine.idleRpm * 0.5) return;
    this.starter = 1.5;
    if (this.ignition) return;
    this.ignition = true;
    this.events.emit('start', {});
  }

  selectGear(gear: number): void {
    const to = clamp(Math.round(gear), -1, this.config.transmission.gears.length);
    if (to === this.targetGear) return;
    const from = this.gear;
    this.sinceShift = 0;
    this.shift = { from, to, time: 0, engaged: false };
  }

  /** Decides on automatic gear changes. `speed` is road speed in m/s. */
  updateAutomatic(pedal: number, braking: boolean, speed: number, dt: number): void {
    const t = this.config.transmission,
      { limiterRpm } = this.config.engine;
    // Lifting off holds the gear for a while instead of shifting up at once.
    this.shiftThrottle += (pedal - this.shiftThrottle) * ease(dt, pedal > this.shiftThrottle ? 0.08 : 1.8);
    this.limiterTime = this.rpm > limiterRpm * 0.985 ? this.limiterTime + dt : 0;
    if (this.gear < 1 || this.shift || this.sinceShift < 0.35) return;
    const up = lerp(t.upshiftRpmLight, t.upshiftRpmFull, this.shiftThrottle);
    const down = lerp(t.downshiftRpmLight, t.downshiftRpmFull, this.shiftThrottle);
    const rpmIn = (gear: number): number => ((speed / this.config.tires.rear.radius) * this.ratio(gear)) / RPM;
    const higher = this.nextWorkingGear(1),
      lower = this.nextWorkingGear(-1);
    if (this.isBroken(this.gear)) {
      // The lower one pulls better, unless it would rev too high. With no higher one either, the car coasts until it fits.
      const gear = lower && rpmIn(lower) < limiterRpm * 0.95 ? lower : higher;
      if (gear) this.selectGear(gear);
    } else if (higher && !braking && (rpmIn(this.gear) > up || this.limiterTime > 0.35)) this.selectGear(higher);
    else if (lower && rpmIn(this.gear) < down && rpmIn(lower) < Math.min(up * 0.93, limiterRpm * 0.95))
      this.selectGear(lower);
  }

  /** The nearest forward gear up or down from this one that is not broken, or 0. */
  private nextWorkingGear(direction: 1 | -1): number {
    let gear = this.gear + direction;
    while (gear > 0 && this.isBroken(gear)) gear += direction;
    return gear <= this.config.transmission.gears.length ? Math.max(0, gear) : 0;
  }

  /** Runs once per physics step: shifting, boost and the throttle body. */
  update(pedal: number, clutchPedal: number, tractionLimit: number, dt: number): void {
    this.shareTorque();
    const { engine: e, transmission: t } = this.config;
    this.sinceShift += dt;
    this.crunch = this.crunch < 0.01 ? 0 : this.crunch * Math.exp(-dt / 0.16);
    this.starter = Math.max(0, this.starter - dt);
    let wanted = pedal * tractionLimit;
    const s = this.shift;
    if (s) {
      s.time += dt;
      if (!s.engaged && s.time >= this.shiftTime * 0.5) {
        s.engaged = true;
        this.meet(s.to, clutchPedal);
        this.gear = s.to;
        this.events.emit('shift', { from: s.from, to: s.to });
      }
      if (s.time >= this.shiftTime) this.shift = null;
      const target = Math.abs(this.shaftSpeed) / RPM;
      const blip = t.revMatch && s.engaged && s.to !== 0 && Math.abs(s.to) < Math.abs(s.from) && this.rpm < target;
      if (s.to !== 0 && s.from !== 0) wanted = blip ? 0.9 : 0;
    }
    this.throttle += (wanted - this.throttle) * ease(dt, e.throttleResponse);

    const b = e.turbo;
    const available = b.enabled ? this.throttle * smoothstep(b.fullBoostRpm * 0.3, b.fullBoostRpm, this.rpm) : 0;
    this.boost += (available - this.boost) * ease(dt, available > this.boost ? b.spoolTime : 0.12);

    if (t.autoClutch) {
      const shaftRpm = Math.abs(this.shaftSpeed) / RPM,
        low = e.idleRpm * 1.05,
        // A truck may never rev as high as it says there.
        launchRpm = Math.min(t.launchRpm, e.limiterRpm * 0.85);
      const launch = clamp01((this.rpm - low) / Math.max(1, launchRpm - low)) ** 3;
      // Driving off hard, it keeps slipping until the wheels have caught up with the engine, or the revs would fall off boost.
      const closes = lerp(
        e.idleRpm * 1.3,
        Math.max(e.idleRpm * 1.3, launchRpm),
        this.gear === 1 || this.gear === -1 ? this.throttle : 0,
      );
      const rolling = smoothstep(e.idleRpm * 0.9, closes, shaftRpm);
      const feed = t.clutchEngageTime > 0 ? clamp01((this.sinceShift - this.shiftTime) / t.clutchEngageTime) : 1;
      this.clutchEngagement = Math.max(launch * tractionLimit, rolling) * feed;
    } else {
      this.clutchEngagement = 1 - clutchPedal;
    }
    // The automatic clutch also lets go of an engine that has seized, or it would lock the wheels.
    if (this.shift || this.ratio() === 0 || (t.autoClutch && this.seized)) this.clutchEngagement = 0;
  }

  /** What it takes out of the gearbox to engage this gear now. */
  private meet(gear: number, clutchPedal: number): void {
    if (gear === 0) return;
    const { engine: e, transmission: t, mechanicalDamage: m } = this.config,
      rpm = (this.axleSpeed * this.nominalRatio(gear)) / RPM;
    let harm = 0,
      crunch = clamp01(0.85 - this.gearboxHealth);
    // An automatic gearbox may shift while the car bounces off a wall, but it does not make mistakes.
    if (t.mode === 'manual') {
      // Into reverse while rolling forwards, or the other way round.
      if (rpm < -400) [harm, crunch] = [0.1, 1];
      const tooFast = rpm / e.limiterRpm - e.damage.overRev;
      if (tooFast > 0) [harm, crunch] = [0.05 + 0.25 * tooFast, 1];
    }
    // Without the clutch, the engine holds on to the gears unless its revs happen to fit.
    const apart = Math.abs(rpm - this.rpm);
    if (!t.autoClutch && clutchPedal < 0.5 && apart > 600) {
      harm += Math.min(0.03, apart / 150_000);
      crunch = Math.max(crunch, clamp01(apart / 2500));
    }
    this.crunch = Math.max(this.crunch, crunch);
    if (m.gearbox) this.damageGearbox(m.rate * harm, 'shift');
  }

  /** Gearbox input speed implied by the driven wheels, in rad/s. */
  shaftSpeed = 0;

  private measureShaft(wheels: readonly Wheel[], ratio = this.ratio()): number {
    let average = 0;
    for (const w of wheels) average += w.spin * this.share[w.index]!;
    this.axleSpeed = average;
    return (this.shaftSpeed = average * ratio);
  }

  /** Runs at the tire rate: integrates the crank and pushes torque through to the wheels. */
  step(wheels: readonly Wheel[], dt: number): void {
    const { engine: e, transmission: t, drivetrain: d } = this.config;
    const rpm = this.rpm;
    const friction = e.frictionTorque + (e.frictionPer1000Rpm * rpm) / 1000;
    const work = sampleCurve(e.torqueCurve, rpm) * (1 + e.turbo.torqueGain * this.boost);
    // Heat takes its share of everything that combustion gives. An engine hot enough stops, and so cannot melt.
    const peak = Math.max(1e-6, (work * lerp(e.damage.torque, 1, this.health) + friction) * this.heat.torque);
    // Comes on top of the friction that the torque curve already allows for, so it costs torque.
    const rubbing = this.seized
      ? SEIZED_FRICTION
      : friction * (e.damage.dryFriction - 1) * (1 - this.fluids.supply('engineOil'));
    this.limiting = rpm > (this.limiting ? e.limiterRpm - e.limiterHysteresis : e.limiterRpm);
    let drive = 0;
    if (this.ignition && this.starter > 0 && rpm < e.idleRpm * 0.6) drive = friction + rubbing + 45;
    else if (this.ignition && !this.limiting && this.fluids.feeding) {
      const idle = clamp01((friction + rubbing) / peak + (e.idleRpm - rpm) * 0.003);
      drive = Math.max(this.throttle, rpm < e.idleRpm * 1.5 ? idle : 0) * peak;
    }
    this.burnt += drive * this.engineSpeed * dt;
    this.engineTorque = drive - friction - rubbing;
    this.engineEnergy += (e.thermal.wasteHeat * drive + friction + rubbing) * this.engineSpeed * dt;
    this.engineSpeed = Math.max(0, this.engineSpeed + (this.engineTorque * dt) / e.inertia);

    const ratio = this.ratio();
    const shaft = this.measureShaft(wheels);
    let axleTorque = 0;
    this.clutchTorque = 0;
    if (ratio !== 0 && this.clutchEngagement > 0) {
      let give = 1 / e.inertia;
      for (const w of wheels) give += (ratio * this.share[w.index]!) ** 2 / w.tireConfig.inertia;
      const capacity = t.clutchTorque * this.clutchEngagement * this.clutchCondition();
      const torque = clamp((this.engineSpeed - shaft) / (give * dt), -capacity, capacity);
      this.clutchTorque = torque;
      // Halfway through the step, or a clutch that locks up would seem to slip.
      const slip = this.engineSpeed - shaft - (torque * give * dt) / 2;
      this.clutchEnergy += Math.abs(torque * slip) * dt;
      this.engineSpeed = Math.max(0, this.engineSpeed - (torque * dt) / e.inertia);
      const efficiency =
        torque > 0 ? t.efficiency * this.heat.efficiency * lerp(t.damage.efficiency, 1, this.gearboxHealth) : 1;
      axleTorque = torque * ratio * efficiency;
      this.gearEnergy += (1 - efficiency) * Math.abs(torque * shaft) * dt;
      for (const w of wheels) w.spin += (axleTorque * this.share[w.index]! * dt) / w.tireConfig.inertia;
    }
    const coasting = this.clutchTorque < 0;
    const [fl, fr, rl, rr] = wheels as readonly [Wheel, Wheel, Wheel, Wheel];
    if (d.layout !== 'rwd')
      this.lock('front', d.frontDifferential, [fl], [fr], axleTorque * 2 * this.share[0]!, coasting, dt);
    if (d.layout !== 'fwd')
      this.lock('rear', d.rearDifferential, [rl], [rr], axleTorque * 2 * this.share[2]!, coasting, dt);
    this.moved = this.coupled
      ? -this.lock('center', d.centerDifferential, [fl, fr], [rl, rr], axleTorque, coasting, dt)
      : 0;

    if (this.ignition && this.starter === 0 && !t.autoClutch && this.rpm < e.stallRpm) {
      this.ignition = false;
      this.events.emit('stall', {});
    }
  }

  /** Runs once per physics step: empties the tank, and stops an engine that gets nothing. `pull` is in g. */
  updateFuel(pull: number, dt: number): void {
    this.fluids.burn(this.config, this.burnt / dt, pull, dt);
    this.burnt = 0;
    if (this.fluids.levels.fuel > 0 || !this.ignition) return;
    this.ignition = false;
    this.events.emit('stall', {});
  }

  /** Share of its torque that the clutch can pass on, by heat and wear. */
  private clutchCondition(): number {
    if (this.events.state.clutchCondition === 'burnt') return BURNT;
    const { torque } = this.config.transmission.clutch.damage;
    return this.heat.clutchFriction * (this.clutchWear > 0 ? lerp(1, torque, this.clutchWear) : 1);
  }

  /** Runs once per physics step: warms engine, coolant and gearbox with what the last step lost. */
  updateHeat(air: number, speed: number, dt: number): void {
    this.heat.stepCouplings(this.clutchEnergy, this.differentialEnergy, air, speed, dt);
    this.heat.step(this.engineEnergy, this.gearEnergy, air, speed, dt);
    this.slipped = this.clutchEnergy;
    this.engineEnergy = this.gearEnergy = this.clutchEnergy = 0;
    Object.assign(this.differentialEnergy, { front: 0, center: 0, rear: 0 });
  }

  /** Runs once per physics step: what heat, missing fluids and too many revs do to engine and gears. */
  updateDamage(dt: number): void {
    const { engine: e, transmission: t, mechanicalDamage: m } = this.config,
      time = m.rate * dt;
    if (m.engine && !this.seized) {
      const hot = this.heat.engine - e.damage.temperature,
        dry = 1 - this.fluids.supply('engineOil'),
        fast = this.rpm / e.limiterRpm;
      if (hot > 0) this.damageEngine(time * (0.02 + hot / 600), 'heat');
      if (dry > 0) this.damageEngine(time * dry * fast * 0.06, 'oil');
      if (fast > e.damage.overRev) this.damageEngine(time * (fast - e.damage.overRev) * 20, 'overRev');
    }
    if (m.clutch && this.slipped > 0) {
      const { damage: c } = t.clutch,
        hot = this.heat.clutch - c.temperature;
      // A clutch that grips does not burn, however hot it is.
      const burning = hot > 0 ? dt * (0.03 + hot / 1500) * clamp01(this.slipped / dt / 10_000) : 0;
      this.wearClutch(m.rate * (this.slipped / c.life + burning), burning > 0 ? 'heat' : 'wear');
    }
    if (m.differentials)
      for (const name of differentialNames) {
        if (!this.fitted(name) || this.events.state.brokenDifferentials.includes(name)) continue;
        const hot = this.heat.differentials[name] - this.config.drivetrain[`${name}Differential`].damageTemperature;
        if (hot <= 0) continue;
        this.differentialHarm[name] += time * (0.02 + hot / 600);
        if (this.differentialHarm[name] >= 1) this.breakDifferential(name, 'heat');
      }
    if (!(m.gears || m.gearbox) || this.ratio() === 0) return;
    const hot = this.heat.transmission - t.damage.temperature,
      dry = 1 - this.fluids.supply('transmissionFluid');
    if (hot <= 0 && dry <= 0) return;
    // Only teeth that carry load suffer.
    const load = Math.min(2, Math.abs(this.clutchTorque * this.shaftSpeed) / 50_000);
    const harm = time * load * (dry * 0.05 + (hot > 0 ? 0.02 + hot / 600 : 0)),
      cause = dry > 0 ? 'fluid' : 'heat';
    if (m.gears) {
      const all = (this.gearHarm.get(this.gear) ?? 0) + harm;
      this.gearHarm.set(this.gear, all);
      if (all >= 1) this.breakGear(this.gear, cause);
    }
    // A single gear goes first.
    if (m.gearbox) this.damageGearbox(harm / 3, cause);
  }

  private lock(
    name: Differential,
    c: DifferentialConfig,
    a: readonly Wheel[],
    b: readonly Wheel[],
    torque: number,
    coasting: boolean,
    dt: number,
  ): number {
    const { brokenDifferentials } = this.events.state;
    if (brokenDifferentials.length > 0 && brokenDifferentials.includes(name)) return 0;
    const mean = (side: readonly Wheel[]): number => side.reduce((sum, w) => sum + w.spin, 0) / side.length;
    // Axles on tires of different sizes are geared to match, or they would work against each other all the time.
    const gearing = name === 'center' ? b[0]!.tireConfig.radius / a[0]!.tireConfig.radius : 1;
    const apart = mean(a) - gearing * mean(b);
    this.differentialEnergy[name] += SCUFF * Math.abs(torque * apart) * dt;
    if (c.type === 'open') return 0;
    const capacity =
      c.type === 'locked'
        ? Infinity
        : (c.preload +
            (c.type === 'clutch' ? this.centerTorque : Math.abs(torque) * (coasting ? c.coastLock : c.powerLock))) *
          this.heat.locking[name];
    const give = (side: readonly Wheel[]): number =>
      side.reduce((sum, w) => sum + 1 / (side.length ** 2 * w.tireConfig.inertia), 0);
    const yielding = (give(a) + gearing * gearing * give(b)) * dt,
      transfer = clamp(apart / yielding, -capacity, capacity);
    // A locked one has nothing that could rub.
    if (c.type !== 'locked')
      this.differentialEnergy[name] += Math.abs(transfer * (apart - (transfer * yielding) / 2)) * dt;
    for (const w of a) w.spin -= (transfer * dt) / (a.length * w.tireConfig.inertia);
    for (const w of b) w.spin += (gearing * transfer * dt) / (b.length * w.tireConfig.inertia);
    return transfer;
  }
}
