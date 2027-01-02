import { Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp, clamp01, DEG, ease, frameTime, lerp, sampleCurve, smoothstep } from '../physics/math.js';
import { waterAt } from '../physics/Rain.js';
import { CarLimits, driveForce } from './limits.js';
import type { RouteLine } from './line.js';
import { Route, type RouteSpot } from './Route.js';
import { speedProfile } from './speedProfile.js';
import { surveyAlong } from './survey.js';
import { Traffic } from './Traffic.js';

/** A `Car`, or a `CarSimulation` on its own. */
export type DrivenCar = CarSimulation | { readonly simulation: CarSimulation };
/** Something to go after: another car, or anything else that has a position in the world. */
export type DriverTarget = DrivenCar | { readonly position: Vector3 };

export interface AutoDriverOptions {
  /** From 0, a careful driver on a public road, to 1, who uses nearly all that the car can do. Defaults to 0.8. */
  readonly skill?: number;
  /** Speed limit in m/s. None by default. */
  readonly maxSpeed?: number;
  /**
   * Stays this many metres to the left of the middle instead of taking the racing line. For traffic that drives on
   * the right, give a negative number.
   */
  readonly lane?: number;
  /** Whether it passes slower cars or waits behind them. By default it does unless it has a `lane`. */
  readonly overtakes?: boolean;
  /** Metres to leave between itself and a target that it goes after. 0 rams it. Defaults to 3. */
  readonly gap?: number;
}

/** What the driver has decided to do. */
interface Plan {
  /** Where to steer, in the world. */
  readonly aim: Vector3;
  /** Speed to have now, in m/s. */
  speed: number;
  /** How that changes from here on, in m/s^2. */
  gain: number;
  /** How much it minds to stand still, from 0 (waits on purpose) to 1. */
  hurry: number;
}

/** How fast a route can be driven, in m/s at each of its points. */
interface Profiles {
  readonly line: RouteLine;
  readonly skill: number;
  /** On that line. */
  readonly best: readonly number[];
  /** To the right of the middle and to the left of it, for a car that has to go around another one. */
  readonly lanes: readonly [right: readonly number[], left: readonly number[]];
}
/** How far from the middle those are, in metres. */
const LANE = 2.4;

/** Metres between the side of the car and the edge of the road on the racing line. */
const MARGIN = 0.45;
/** How much further ahead it aims where the tires need longer to answer: when fast, and on slippery ground. */
const SETTLING = 0.06;
/** How strongly it steers against turning too much or too little. Without it, cars weave at high speed. */
const COMPOSURE = 1.1;
/** Seconds that a car stands where it should not before its driver backs out. */
const PATIENCE = 1.3;
/** Seconds on its side or roof before it is put back on its wheels. */
const DIZZY = 2;
/** Seconds on other ground before the driver believes it. A wheel on the grass is not a new road. */
const SETTLE = 0.3;
/** A car that wants to go slower than this, in m/s, may as well stand. */
const SLOW = 1.5;
/** Metres to the side at which it lets a target go by. */
const ASIDE = 3.5;
/** Speed for turning round, in m/s. */
const TURNING = 5;
/** Metres from the end of an open route at which the car may stand. */
const ARRIVED = 4;

/**
 * Drives a car along a route, or after a target. Give it the other cars, and it passes them or keeps its distance.
 * It only works the pedals and the wheel, so the car needs an automatic gearbox, and `assists.autoReverse` to get
 * out of a corner. The same inputs give the same drive.
 *
 * ```ts
 * const driver = new AutoDriver(car, route, { skill: 0.9 });
 * // Every frame, before the update of the car or its group:
 * driver.update(dt, otherCars);
 * ```
 */
export class AutoDriver {
  /** What it drives along or after. Change it at any time. `null` parks the car. */
  goal: Route | DriverTarget | null;
  skill: number;
  maxSpeed: number;
  /** See {@link AutoDriverOptions.lane}. `null` takes the racing line. */
  lane: number | null;
  overtakes: boolean;
  gap: number;

