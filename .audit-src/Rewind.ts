import type { CarSave, CarSimulation } from './physics/CarSimulation.js';

export interface RewindOptions {
  /** How far back it reaches. */
  readonly seconds?: number;
  /** Time between two saves in seconds. In between, the cars are moved smoothly. */
  readonly interval?: number;
}

/** A `Car`, or a `CarSimulation` on its own. */
type Rewindable = CarSimulation | { readonly simulation: CarSimulation };
interface Moment {
  readonly time: number;
  readonly saves: readonly CarSave[];
}

/**
 * Remembers the last seconds of one or more cars and plays them backwards.
 *
 * ```ts
 * const rewind = new Rewind([car]);
 * // In your loop:
 * if (rewinding && rewind.back(dt)) car.render(dt);
 * else {
 *   car.update(dt);
 *   rewind.record(dt);
 * }
 * ```
 */
export class Rewind {
  private readonly cars: readonly CarSimulation[];
  private readonly reach: number;
  private readonly interval: number;
  private moments: Moment[] = [];
  private now = 0;

  constructor(cars: Rewindable | readonly Rewindable[], { seconds = 20, interval = 1 / 20 }: RewindOptions = {}) {
    if (!(seconds > 0) || !(interval > 0)) throw new RangeError('`seconds` and `interval` must be above 0');
    this.cars = [cars].flat().map((car) => ('simulation' in car ? car.simulation : car));
    this.reach = seconds;
    this.interval = interval;
  }

  /** Seconds that can be taken back right now. */
  get available(): number {
    return this.now - (this.moments[0]?.time ?? this.now);
  }

  /** Call after each update while driving. */
  record(dt: number): void {
    // After a rewind, what was to come no longer is.
    if (this.moments.length > 0 && this.moments.at(-1)!.time > this.now) this.moments.pop();
    this.now += dt;
    const last = this.moments.at(-1);
    // A little early rather than a whole frame late.
    if (last && this.now - last.time < this.interval - dt / 2) return;
    this.remember();
    let old = 0;
    while (this.moments[old + 1] && this.moments[old + 1]!.time < this.now - this.reach) old++;
    if (old > 0) this.moments.splice(0, old);
  }

  private remember(): void {
    this.moments.push({ time: this.now, saves: this.cars.map((car) => car.save()) });
  }

  /** Goes back by this many seconds. Returns false, and does nothing, at the beginning. */
  back(seconds: number): boolean {
    const first = this.moments[0];
    if (!first || this.now <= first.time) return false;
    // Where the cars are right now, or the first step back would be too long.
    if (this.moments.at(-1)!.time < this.now) this.remember();
    this.now = Math.max(first.time, this.now - seconds);
    while (this.moments.length > 1 && this.moments.at(-2)!.time >= this.now) this.moments.pop();
    const after = this.moments.at(-1)!,
      before = this.moments.at(-2) ?? after,
      share = after === before ? 0 : (this.now - before.time) / (after.time - before.time);
    this.cars.forEach((car, i) => {
      car.load(before.saves[i]!);
      if (share > 0) car.blend(after.saves[i]!, share);
    });
    return true;
  }

  /** Forgets everything, such as after a reset. */
  clear(): void {
    this.moments = [];
  }
}
