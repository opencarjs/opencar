import type { CarConfig } from '../config/index.js';
import { clamp, clamp01, DEG, lerp, RPM, sampleCurve, smoothstep } from '../physics/math.js';
import { noWater, soak } from '../physics/Rain.js';

/** What the car drives on. */
export interface Ground {
  /** A key of `config.surfaces`. */
  readonly surface: string;
  /** Depth of the water on it, in mm. */
  readonly water: number;
  /** How worn the tires are, which matters most in the wet: from 0 (new) to 1. */
  readonly wear: number;
}

/** What a car can do at one speed, in m/s^2 unless it says otherwise. */
interface Limits {
  /** Sideways, and what each axle could do if the other kept up. */
  readonly cornering: number;
  readonly front: number;
  readonly rear: number;
  /** Slowing down in a straight line, with the help of the air. */
  readonly braking: number;
  /** Speeding up at full throttle. Negative above top speed. */
  readonly driving: number;
  /** The same for tires that hold whatever the engine gives. */
  readonly power: number;
  /** What the driven tires can pass on. */
  readonly traction: number;
  /** Slowing down by itself, with no pedal pressed. */
  readonly coasting: number;
  /** How much of the tires floats on water, from 0 to 1. */
  readonly floating: number;
  /** Share of the brake pedal at which the first tires reach their limit. */
  readonly pedal: number;
}

/** Speeds are looked up in steps of this, in m/s, up to the fastest one. */
const STEP = 1,
  FASTEST = 140;
/** Share of the grip on paper that is there on a real road, with its bumps and with tires that are never all at their best. */
const SIDEWAYS = 0.97,
  LENGTHWISE = 0.92;

/** Grip, power and brakes of a car on some surface, worked out from its config. */
export class CarLimits {
  private readonly table: readonly Limits[];
  /** Deceleration of a full pedal if the tires held, in m/s^2. */
  readonly fullPedal: number;
  readonly gravity: number;
  /** Above this, in m/s, the tires float on the water and nobody can steer any more. */
  readonly floats: number;
  /** For each axle: its share of the weight, and how much grip on paper its tires lose to their share of that. */
  private readonly axles: readonly { readonly share: number; readonly sensitivity: number; readonly used: number }[];

  constructor(
    private readonly config: CarConfig,
    ground: Ground = { surface: 'asphalt', water: 0, wear: 0 },
  ) {
    const { brakes, tires, chassis } = config,
      { balance, front, rear } = brakes,
      both = front.maxTorque + rear.maxTorque;
    const frontForce = (2 * (balance === undefined ? front.maxTorque : both * balance)) / tires.front.radius,
      rearForce = (2 * (balance === undefined ? rear.maxTorque : both * (1 - balance))) / tires.rear.radius;
    this.fullPedal = (frontForce + rearForce) / chassis.mass;
    // Never 0, because it is divided by.
    this.gravity = Math.max(0.1, config.simulation.gravity);
    this.axles = (['front', 'rear'] as const).map((axle) => {
      const share = axle === 'front' ? chassis.frontWeight : 1 - chassis.frontWeight,
        { loadSensitivity: sensitivity, nominalLoad } = tires[axle];
      return { share, sensitivity, used: (sensitivity * share * chassis.mass * this.gravity) / 2 / nominalLoad };
    });
    this.table = Array.from({ length: FASTEST / STEP + 1 }, (_, i) =>
      work(config, ground, Math.max(0.5, i * STEP), frontForce, rearForce),
    );
    const afloat = this.table.findIndex((l) => l.floating > 0.25);
    this.floats = afloat < 0 ? Infinity : Math.max(5, (afloat - 1) * STEP);
  }

  /** Looks a limit up for any speed. */
  at(name: keyof Limits, speed: number): number {
    const at = clamp(Math.abs(speed) / STEP, 0, FASTEST / STEP),
      i = Math.min(Math.floor(at), FASTEST / STEP - 1);
    return lerp(this.table[i]![name], this.table[i + 1]![name], at - i);
  }

  /**
   * What the tires have to push to the left in a bend, in m/s^2. On a road that leans into it, the weight of the car
   * does a part of that, and on one that leans the other way the tires have to hold the weight as well.
   * @param curvature of the bend in 1/m, positive to the left
   * @param lean of the road in radians, positive to the left
   */
  push(curvature: number, speed: number, lean: number): number {
    return speed * speed * curvature * Math.cos(lean) - this.gravity * Math.sin(lean);
  }

  /** How hard the bend presses the car onto a road that leans, as a multiple of its weight. */
  press(curvature: number, speed: number, lean: number): number {
    return Math.max(0.1, Math.cos(lean) + (speed * speed * curvature * Math.sin(lean)) / this.gravity);
  }

