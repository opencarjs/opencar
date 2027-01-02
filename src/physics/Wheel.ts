import { Vector3 } from 'three';

import type { BrakeConfig, CarConfig, SurfaceConfig, SuspensionConfig, TireConfig } from '../config/index.js';
import { defaultCarConfig, sprungFrontWeight, unsprungMass } from '../config/index.js';
import { isJoined } from '../config/suspensionTypes.js';
import type { WheelIndex } from '../state/events.js';
import { type PushableBody, RayHit } from '../world/VehicleWorld.js';
import { clamp, clamp01, DEG, lerp, sampleCurve, towardsZero } from './math.js';
import { exchangeHeat } from './PowertrainHeat.js';
import { noWater, type Wetness } from './Rain.js';
import { asFields, loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';
import { Tire } from './Tire.js';

const DRY: Readonly<Wetness> = noWater();
/** How far the edge of the rim stands out over `rimRadius`, in metres. */
const FLANGE = 0.006;
const SAVED = [
  'damage',
  'steerAngle',
  'camber',
  'compression',
  'hubSpeed',
  'suspensionForce',
  'spin',
  'rotation',
  'deflection',
  'load',
  'grounded',
  'surfaceName',
  'roadTemperature',
  'contactPoint',
  'contactNormal',
  'brakeTemperature',
  'brakeLineTemperature',
  'brakeTorque',
  'brakeEnergy',
  'absRelease',
  'absSlip',
  'stuck',
  'twist',
  'twistSpeed',
  'waterDepth',
  'wet',
] as const;
/** How far the leaves of a spring bend before they slip on each other, in metres. */
const LEAF_GIVE = 0.003;
const STEFAN_BOLTZMANN = 5.67e-8 * 0.85;
export type AxleName = 'front' | 'rear';

/** One corner: suspension travel, tire and brake. Read it freely; the simulation owns it. */
export class Wheel {
  readonly axle: AxleName;
  /** +1 on the left of the car, -1 on the right. */
  readonly side: 1 | -1;
  readonly tire: Tire;
  tireConfig!: TireConfig;
  suspension!: SuspensionConfig;
  brake!: BrakeConfig;
  /** Brake torque at full pedal, by `brakes.balance`. */
  maxBrakeTorque = 0;

  /** Hub position at the design ride height, in the car's frame. */
  readonly restPosition = new Vector3();
  /** Mount displacement from body damage, in the car's frame. */
  readonly damage = new Vector3();
  /** Sprung weight this corner carries at rest. Can be nothing, if the rest of the car stands on the other axle. */
  staticLoad = 0;
  /** What to compare `load` with, in N. Like `staticLoad`, but never next to nothing. */
  usualLoad = 1;

  /** Steering angle including toe and damage, in radians. Positive turns left. */
  steerAngle = 0;
  /** Camber in radians. Negative leans the top inboard. */
  camber = 0;
  /** Suspension travel from the design position in metres. Positive is compressed. */
  compression = 0;
  /** Hub speed along the body's up axis, in world space. */
  hubSpeed = 0;
  /** Whether a beam joins it to the wheel on the other side. */
  joined = false;
  /** Mass that moves with the wheel, with half the beam of a joined axle. */
  unsprung = 0;
  /** How far the leaves of its spring are bent while they stick together, in metres. */
  private stuck = 0;
  /** How far drive or brakes have pushed it forwards against its springs, in metres. */
  twist = 0;
  /** How fast `twist` grows, in m/s. */
  twistSpeed = 0;
  /** Force the suspension puts on the body, in N. */
  suspensionForce = 0;
  /** Spin in rad/s, positive when rolling forwards. */
  spin = 0;
  /** Accumulated rotation in radians. Keeps counting past a full turn. */
  rotation = 0;
  /** Radial tire squash in metres. */
  deflection = 0;
  /** Vertical load on the tire in N. */
  load = 0;
  grounded = false;
  surface: SurfaceConfig = defaultCarConfig.surfaces['asphalt']!;
  surfaceName = 'asphalt';
  /** Depth of the water under it, in mm. */
  waterDepth = 0;
  /** What that water does to its tire. */
  readonly wet: Wetness = noWater();
  /** Temperature of the ground under it in degC. */
  roadTemperature = 0;
  readonly contactPoint = new Vector3();
  readonly contactNormal = new Vector3(0, 1, 0);
  readonly hit = new RayHit();
  /** What the wheel stands on, if that gives way. */
  groundBody: PushableBody | null = null;

  /** Disc temperature in degC. */
  brakeTemperature = 0;
  /** Current share of full brake torque left by heat. */
  brakeFade = 1;
  /** Temperature of the fluid in this wheel's brake line and caliper, in degC. */
  brakeLineTemperature = 0;
  /** Current share of the pedal that reaches the brake. Drops when the fluid boils. */
  brakeLinePressure = 1;
  /** Torque asked of the brake this step, after fade and ABS. */
  brakeTorque = 0;
  /** 1 lets the driver brake fully, lower values are ABS releasing. */
  absRelease = 1;
  /** Slip that ABS saw last. */
  private absSlip = 0;
  /** Energy the brake absorbed this step, in J. */
  brakeEnergy = 0;

  constructor(
    readonly index: WheelIndex,
    config: CarConfig,
  ) {
    this.axle = index < 2 ? 'front' : 'rear';
    this.side = index % 2 === 0 ? 1 : -1;
    this.tire = new Tire(config.tires[this.axle]);
    this.configure(config);
    this.reset(config);
  }

  configure(config: CarConfig): void {
    const { chassis, simulation } = config,
      front = this.axle === 'front';
    this.tireConfig = config.tires[this.axle];
    this.suspension = config.suspension[this.axle];
    this.brake = config.brakes[this.axle];
    const { balance, front: f, rear: r } = config.brakes;
    this.maxBrakeTorque =
      balance === undefined ? this.brake.maxTorque : (f.maxTorque + r.maxTorque) * (front ? balance : 1 - balance);
    this.tire.configure(this.tireConfig);
    const sprung = chassis.mass - unsprungMass(config, 'front') - unsprungMass(config, 'rear'),
      share = sprungFrontWeight(config);
    this.joined = isJoined(this.suspension.type);
    this.unsprung = unsprungMass(config, this.axle) / 2;
    this.staticLoad = (sprung * simulation.gravity * (front ? share : 1 - share)) / 2;
    this.usualLoad = Math.max(this.staticLoad, this.unsprung * simulation.gravity, 1);
    const squash = (this.staticLoad + this.unsprung * simulation.gravity) / this.tireConfig.verticalStiffness;
    this.restPosition.set(
      (this.side * (front ? chassis.trackFront : chassis.trackRear)) / 2,
      this.tireConfig.radius - squash,
      ((front ? 1 : -1) * chassis.wheelbase) / 2,
    );
  }

  /** Stops it and hangs it at ride height. Keeps heat and damage. */
  stop(): void {
    this.tire.release();
    this.compression = -this.suspension.rideHeight;
    this.camber = this.suspension.camber * DEG;
    this.hubSpeed = this.spin = this.suspensionForce = this.brakeTorque = this.brakeEnergy = 0;
    this.load = this.staticLoad;
    this.deflection = 0;
    this.stuck = this.twist = this.twistSpeed = 0;
    this.dryOff();
    this.grounded = false;
    this.absRelease = 1;
    this.absSlip = 0;
  }

  reset(config: CarConfig): void {
    this.stop();
    this.tire.reset();
    this.brakeTemperature = this.brakeLineTemperature = config.simulation.ambientTemperature;
    this.updateFade(config);
  }

  /** Spring, damper, bump stops and anti-roll bar. */
  strut(opposite: Wheel, shaftSpeed: number, oppositeShaftSpeed: number, dt: number): number {
    const s = this.suspension,
      travel = this.compression + s.rideHeight;
    let bend = travel;
    if (this.joined) {
      // Springs and dampers stand closer together than the wheels, so they feel less of a lean, and with less leverage.
      const lever = s.springSpacing ** 2,
        middle = (this.compression + opposite.compression) / 2 + s.rideHeight;
      bend = lerp(middle, travel, lever);
      shaftSpeed = lerp((shaftSpeed + oppositeShaftSpeed) / 2, shaftSpeed, lever);
    }
    let friction = 0;
    if (s.springFriction > 0) {
      this.stuck = clamp(this.stuck + shaftSpeed * dt, -LEAF_GIVE, LEAF_GIVE);
      friction = (s.springFriction * this.stuck) / LEAF_GIVE;
    }
    const low = shaftSpeed > 0 ? s.bumpDamping : s.reboundDamping;
    const speed = Math.abs(shaftSpeed),
      knee = s.damperKnee;
    const damping = Math.sign(shaftSpeed) * low * (speed < knee ? speed : knee + (speed - knee) * s.highSpeedDamping);
    const over = travel > s.bumpTravel ? travel - s.bumpTravel : travel < -s.droopTravel ? travel + s.droopTravel : 0;
    return (
      Math.max(0, this.staticLoad + s.springRate * bend) +
      friction +
      damping +
      over * s.bumpStopRate +
      s.antiRollBar * (this.compression - opposite.compression)
    );
  }

  /**
   * Lets the axle twist on its springs under a force along the road. Returns what arrives at the body.
   * Implicit, so that stiff springs stay stable.
   */
  windUp(force: number, dt: number): number {
    const give = this.suspension.windUp;
    if (give === 0) {
      this.twist = this.twistSpeed = 0;
      return force;
    }
    const stiffness = 1000 / give,
      damping = 0.3 * Math.sqrt(stiffness * this.unsprung);
    this.twistSpeed =
      (this.twistSpeed + (dt / this.unsprung) * (force - stiffness * this.twist)) /
      (1 + (dt / this.unsprung) * (damping + stiffness * dt));
    this.twist += this.twistSpeed * dt;
    return stiffness * this.twist + damping * this.twistSpeed;
  }

  /** No water under it, as in the air. */
  dryOff(): void {
    this.waterDepth = 0;
    Object.assign(this.wet, DRY);
  }

  /** How much grip the ground gives right now: that of its surface, and less in the wet and under dirty tires. */
  get groundGrip(): number {
    return this.surface.grip * this.wet.grip * this.tire.coat.grip;
  }

  /** Radius it rolls on: that of the tire, or of the rim once the tire is gone. */
  get rollingRadius(): number {
    const { radius, rimRadius } = this.tireConfig;
    // Asked for many times a step.
    if (this.tire.bare === 0) return radius;
    return lerp(radius, Math.min(radius, rimRadius + FLANGE), this.tire.bare);
  }

  /** Vertical stiffness of the tire with the air it has left, in N/m. */
  get tireStiffness(): number {
    const { verticalStiffness, blowout } = this.tireConfig;
    return verticalStiffness * lerp(blowout.stiffness, 1, this.tire.pressure);
  }

  save(): SavedFields {
    return { ...saveFields(this, SAVED), tire: this.tire.save() };
  }

  restore(saved: Saved | undefined, where: string, config: CarConfig): void {
    loadFields(this, SAVED, saved, where);
    this.tire.load(asFields(saved, where)['tire'], `${where}.tire`);
    this.surface = config.surfaces[this.surfaceName] ?? config.surfaces['asphalt']!;
    this.groundBody = null;
    this.updateFade(config);
  }

  /** Brake and rolling resistance. Friction can stop the wheel but never reverse it. */
  applyFriction(rollingTorque: number, dt: number): void {
    const total = this.brakeTorque + rollingTorque;
    if (total <= 0) return;
    const before = this.spin;
    this.spin = towardsZero(before, (total * dt) / this.tireConfig.inertia);
    const torque = (Math.abs(before - this.spin) * this.tireConfig.inertia) / dt;
    this.brakeEnergy += (torque * this.brakeTorque * Math.abs(before + this.spin) * 0.5 * dt) / total;
  }

  updateBrakeHeat(config: CarConfig, speed: number, dt: number): void {
    const b = this.brake,
      ambient = config.simulation.ambientTemperature;
    const kelvin = this.brakeTemperature + 273.15,
      room = ambient + 273.15;
    const radiated = STEFAN_BOLTZMANN * b.radiatingArea * (kelvin ** 4 - room ** 4);
    const convected = (b.coolingAtRest + b.coolingPerSpeed * speed) * (this.brakeTemperature - ambient);
    const change = (this.brakeEnergy - (radiated + convected) * dt) / (b.discMass * b.specificHeat);
    // No amount of cooling takes the disc below the air around it.
    this.brakeTemperature = Math.max(Math.min(ambient, this.brakeTemperature), this.brakeTemperature + change);
    this.brakeEnergy = 0;
    const { lines } = config.brakes,
      cooling = lines.coolingAtRest + lines.coolingPerSpeed * speed;
    this.brakeLineTemperature = exchangeHeat(
      this.brakeLineTemperature,
      lines.heatCapacity,
      0,
      lines.discContact + cooling,
      lines.discContact * this.brakeTemperature + cooling * ambient,
      dt,
    );
    this.updateFade(config);
  }

  /** Fresh fluid is as cold as the air. */
  renewBrakeFluid(config: CarConfig): void {
    this.brakeLineTemperature = Math.min(this.brakeLineTemperature, config.simulation.ambientTemperature);
    this.updateFade(config);
  }

  private updateFade({ brakes: { fade, lines } }: CarConfig): void {
    this.brakeFade = fade.enabled ? Math.max(0, sampleCurve(fade.curve, this.brakeTemperature)) : 1;
    this.brakeLinePressure = fade.enabled ? clamp01(sampleCurve(lines.pressure, this.brakeLineTemperature)) : 1;
  }

  /** Anti-lock control: backs off when slip passes the peak, then feeds back in. */
  updateAbs(enabled: boolean, speed: number, dt: number): void {
    // Braking makes it negative, also when the car rolls backwards.
    const slipRatio = this.tire.slipRatio * (speed < 0 ? -1 : 1);
    if (!enabled || Math.abs(speed) < 2 || !this.grounded) {
      this.absRelease = 1;
      this.absSlip = slipRatio;
      return;
    }
    const rate = (slipRatio - this.absSlip) / dt;
    this.absSlip = slipRatio;
    // Looks ahead, or the wheel is long past the peak before the pressure is down.
    const error = 1 + (slipRatio + 0.02 * rate) / this.tireConfig.peakSlipRatio;
    // Changes in proportion to what is let through now. The steps then suit ice as well as dry asphalt.
    this.absRelease = clamp(this.absRelease * Math.exp(dt * Math.max(-40, error * (error < 0 ? 16 : 8))), 0.002, 1);
  }
}