  private readonly car: CarSimulation;
  private readonly traffic: Traffic;
  private spot: RouteSpot | null = null;
  private route: Route | null = null;
  private covered = 0;
  private done = false;

  private config: CarConfig | null = null;
  /** Of the car as it is now. */
  private limits!: CarLimits;
  /** The road as the driver knows it: what it is made of, the rain on it, and water that is there without any rain. */
  private surface = 'asphalt';
  private settled = false;
  private sinceSurface = 0;
  private readonly rain = { water: 0, puddles: 0 };
  private flood = 0;
  private extraWater = 0;
  private wear = 0;
  /** Limits by depth of water. There are only as many as `DEPTHS`. */
  private readonly byDepth = new Map<number, CarLimits>();
  private profiles: Profiles | null = null;

  /** Seconds it has been stuck, and has been lying on its side or roof. */
  private stuck = 0;
  private fallen = 0;
  /** Backing out: seconds left, and how often in a row. */
  private backing = 0;
  private attempts = 0;
  private rolling = 0;
  /** Metres to the left of the middle where it tries to get around something, and how far along the route. */
  private detour = 0;
  private detourUntil = 0;
  /** How much of the pedals it uses after wheels have slipped, 0 to 1. */
  private throttleGrip = 1;
  private brakeGrip = 1;
  private lastTarget: Vector3 | null = null;
  private readonly targetVelocity = new Vector3();

  /** Seen from the car, level with its floor. */
  private readonly forward = new Vector3();
  private readonly left = new Vector3();
  private along = 0;
  private across = 0;
  private yawRate = 0;
  private readonly aim = new Vector3();
  private readonly to = new Vector3();
  /** Where the aim is, seen from the rear axle: metres away, radians to the left, and how much an arc to it bends. */
  private reach = 0;
  private angle = 0;
  private bend = 0;
  /** How far the ground under it leans, in radians. Positive leans to the left. */
  private lean = 0;

  constructor(car: DrivenCar, goal: Route | DriverTarget | null, options: AutoDriverOptions = {}) {
    for (const [name, value] of Object.entries(options))
      if (Number.isNaN(value)) throw new TypeError(`\`${name}\` must be a number`);
    this.car = simulationOf(car);
    this.traffic = new Traffic(this.car);
    this.goal = goal;
    this.skill = options.skill ?? 0.8;
    this.maxSpeed = options.maxSpeed ?? Infinity;
    this.lane = options.lane ?? null;
    this.overtakes = options.overtakes ?? options.lane === undefined;
    this.gap = options.gap ?? 3;
  }

  /** Metres along the route, from 0 to its length. */
  get distance(): number {
    return this.spot?.distance ?? 0;
  }
  /** Metres made along the route since the driver began with it, over all laps. */
  get travelled(): number {
    return this.covered;
  }
  /** Whether the car stands at the end of an open route. */
  get arrived(): boolean {
    return this.done;
  }
  /** Whether it is on its way back out of where it got stuck. */
  get backingOut(): boolean {
    return this.backing > 0;
  }

  /** Forgets where it was and what it was up to. Call it after you put the car somewhere else. */
  reset(): void {
    this.spot = this.route = this.lastTarget = null;
    this.covered = this.stuck = this.fallen = this.backing = this.attempts = this.rolling = this.detour = 0;
    this.done = this.settled = false;
    this.throttleGrip = this.brakeGrip = 1;
    this.traffic.forget();
  }

  /**
   * Works the pedals and the wheel for the next moment. Call it once per frame, before the car's own update.
   * @param others Cars to look out for. Its own may be among them.
   */
  update(dt: number, others: Iterable<DrivenCar> = []): void {
    const { input } = this.car,
      time = frameTime(dt, 1);
    input.throttle = input.brake = input.steer = input.handbrake = 0;
    this.feel(time);
    const { goal } = this;
    if (!goal) {
      this.halt();
      return;
    }
    if (this.liesOver(time)) return;
    const plan = goal instanceof Route ? this.follow(goal, others, time) : this.chase(goal, others, time);
    if (this.done) {
      this.halt();
      return;
    }
    this.steer(plan.aim);
    if (this.backOut(plan, time)) return;
    // With the goal behind it, it turns as tightly as a car can.
    if (Math.abs(this.angle) > Math.PI / 2) plan.speed = Math.min(plan.speed, TURNING);
    // Nobody can go round a bend faster than the tires hold, wherever it leads.
    const most = this.fastest(1.35);
    if (plan.speed > most) {
      plan.speed = most;
      plan.gain = Math.min(0, plan.gain);
    }
    this.pedal(plan, time);
  }