  /** How much more grip there is under this much of the car's weight. Twice the weight gives less than twice the grip. */
  gain(press: number): number {
    const { axles } = this;
    let sum = 0;
    for (const { share, sensitivity, used } of axles)
      sum += (share * (1 + sensitivity - used * press)) / (1 + sensitivity - used);
    return press * clamp(sum, 0.5, 1.3);
  }

  /** Share of the grip in bends that is in use, from 0 to 1 and beyond. */
  used(curvature: number, speed: number, lean: number): number {
    return (
      Math.abs(this.push(curvature, speed, lean)) /
      Math.max(0.1, this.at('cornering', speed) * this.gain(this.press(curvature, speed, lean)))
    );
  }

  /**
   * How far to turn the front wheels for a bend, in radians. Tires only push sideways while they slip a little, and
   * those at the front and at the rear not by the same amount.
   * @param curvature of the bend in 1/m, positive to the left
   * @param lean of the road in radians, positive to the left
   */
  steering(curvature: number, speed: number, lean = 0): number {
    const { chassis, tires } = this.config,
      push = this.push(curvature, speed, lean),
      gain = this.gain(this.press(curvature, speed, lean)),
      slip = (axle: 'front' | 'rear'): number =>
        slipFor(Math.abs(push) / (this.at(axle, speed) * gain)) * tires[axle].peakSlipAngle * DEG;
    return Math.atan(chassis.wheelbase * curvature) + Math.sign(push) * (slip('front') - slip('rear'));
  }

  /** Whether the front wheels turn far enough at this speed for a bend. */
  canTurn(curvature: number, speed: number): boolean {
    return this.lock(speed) >= 1.15 * Math.atan(this.config.chassis.wheelbase * Math.abs(curvature));
  }

  /** The most the front wheels turn at this speed, in radians. */
  lock(speed: number): number {
    const { maxAngle, speedLimit } = this.config.steering;
    return maxAngle * DEG * clamp01(sampleCurve(speedLimit, Math.abs(speed)));
  }
}

/** Slip for a share of the grip, as a share of the slip at which it peaks. */
const slipFor = (use: number): number => {
  const u = Math.min(use, 0.97);
  return 0.35 * u + 0.65 * (1 - Math.sqrt(1 - u * u));
};

