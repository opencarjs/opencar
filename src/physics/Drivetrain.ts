import type { CarConfig, DifferentialConfig } from '../config/index.js';
import type { EventSpine } from '../state/EventSpine.js';
import { clamp, clamp01, ease, lerp, RPM, sampleCurve, smoothstep } from './math.js';
import { PowertrainHeat } from './PowertrainHeat.js';
import type { Wheel } from './Wheel.js';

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
  /** Heat made since the last update, in J. */
  private engineEnergy = 0;
  private gearEnergy = 0;
  private shift: Shift | null = null;
  private sinceShift = 10;
  private shiftThrottle = 0;
  private limiterTime = 0;
  private starter = 0;
  /** Share of axle torque reaching each wheel. Sums to 1. */
  private readonly share = [0, 0, 0, 0];

  constructor(
    private config: CarConfig,
    private readonly events: EventSpine,
  ) {
    this.engineSpeed = config.engine.idleRpm * RPM;
    this.heat = new PowertrainHeat(config);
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

  configure(config: CarConfig): void {
    this.config = config;
    this.heat.configure(config);
    const { layout, frontTorqueSplit } = config.drivetrain;
    const front = layout === 'fwd' ? 1 : layout === 'rwd' ? 0 : frontTorqueSplit;
    this.share[0] = this.share[1] = front / 2;
    this.share[2] = this.share[3] = (1 - front) / 2;
    const top = config.transmission.gears.length;
    if (this.gear > top) this.gear = top;
    if (this.shift && this.shift.to > top) this.shift = null;
  }

  reset(): void {
    this.engineSpeed = this.config.engine.idleRpm * RPM;
    this.gear = this.config.transmission.mode === 'automatic' ? 1 : 0;
    this.shift = null;
    this.ignition = true;
    this.limiting = false;
    this.sinceShift = 10;
    this.boost =
      this.throttle =
      this.shiftThrottle =
      this.limiterTime =
      this.starter =
      this.clutchTorque =
      this.engineTorque =
      this.shaftSpeed =
      this.clutchEngagement =
      this.engineEnergy =
      this.gearEnergy =
        0;
    this.heat.reset();
  }

  /** Picks a gear for the speed the wheels already have, and brings the revs up to it. */
  matchSpeed(wheels: readonly Wheel[]): void {
    const { engine: e, transmission: t } = this.config;
    const enough = ((t.upshiftRpmLight + t.upshiftRpmFull) / 2) * RPM;
    if (wheels.reduce((sum, w) => sum + w.spin, 0) < 0) this.gear = -1;
    else {
      this.gear = 1;
      while (this.gear < t.gears.length && this.measureShaft(wheels) > enough) this.gear++;
    }
    this.engineSpeed = clamp(this.measureShaft(wheels), e.idleRpm * RPM, e.limiterRpm * RPM);
  }

  isDriven(wheel: Wheel): boolean {
    return this.share[wheel.index]! > 0;
  }

  /** Overall ratio from crank to wheels. Negative in reverse, 0 in neutral. */
  ratio(gear = this.gear): number {
    const t = this.config.transmission;
    return gear === 0 ? 0 : t.finalDrive * (gear < 0 ? -t.reverse : t.gears[gear - 1]!);
  }

  startEngine(): void {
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
    if (this.gear < t.gears.length && !braking && (rpmIn(this.gear) > up || this.limiterTime > 0.35))
      this.selectGear(this.gear + 1);
    else if (this.gear > 1 && rpmIn(this.gear) < down && rpmIn(this.gear - 1) < Math.min(up * 0.93, limiterRpm * 0.95))
      this.selectGear(this.gear - 1);
  }

  /** Runs once per physics step: shifting, boost and the throttle body. */
  update(pedal: number, clutchPedal: number, tractionLimit: number, dt: number): void {
    const { engine: e, transmission: t } = this.config;
    this.sinceShift += dt;
    this.starter = Math.max(0, this.starter - dt);
    let wanted = pedal * tractionLimit;
    const s = this.shift;
    if (s) {
      s.time += dt;
      if (!s.engaged && s.time >= t.shiftTime * 0.5) {
        s.engaged = true;
        this.gear = s.to;
        this.events.emit('shift', { from: s.from, to: s.to });
      }
      if (s.time >= t.shiftTime) this.shift = null;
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
        low = e.idleRpm * 1.05;
      const launch = clamp01((this.rpm - low) / Math.max(1, t.launchRpm - low)) ** 3;
      const rolling = smoothstep(e.idleRpm * 0.9, e.idleRpm * 1.3, shaftRpm);
      const feed = t.clutchEngageTime > 0 ? clamp01((this.sinceShift - t.shiftTime) / t.clutchEngageTime) : 1;
      this.clutchEngagement = Math.max(launch * tractionLimit, rolling) * feed;
    } else {
      this.clutchEngagement = 1 - clutchPedal;
    }
    if (this.shift || this.gear === 0) this.clutchEngagement = 0;
  }

  /** Gearbox input speed implied by the driven wheels, in rad/s. */
  shaftSpeed = 0;

  private measureShaft(wheels: readonly Wheel[]): number {
    let average = 0;
    for (const w of wheels) average += w.spin * this.share[w.index]!;
    return (this.shaftSpeed = average * this.ratio());
  }

  /** Runs at the tire rate: integrates the crank and pushes torque through to the wheels. */
  step(wheels: readonly Wheel[], dt: number): void {
    const { engine: e, transmission: t, drivetrain: d } = this.config;
    const rpm = this.rpm;
    const friction = e.frictionTorque + (e.frictionPer1000Rpm * rpm) / 1000;
    const peak = sampleCurve(e.torqueCurve, rpm) * (1 + e.turbo.torqueGain * this.boost) * this.heat.torque + friction;
    this.limiting = rpm > (this.limiting ? e.limiterRpm - e.limiterHysteresis : e.limiterRpm);
    let drive = 0;
    if (this.ignition && this.starter > 0 && rpm < e.idleRpm * 0.6) drive = friction + 45;
    else if (this.ignition && !this.limiting) {
      const idle = clamp01(friction / peak + (e.idleRpm - rpm) * 0.003);
      drive = Math.max(this.throttle, rpm < e.idleRpm * 1.5 ? idle : 0) * peak;
    }
    this.engineTorque = drive - friction;
    this.engineEnergy += (e.thermal.wasteHeat * drive + friction) * this.engineSpeed * dt;
    this.engineSpeed = Math.max(0, this.engineSpeed + (this.engineTorque * dt) / e.inertia);

    const ratio = this.ratio();
    const shaft = this.measureShaft(wheels);
    let axleTorque = 0;
    this.clutchTorque = 0;
    if (ratio !== 0 && this.clutchEngagement > 0) {
      let give = 1 / e.inertia;
      for (const w of wheels) give += (ratio * this.share[w.index]!) ** 2 / w.tireConfig.inertia;
      const capacity = t.clutchTorque * this.clutchEngagement;
      const torque = clamp((this.engineSpeed - shaft) / (give * dt), -capacity, capacity);
      this.clutchTorque = torque;
      this.engineSpeed = Math.max(0, this.engineSpeed - (torque * dt) / e.inertia);
      const efficiency = torque > 0 ? t.efficiency * this.heat.efficiency : 1;
      axleTorque = torque * ratio * efficiency;
      this.gearEnergy += (1 - efficiency) * Math.abs(torque * shaft) * dt;
      for (const w of wheels) w.spin += (axleTorque * this.share[w.index]! * dt) / w.tireConfig.inertia;
    }
    const coasting = this.clutchTorque < 0;
    const [fl, fr, rl, rr] = wheels as readonly [Wheel, Wheel, Wheel, Wheel];
    if (d.layout !== 'rwd') this.lock(d.frontDifferential, [fl], [fr], axleTorque * 2 * this.share[0]!, coasting, dt);
    if (d.layout !== 'fwd') this.lock(d.rearDifferential, [rl], [rr], axleTorque * 2 * this.share[2]!, coasting, dt);
    if (d.layout === 'awd') this.lock(d.centerDifferential, [fl, fr], [rl, rr], axleTorque, coasting, dt);

    if (this.ignition && this.starter === 0 && !t.autoClutch && this.rpm < e.stallRpm) {
      this.ignition = false;
      this.events.emit('stall', {});
    }
  }

  /** Runs once per physics step: warms engine, coolant and gearbox with what the last step lost. */
  updateHeat(air: number, speed: number, dt: number): void {
    this.heat.step(this.engineEnergy, this.gearEnergy, air, speed, dt);
    this.engineEnergy = this.gearEnergy = 0;
  }

  private lock(
    c: DifferentialConfig,
    a: readonly Wheel[],
    b: readonly Wheel[],
    torque: number,
    coasting: boolean,
    dt: number,
  ): void {
    if (c.type === 'open') return;
    const capacity =
      c.type === 'locked' ? Infinity : c.preload + Math.abs(torque) * (coasting ? c.coastLock : c.powerLock);
    const mean = (side: readonly Wheel[]): number => side.reduce((sum, w) => sum + w.spin, 0) / side.length;
    const give = (side: readonly Wheel[]): number =>
      side.reduce((sum, w) => sum + 1 / (side.length ** 2 * w.tireConfig.inertia), 0);
    const transfer = clamp((mean(a) - mean(b)) / ((give(a) + give(b)) * dt), -capacity, capacity);
    for (const w of a) w.spin -= (transfer * dt) / (a.length * w.tireConfig.inertia);
    for (const w of b) w.spin += (transfer * dt) / (b.length * w.tireConfig.inertia);
  }
}