  /** Speed at which the bend that it drives takes this multiple of the grip, in m/s. */
  private fastest(share: number): number {
    const { limits, along, bend, lean } = this,
      // Positive if the road leans into the bend.
      helps = Math.tan(lean * Math.sign(bend)),
      grip = (share * limits.at('cornering', along)) / limits.gravity,
      left = 1 - grip * helps;
    // On a steep bank, more speed presses the car on so hard that it never slides.
    if (left <= 0.05) return Infinity;
    return Math.sqrt((limits.gravity * Math.max(0.02, grip + helps)) / left / Math.max(1e-4, Math.abs(bend)));
  }

  /** Takes in how the car moves, what it stands on, and whether it was changed. */
  private feel(time: number): void {
    const { car } = this,
      { body, wheels } = car;
    this.forward.set(0, 0, 1).applyQuaternion(body.quaternion);
    this.left.set(1, 0, 0).applyQuaternion(body.quaternion);
    this.along = body.velocity.dot(this.forward);
    this.across = body.velocity.dot(this.left);
    this.yawRate = body.angularVelocity.y;
    const ground = this.to.set(0, 0, 0);
    for (const w of wheels) if (w.grounded) ground.add(w.contactNormal);
    if (ground.lengthSq() > 0) {
      const { x, z } = this.forward,
        lean = Math.asin(clamp((ground.x * z - ground.z * x) / (ground.length() * (Math.hypot(x, z) || 1)), -1, 1));
      this.lean += (lean - this.lean) * ease(time, 0.1);
    }

    const [first] = wheels;
    const same = wheels.every((w) => w.grounded && w.surfaceName === first.surfaceName);
    this.sinceSurface = same && first.surfaceName !== this.surface ? this.sinceSurface + time : 0;
    let changed = this.config !== car.config;
    if (this.sinceSurface > SETTLE || (same && !this.settled && first.surfaceName !== this.surface)) {
      this.surface = first.surfaceName;
      changed = true;
    }
    this.settled ||= same;

    const { rain } = car.state.getState(),
      water = depthOf(rain.water),
      puddles = depthOf(rain.puddles);
    // A ford or a wet corner, or a world with a weather of its own. Nobody trusts the road again at once.
    let more = 0;
    for (const w of wheels)
      if (w.grounded) more += (w.waterDepth - waterAt(rain, w.contactPoint.x, w.contactPoint.z)) / 4;
    this.flood += (Math.max(0, more) - this.flood) * ease(time, more > this.flood ? 0.2 : 4);
    const flood = this.flood < 0.03 ? 0 : depthOf(this.flood),
      wear = Math.ceil(Math.max(...wheels.map((w) => w.tire.wear)) * 10) / 10;
    changed ||= water !== this.rain.water || puddles !== this.rain.puddles;
    changed ||= flood !== this.extraWater || wear !== this.wear;
    if (changed) {
      this.config = car.config;
      Object.assign(this.rain, { water, puddles });
      this.extraWater = flood;
      this.wear = wear;
      this.byDepth.clear();
      this.profiles = null;
    }
    this.limits = this.limitsIn(Math.max(...wheels.map((w) => w.waterDepth)));
  }

  /** What the car can do in water of this depth, in mm. */
  private limitsIn(depth: number): CarLimits {
    const water = depthOf(depth);
    let limits = this.byDepth.get(water);
    if (!limits)
      this.byDepth.set(
        water,
        (limits = new CarLimits(this.car.config, { surface: this.surface, water, wear: this.wear })),
      );
    return limits;
  }