function work(
  config: CarConfig,
  { surface, water, wear }: Ground,
  speed: number,
  frontBrakes: number,
  rearBrakes: number,
): Limits {
  const { chassis: c, tires, aero, drivetrain, suspension, surfaces, assists, simulation } = config,
    ground = surfaces[surface] ?? surfaces['asphalt']!,
    { gravity } = simulation;
  const weight = c.mass * gravity,
    pressure = 0.5 * aero.airDensity * speed * speed,
    front = Math.max(0, weight * c.frontWeight + pressure * aero.downforceAreaFront),
    rear = Math.max(0, weight * (1 - c.frontWeight) + pressure * aero.downforceAreaRear);
  const wet = { front: noWater(), rear: noWater() };
  soak(wet.front, water, speed, front / 2, wear, tires.front, ground);
  soak(wet.rear, water, speed, rear / 2, wear, tires.rear, ground);
  const grip = (axle: 'front' | 'rear'): number => {
    const t = tires[axle].wear,
      bald = Math.max(ground.baldLoss, wet[axle].baldLoss) * clamp01(wear / t.baldAt) ** 2;
    return ground.grip * wet[axle].grip * sampleCurve(t.grip, wear) * (1 - bald);
  };
  const grips = { front: grip('front'), rear: grip('rear') };
  /** Most force of an axle that carries `load`, with `moved` of it shifted from one wheel to the other. */
  const hold = (axle: 'front' | 'rear', direction: 'lateralGrip' | 'longitudinalGrip', load: number, moved = 0) => {
    const t = tires[axle],
      shift = Math.min(moved, load / 2);
    return (
      (direction === 'lateralGrip' ? SIDEWAYS : LENGTHWISE) *
      t[direction] *
      grips[axle] *
      Math.max(
        0.3 * load,
        (1 + t.loadSensitivity) * load - (t.loadSensitivity / t.nominalLoad) * (load ** 2 / 2 + 2 * shift ** 2),
      )
    );
  };

  // Stiff springs and bars at one end take more of the lean, and its tires lose more grip to it.
  const stiffness = (axle: 'front' | 'rear', track: number): number =>
    (suspension[axle].springRate / 2 + suspension[axle].antiRollBar) * track * track;
  const stiff = stiffness('front', c.trackFront),
    share = stiff / (stiff + stiffness('rear', c.trackRear));
  let cornering = gravity * ground.grip,
    frontEnd = cornering,
    rearEnd = cornering;
  for (let i = 0; i < 6; i++) {
    const lean = c.mass * cornering * c.centerOfMassHeight;
    frontEnd = hold('front', 'lateralGrip', front, (share * lean) / c.trackFront) / (c.mass * c.frontWeight);
    rearEnd = hold('rear', 'lateralGrip', rear, ((1 - share) * lean) / c.trackRear) / (c.mass * (1 - c.frontWeight));
    cornering = Math.min(
      frontEnd,
      rearEnd,
      // Anything tall falls over before it slides.
      (0.85 * (front + rear) * Math.min(c.trackFront, c.trackRear)) / (2 * c.centerOfMassHeight * c.mass),
    );
  }

  const rolling =
      ((tires.front.rollingResistance + ground.rollingResistance) * front +
        (tires.rear.rollingResistance + ground.rollingResistance) * rear) /
      c.mass,
    drag = (pressure * aero.dragArea + 2 * (wet.front.drag + wet.rear.drag)) / c.mass + rolling;
  let braking = gravity * ground.grip,
    pedal = 1;
  for (let i = 0; i < 6; i++) {
    const moved = (c.mass * braking * c.centerOfMassHeight) / c.wheelbase,
      most = [
        hold('front', 'longitudinalGrip', front + Math.min(moved, rear)),
        hold('rear', 'longitudinalGrip', Math.max(0, rear - moved)),
      ] as const;
    const pedals = [most[0] / Math.max(1, frontBrakes), most[1] / Math.max(1, rearBrakes)] as const;
    pedal = Math.min(1, ...pedals);
    // With ABS, each axle gives all it has.
    braking =
      (assists.abs
        ? Math.min(frontBrakes, most[0]) + Math.min(rearBrakes, most[1])
        : pedal * (frontBrakes + rearBrakes)) / c.mass;
    if (assists.abs) pedal = Math.min(1, Math.max(...pedals));
  }

  const { force, drag: engineDrag } = engineForce(config, speed);
  let traction = gravity * ground.grip;
  const toFront = drivetrain.layout === 'fwd' ? 1 : drivetrain.layout === 'rwd' ? 0 : drivetrain.frontTorqueSplit;
  for (let i = 0; i < 6; i++) {
    const moved = (c.mass * traction * c.centerOfMassHeight) / c.wheelbase,
      most = [
        hold('front', 'longitudinalGrip', Math.max(0, front - moved)),
        hold('rear', 'longitudinalGrip', rear + Math.min(moved, front)),
      ] as const;
    traction =
      (drivetrain.layout === 'awd' && drivetrain.centerDifferential.type !== 'open'
        ? most[0] + most[1]
        : Math.min(toFront > 0 ? most[0] / toFront : Infinity, toFront < 1 ? most[1] / (1 - toFront) : Infinity)) /
      c.mass;
  }
  return {
    cornering,
    front: frontEnd,
    rear: rearEnd,
    braking: braking + drag,
    driving: Math.min(traction, force / c.mass) - drag,
    power: force / c.mass - drag,
    traction,
    coasting: drag + engineDrag / c.mass,
    floating: Math.max(wet.front.floating, wet.rear.floating),
    pedal,
  };
}

/** What full throttle gives at the wheels, in N, at these revs and with this much gearing down to the wheels. */
export function driveForce(
  { engine: e, transmission, drivetrain, tires }: CarConfig,
  rpm: number,
  ratio: number,
): number {
  const { turbo } = e,
    boost = turbo.enabled ? turbo.torqueGain * smoothstep(turbo.fullBoostRpm * 0.3, turbo.fullBoostRpm, rpm) : 0,
    { radius } = tires[drivetrain.layout === 'fwd' ? 'front' : 'rear'];
  return (sampleCurve(e.torqueCurve, rpm) * (1 + boost) * ratio * transmission.efficiency) / radius;
}

/** What the engine gives at the wheels in its best gear, in N, and what it takes with the throttle shut. */
function engineForce(config: CarConfig, speed: number): { readonly force: number; readonly drag: number } {
  const { engine: e, transmission: t, drivetrain, tires } = config,
    { radius } = tires[drivetrain.layout === 'fwd' ? 'front' : 'rear'];
  let force = 0,
    drag = 0;
  t.gears.forEach((gear, i) => {
    const ratio = gear * t.finalDrive,
      turns = ((speed / radius) * ratio) / RPM;
    if (turns > e.limiterRpm) return;
    // In first, the clutch slips until the wheels have caught up.
    const rpm = i === 0 ? Math.max(turns, Math.min(t.launchRpm, e.limiterRpm * 0.85) * 0.8) : turns,
      here = driveForce(config, rpm, ratio);
    if (rpm < e.idleRpm || here <= force) return;
    force = here;
    drag = ((e.frictionTorque + (e.frictionPer1000Rpm * turns) / 1000) * ratio) / radius;
  });
  return { force, drag };
}
