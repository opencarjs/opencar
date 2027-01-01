import { Vector3 } from 'three';

import type { Car } from './Car.js';
import { CarHull } from './physics/CarHull.js';
import type { CarSimulation } from './physics/CarSimulation.js';
import { clamp01, frameTime } from './physics/math.js';

export interface CarGroupOptions {
  /**
   * Works out how deep each car is in the draft of the one ahead, and tells it. Leave it off to
   * send `draft` yourself.
   */
  readonly draft?: boolean;
}

/** Metres behind a car in which its draft can be felt, and how far to the side. */
const DRAFT_LENGTH = 35,
  DRAFT_WIDTH = 2;

/** Physics of several cars that can hit each other, without graphics or sound. See {@link CarGroup}. */
export class SimulationGroup {
  private readonly hulls = new Map<CarSimulation, CarHull>();
  private accumulator = 0;
  private readonly apart = new Vector3();

  constructor(
    cars: Iterable<CarSimulation> = [],
    private readonly options: CarGroupOptions = {},
  ) {
    for (const car of cars) this.add(car);
  }

  add(car: CarSimulation): void {
    if (!this.hulls.has(car)) this.hulls.set(car, new CarHull(car));
  }

  remove(car: CarSimulation): void {
    if (!this.hulls.delete(car)) return;
    car.surroundings.near = [];
    // Nobody would tell it that the car ahead is gone.
    if (this.options.draft) car.emit('draft', { strength: 0 });
  }

  /** Advances all cars by a variable frame time using fixed steps, then interpolates their poses. */
  advance(dt: number): void {
    const cars = [...this.hulls.keys()];
    if (cars.length === 0) return;
    const step = 1 / Math.max(...cars.map((car) => car.config.simulation.rate)),
      longest = Math.min(...cars.map((car) => car.config.simulation.maxFrameTime));
    const errors: unknown[] = [];
    this.accumulator += frameTime(dt, longest);
    while (this.accumulator >= step) {
      this.accumulator -= step;
      for (const car of cars) car.remember();
      try {
        this.step(step);
      } catch (error) {
        errors.push(error);
      }
    }
    for (const car of cars) car.interpolate(this.accumulator / step);
    if (this.options.draft) this.shareDraft([...this.hulls.keys()]);
    if (errors.length > 0) throw errors[0];
  }

  /**
   * One fixed step for all cars. They take each part of it together, so that none of them ever sees
   * another where it will be a moment later. Cars driving nose to tail would touch otherwise.
   */
  step(dt: number): void {
    const hulls = [...this.hulls.values()];
    for (const hull of hulls) {
      hull.car.locate();
      hull.update();
    }
    for (const { car } of hulls) {
      const reach = reachOf(car) + 0.5;
      car.surroundings.near = hulls.filter(
        (other) =>
          other.car !== car && car.body.position.distanceTo(other.car.body.position) < reach + reachOf(other.car),
      );
    }
    const errors: unknown[] = [];
    const attempt = <T>(run: () => T): T | null => {
      try {
        return run();
      } catch (error) {
        // A broken listener or part of one car must not keep the others from moving.
        errors.push(error);
        return null;
      }
    };
    for (const { car } of hulls) attempt(() => car.push(dt));
    for (const { car } of hulls) car.body.integrateVelocity(dt);
    for (const { car } of hulls) attempt(() => car.stop(dt));
    const hits = hulls.map(({ car }) => ({ car, hit: attempt(() => car.move(dt)) }));
    for (const { car, hit } of hits) {
      if (!hit) continue;
      const other = hulls.find((h) => (h.car.owner ?? h.car) === hit.object)?.car;
      // Only one of them may have noticed, if a corner met the middle of a door.
      if (!other || hits.some((h) => h.car === other && h.hit)) continue;
      const mirrored = { ...hit, normal: hit.normal.clone().negate(), object: car.owner ?? car };
      attempt(() => {
        other.takeHit(mirrored);
      });
    }
    if (errors.length > 0) throw errors[0];
  }

  private shareDraft(cars: readonly CarSimulation[]): void {
    for (const car of cars) {
      let strength = 0;
      for (const ahead of cars) {
        if (ahead === car || ahead.forwardSpeed < 8) continue;
        // Seen from the car ahead: z is negative behind it.
        const at = this.apart.copy(car.position).sub(ahead.position).applyQuaternion(ahead.quaternion.clone().invert());
        const gap = -at.z - (ahead.config.chassis.length + car.config.chassis.length) / 2;
        if (gap < -1 || gap > DRAFT_LENGTH) continue;
        const near = (1 - Math.max(0, gap) / DRAFT_LENGTH) * clamp01(1.25 - Math.abs(at.x) / DRAFT_WIDTH);
        strength = Math.max(strength, near * clamp01(ahead.forwardSpeed / 30));
      }
      // Small changes are not worth an event.
      const before = car.state.getState().draft,
        rounded = Math.round(strength * 20) / 20;
      if (rounded !== before) car.emit('draft', { strength: rounded });
    }
  }
}

const reachOf = ({ config: { chassis: c } }: CarSimulation): number =>
  Math.hypot(c.length, c.width, c.height) / 2 + 0.3;

/**
 * Cars that can hit each other. Call its `update` instead of theirs:
 *
 * ```ts
 * const group = new CarGroup([player, rival]);
 * group.update(deltaSeconds);
 * ```
 */
export class CarGroup {
  private readonly members = new Set<Car>();
  private readonly physics: SimulationGroup;

  constructor(cars: Iterable<Car> = [], options: CarGroupOptions = {}) {
    this.physics = new SimulationGroup([], options);
    for (const car of cars) this.add(car);
  }

  get cars(): readonly Car[] {
    return [...this.members];
  }

  add(car: Car): void {
    this.members.add(car);
    this.physics.add(car.simulation);
  }

  /** Takes a car out, for example before disposing it. */
  remove(car: Car): void {
    this.members.delete(car);
    this.physics.remove(car.simulation);
  }

  /** Advances physics, visuals and sound of all cars. Call once per frame, and do not call theirs. */
  update(dt: number): void {
    this.physics.advance(dt);
    for (const car of this.members) car.render(dt);
  }
}