  /** The same for each point of a line, as the driver sees the puddles there. */
  private limitsAlong(route: Route, line: RouteLine): readonly CarLimits[] {
    const { rain, extraWater } = this,
      half = this.car.config.chassis.trackFront / 2;
    return line.points.map(({ x, z }, i) => {
      const { x: dx, z: dz } = route.lefts[i]!;
      let depth = rain.water;
      if (rain.puddles > 0)
        for (const side of [-half, 0, half]) depth = Math.max(depth, waterAt(rain, x + dx * side, z + dz * side));
      return this.limitsIn(depth + extraWater);
    });
  }

  private halt(): void {
    // The brake pedal would put an automatic into reverse.
    if (Math.abs(this.along) > 1.5) this.car.input.brake = 0.5;
    else this.car.input.handbrake = 1;
  }

  private liesOver(time: number): boolean {
    if (this.car.state.getState().attitude === 'upright') {
      this.fallen = 0;
      return false;
    }
    this.fallen += time;
    if (this.fallen > DIZZY && this.car.body.velocity.length() < 2) {
      this.fallen = 0;
      this.car.recover();
    }
    return true;
  }

  private follow(route: Route, others: Iterable<DrivenCar>, time: number): Plan {
    const { car, along } = this,
      { position } = car.body;
    if (this.route !== route) {
      this.reset();
      this.route = route;
    }
    const before = this.spot,
      spot = route.nearest(position, before?.distance);
    if (before) this.covered += route.between(before.distance, spot.distance);
    this.spot = spot;

    const line = this.lane === null ? route.racingLine(car.config.chassis.width / 2 + MARGIN) : route.lane(this.lane);
    const { best, lanes } = this.speeds(route, line),
      speed = Math.max(0, along),
      beside = (distance: number, left: number): number =>
        lerp(route.read(lanes[0], distance), route.read(lanes[1], distance), clamp01(0.5 + left / (2 * LANE)));
    const sharpest = Math.max(
        ...[0, 0.5, 1].map((t) => Math.abs(route.read(line.curvature, spot.distance + speed * t))),
      ),
      used = clamp01(this.limits.used(Math.sign(this.bend) * sharpest, speed, this.lean));
    const way = this.traffic.judge(
      {
        route,
        spot,
        speed,
        offsetAt: (distance) => route.read(line.offsets, distance),
        bestAt: (distance) => route.read(best, distance),
        paceAt: (distance, left) => Math.min(this.maxSpeed, beside(distance, left)),
        braking: this.braking * this.limits.at('braking', speed),
        spare: Math.sqrt(1 - used * used),
        headway: this.overtakes ? 0.05 : 1.2,
        overtakes: this.overtakes,
      },
      simulationsOf(others),
      time,
    );

    const reach = spot.distance + 3 + speed * 0.33 + (SETTLING * speed * speed) / this.limits.at('cornering', speed),
      wanted = route.read(line.offsets, reach);
    let offset = clamp(wanted, way.low, way.high);
    if (this.detour !== 0) {
      if (route.between(spot.distance, this.detourUntil) < 0) this.detour = 0;
      else {
        const room = Math.max(0, route.read(route.widths, reach) / 2 - car.config.chassis.width / 2);
        offset = clamp(this.detour, -room, room);
      }
    }
    const aim = route.place(reach, offset, this.aim);
    // Past the end of an open route it goes straight on.
    if (!route.closed && reach > route.length) {
      const end = route.heading(route.length);
      aim.x += Math.sin(end) * (reach - route.length);
      aim.z += Math.cos(end) * (reach - route.length);
    }

    const off = Math.max(Math.abs(spot.offset - route.read(line.offsets, spot.distance)), Math.abs(offset - wanted)),
      share = smoothstep(0.5, 1.5, off);
    const pace = (distance: number): number =>
      Math.min(this.maxSpeed, lerp(route.read(best, distance), beside(distance, offset), share));
    const step = 3 + speed * 0.15,
      now = pace(spot.distance),
      next = pace(spot.distance + step);
    const plan: Plan = { aim, speed: now, gain: (next * next - now * now) / (2 * step), hurry: 1 };
    plan.speed *= Math.sqrt(this.condition());
    if (this.detour !== 0) plan.speed = Math.min(plan.speed, TURNING);
    if (way.speed < plan.speed) {
      plan.speed = way.speed;
      plan.gain = way.gain;
      // Behind a car that has come to a stop, it backs out in the end if it likes to pass.
      if (way.speed < SLOW) plan.hurry = this.overtakes ? 0.3 : 0;
    }
    if (this.maxSpeed < SLOW) plan.hurry = 0;
    if (!route.closed) {
      const left = route.length - spot.distance,
        slowing = 0.7 * this.braking * this.limits.at('braking', speed),
        most = Math.sqrt(2 * slowing * Math.max(0, left - 1));
      if (most < plan.speed) Object.assign(plan, { speed: most, gain: -slowing });
      this.done = left < ARRIVED && (this.done || speed < 1);
    }
    return plan;
  }

  private get ability(): number {
    return clamp01(this.skill);
  }
  /** Share of the grip and of the brakes that it dares to use. */
  private get cornering(): number {
    return lerp(0.45, 0.97, this.ability);
  }
  private get braking(): number {
    return lerp(0.35, 0.93, this.ability);
  }

  /** How fast each point of the route can be driven. Worked out again when something changes. */
  private speeds(route: Route, line: RouteLine): Profiles {
    const { skill, cornering, braking } = this;
    if (!this.profiles || this.profiles.line !== line || this.profiles.skill !== skill) {
      const along = (way: RouteLine): number[] =>
        speedProfile(route, way, this.limitsAlong(route, way), {
          cornering,
          braking,
          survey: surveyAlong(route, way, this.car.world),
        });
      const best = along(line),
        // Nobody is faster beside the best line, even if that is a little slower here to be faster there.
        beside = (left: number): number[] => along(route.lane(left)).map((v, i) => Math.min(v, best[i]!));
      this.profiles = { line, skill, best, lanes: [beside(-LANE), beside(LANE)] };
    }
    return this.profiles;
  }

  /** How good the tires and brakes still are, from 1 downwards. Wear is already part of the limits. */
  private condition(): number {
    const { wheels, config } = this.car;
    let worst = 1;
    for (const axle of [0, 2] as const) {
      let grip = 0;
      for (const { tire, tireConfig: c } of [wheels[axle], wheels[axle + 1]!])
        grip +=
          (lerp(lerp(c.blowout.grip, 1, tire.pressure), c.blowout.rimGrip, tire.bare) *
            tire.coat.grip *
            (c.thermal.enabled ? sampleCurve(c.thermal.grip, tire.temperature) : 1)) /
          2;
      worst = Math.min(worst, grip);
    }
    const brakes = wheels.reduce((sum, w) => sum + (w.brakeFade * w.brakeLinePressure) / 4, 0);
    const needed = this.braking * this.limits.at('braking', this.along);
    return config.brakes.fade.enabled ? Math.min(worst, (this.limits.fullPedal * brakes) / Math.max(1, needed)) : worst;
  }

  private chase(target: DriverTarget, others: Iterable<DrivenCar>, time: number): Plan {
    const { car, along } = this,
      prey = 'simulation' in target ? target.simulation : target,
      hunted = isSimulation(prey) ? prey : null;
    const position = hunted ? hunted.body.position : prey.position,
      velocity = this.targetVelocity;
    if (hunted) velocity.copy(hunted.body.velocity);
    else if (this.lastTarget && time > 0) {
      // Averaged, because it may jump from frame to frame.
      const moved = this.to.copy(position).sub(this.lastTarget).divideScalar(time);
      velocity.lerp(moved.clampLength(0, 100), ease(time, 0.15));
    } else if (!this.lastTarget) velocity.set(0, 0, 0);
    this.lastTarget = (this.lastTarget ?? new Vector3()).copy(position);
    this.route = this.spot = null;

    const to = this.to.copy(position).sub(car.body.position),
      away = to.length(),
      speed = Math.max(0, along),
      space = (car.config.chassis.length + (hunted?.config.chassis.length ?? 0)) / 2 + this.gap;
    // Goes for where it will be, not where it is.
    const lead = Math.min(1.5, away / Math.max(10, speed)),
      aim = this.aim.copy(position).addScaledVector(velocity, lead);
    const room = away - space,
      theirs = Math.max(0, velocity.dot(to) / Math.max(1, away)),
      braking = 0.5 * this.braking * this.limits.at('braking', speed);
    const plan: Plan = {
      aim,
      speed: room > 0 ? Math.sqrt(theirs * theirs + 2 * braking * room) : Math.max(0, theirs + room),
      gain: 0,
      hurry: 1,
    };
    if (this.gap <= 0) plan.speed = Infinity;
    else if (velocity.length() > 3) this.fallIn(plan, position, velocity, space);
    for (const other of simulationsOf(others)) if (other !== car && other !== hunted) this.avoid(other, plan, braking);
    plan.speed = Math.min(plan.speed, this.maxSpeed);
    if (plan.speed < SLOW) plan.hurry = 0;
    return plan;
  }

  /** Comes up behind a target that moves, and lets it go by after having cut its corner. */
  private fallIn(plan: Plan, position: Vector3, velocity: Vector3, space: number): void {
    const theirs = velocity.length(),
      x = velocity.x / theirs,
      z = velocity.z / theirs,
      dx = this.car.body.position.x - position.x,
      dz = this.car.body.position.z - position.z,
      ahead = dx * x + dz * z,
      left = dx * z - dz * x;
    const facing = this.forward.x * x + this.forward.z * z;
    if (ahead > -space / 2 && ahead < 15 + theirs * 1.5 && Math.abs(left) < 12 && Math.abs(facing) > 0.3) {
      // Right in front of it or beside it, or coming towards it. Keeps out of its way, and a bit slower.
      const along = ahead + Math.sign(facing) * (10 + this.along * 0.4),
        beside = left < 0 ? Math.min(left, -ASIDE) : Math.max(left, ASIDE);
      plan.aim.set(position.x + x * along + z * beside, position.y, position.z + z * along - x * beside);
      plan.speed = Math.min(plan.speed, facing > 0 ? theirs * 0.7 : 8);
    } else {
      plan.aim.x -= x * space;
      plan.aim.z -= z * space;
    }
  }

  /** Steers around another car on the way to a target, and does not run into it. */
  private avoid(other: CarSimulation, plan: Plan, braking: number): void {
    const { chassis: mine } = this.car.config,
      { chassis: theirs } = other.config;
    const to = this.to.copy(other.body.position).sub(this.car.body.position),
      ahead = to.dot(this.forward),
      side = to.dot(this.left),
      gap = Math.abs(ahead) - (mine.length + theirs.length) / 2,
      wide = (mine.width + theirs.width) / 2 + 0.5;
    const closing = this.along - other.body.velocity.dot(this.forward);
    if (gap < 0.5) {
      // Side by side on the way to the same place. Each makes some room.
      const near = wide + 1.5 - Math.abs(side);
      if (near > 0) plan.aim.addScaledVector(this.left, side > 0 ? -2 * near : 2 * near);
      return;
    }
    if (ahead < 0 || gap > 4 + Math.max(0, closing) * 2 || Math.abs(side) > wide) return;
    plan.aim.addScaledVector(this.left, side > 0 ? side - wide - 1 : side + wide + 1);
    if (Math.abs(side) > wide - 0.3) return;
    const theirSpeed = Math.max(0, this.along - closing);
    plan.speed = Math.min(
      plan.speed,
      gap > 2 ? Math.sqrt(theirSpeed ** 2 + 2 * braking * (gap - 2)) : Math.max(0, theirSpeed + gap - 2),
    );
  }

  /** Turns the wheel so that the rear axle runs through a place, on an arc that starts the way it moves now. */
  private steer(aim: Vector3): void {
    const { car, along, across, yawRate, forward, left, limits } = this,
      { chassis, tires } = car.config;
    // From the middle of the mass to the axles.
    const rear = chassis.wheelbase * chassis.frontWeight,
      front = chassis.wheelbase - rear;
    const to = this.to.copy(aim).sub(car.body.position).addScaledVector(forward, rear);
    this.reach = Math.hypot(to.dot(forward), to.dot(left));
    this.angle = Math.atan2(to.dot(left), to.dot(forward));
    const moving = Math.max(0, along);
    /** Angle between where the rear axle points and where it goes. */
    const course = moving > 3 ? Math.atan2(across - yawRate * rear, moving) : 0,
      bend = (2 * Math.sin(clamp(this.angle - course, -Math.PI / 2, Math.PI / 2))) / Math.max(1, this.reach);
    this.bend = bend;
    let wheel = limits.steering(bend, moving, this.lean);
    // What the car does not do by itself, and what it does too much of.
    if (moving > 5) wheel += ((bend * moving - yawRate) * chassis.wheelbase * COMPOSURE) / moving;
    if (moving > 8) {
      // More lock than the front tires can use only makes them slide.
      const going = Math.atan2(across + yawRate * front, moving),
        most = tires.front.peakSlipAngle * DEG * 1.05;
      wheel = clamp(wheel, going - most, going + most);
    }
    this.turn(wheel);
  }

  /** Turns the front wheels to an angle in radians, whatever the steering makes of its input. */
  private turn(wheel: number): void {
    const { car, along, across } = this,
      { maxAngle, curve } = car.config.steering;
    let most = this.limits.lock(along);
    // The car gives more lock to catch a slide, as `CarSimulation` does.
    if (along > 3) {
      const slide = Math.atan2(across, along);
      if (slide * wheel > 0) most = clamp(Math.abs(slide) + 0.12, most, maxAngle * DEG);
    }
    const share = clamp01(Math.abs(wheel) / Math.max(1e-3, most));
    car.input.steer = -Math.sign(wheel) * inputFor(curve, share);
  }

  /** Backs out if the car does not move although it should. Returns whether it is doing that. */
  private backOut(plan: Plan, time: number): boolean {
    const { car, along, spot, angle } = this,
      { input } = car;
    if (this.backing > 0) {
      this.backing -= time;
      // Something is behind it as well.
      this.stuck = along > -0.3 ? this.stuck + time : 0;
      if (this.stuck > 1) this.backing = 0;
      if (this.backing <= 0) {
        this.stuck = 0;
        return false;
      }
      input.brake = along > -5 ? 0.6 : 0;
      // Going backwards, the nose swings the other way.
      input.steer = clamp(angle * 3, -1, 1);
      return true;
    }
    this.stuck = Math.max(0, this.stuck + time * (Math.abs(along) < 0.5 ? plan.hurry : -1));
    // Only a while of driving shows that it is free.
    this.rolling = along > 3 ? this.rolling + time : 0;
    if (this.rolling > 3) this.attempts = 0;
    if (!car.config.assists.autoReverse) return false;
    // Nobody can steer to a place inside the circle that the car turns in.
    const { wheelbase } = car.config.chassis,
      circle = (2 * wheelbase) / Math.tan(this.limits.lock(0)),
      tooClose = !(this.goal instanceof Route) && along < 4 && this.reach < circle * Math.abs(Math.sin(angle));
    if (this.stuck < PATIENCE && !(tooClose && plan.hurry > 0)) return false;
    this.stuck = 0;
    this.attempts++;
    this.backing = Math.min(4, 1.2 + 0.6 * this.attempts);
    // Whatever stands in the way is still there. Tries to get around it, further out each time, left and right in turn.
    if (spot && this.attempts > 1) {
      this.detour = (this.attempts % 2 === 0 ? 1 : -1) * (Math.sign(spot.offset) || 1) * (1.5 + this.attempts);
      this.detourUntil = spot.distance + 15;
    }
    return true;
  }

  /** What full throttle gives right now, in m/s^2. An automatic is not always in its best gear. */
  private power(speed: number): number {
    const { drivetrain, config } = this.car,
      ratio = Math.abs(drivetrain.ratio());
    // While the clutch slips, the revs say little.
    return ratio === 0 || speed < 5
      ? Math.max(0, this.limits.at('power', speed))
      : driveForce(config, drivetrain.rpm, ratio) / config.chassis.mass;
  }

  private pedal(plan: Plan, time: number): void {
    const { car, along, limits, forward } = this,
      { input, wheels, drivetrain, config } = car;
    const missing = plan.speed - along,
      near = clamp01(1.5 - Math.abs(missing) / 2);
    const wanted = plan.gain * near + missing * 2.5 + limits.gravity * forward.y;
    const used = clamp(limits.used(this.yawRate / Math.max(1, Math.abs(along)), along, this.lean), 0, 0.98),
      spare = Math.sqrt(1 - used * used);
    let slip = 0,
      locked = 0;
    for (const w of wheels) {
      if (!w.grounded) continue;
      if (drivetrain.isDriven(w)) slip = Math.max(slip, w.tire.slip);
      // Front tires that brake cannot steer.
      const sliding = w.axle === 'front' && used > 0.4 ? w.tire.slip / 1.15 : 0;
      locked = Math.max(locked, sliding, config.assists.abs ? 0 : -w.tire.slipRatio / w.tireConfig.peakSlipRatio / 1.1);
    }
    // Driven tires at their limit also let the tail go. The faster the car, the more that matters.
    const most = lerp(1.1, 0.75, smoothstep(12, 28, along));
    this.throttleGrip = clamp(this.throttleGrip + (slip > most ? -4 * (slip - most) - 0.5 : 2) * time, 0.25, 1);
    this.brakeGrip = clamp(this.brakeGrip + (locked > 1 ? -6 : 3) * time, 0.3, 1);

    const coasting = limits.at('coasting', along);
    if (wanted > -coasting) {
      const power = this.power(along) + coasting,
        full = config.assists.tractionControl
          ? 1
          : (limits.at('traction', along) * Math.max(0.15, spare)) / Math.max(0.1, power);
      input.throttle = clamp(
        Math.min((wanted + coasting) / Math.max(0.1, power), full, lerp(0.6, 1, this.ability)) * this.throttleGrip,
        0,
        1,
      );
      if (along < 8 && missing > 2)
        // Too little never gets the clutch to bite.
        input.throttle = Math.max(input.throttle, 0.55 * (1 - along / 8) * this.throttleGrip);
      if (plan.speed < 0.3) input.throttle = 0;
      // Holds the car on a slope while it waits.
      if (plan.speed < 0.3 && along < 0.6) input.handbrake = 1;
    } else if (along > 0.6)
      input.brake = clamp01(
        Math.min((-wanted - coasting) / limits.fullPedal, limits.at('pedal', along) * Math.max(0.3, spare)) *
          this.brakeGrip,
      );
    else input.handbrake = 1;
  }
}

/** Depths of water that a driver tells apart, in mm. */
const DEPTHS = [0, 0.05, 0.1, 0.2, 0.35, 1, 1.25, 1.5, 2, 2.5, 4, 8, 20, 100] as const;
/** Rounds up, to be on the safe side. */
const depthOf = (water: number): number => DEPTHS.find((depth) => depth >= water - 1e-9) ?? 100;

/** How far to push the stick for a share of the lock. Goes up the curve until it gets there. */
function inputFor(curve: readonly (readonly [number, number])[], share: number): number {
  let [x, y] = curve[0]!;
  if (share <= y) return share <= 0 ? 0 : clamp01(x);
  for (const [nextX, nextY] of curve) {
    if (nextY >= share && nextY > y) return clamp01(lerp(x, nextX, (share - y) / (nextY - y)));
    [x, y] = [nextX, nextY];
  }
  return 1;
}

const isSimulation = (target: CarSimulation | { readonly position: Vector3 }): target is CarSimulation =>
  'drivetrain' in target;
const simulationOf = (car: DrivenCar): CarSimulation => ('simulation' in car ? car.simulation : car);

function* simulationsOf(cars: Iterable<DrivenCar>): Generator<CarSimulation> {
  for (const car of cars) yield simulationOf(car);
}
