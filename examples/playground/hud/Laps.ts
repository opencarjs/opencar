import type { Car } from '../../../src/index.js';
import type { Circuit } from '../circuit.js';
import { START } from '../scenery.js';

const show = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;

/** A lap and when it passed each point of the circuit, in seconds from the line. */
export interface Lap {
  readonly time: number;
  readonly passed: readonly number[];
}

/** Times laps. A lap only counts if the car passed every quarter of the circuit in order. */
export class Laps {
  readonly element = document.createElement('div');
  best: Lap | null = null;
  /** Called at the line, at the start of every lap. */
  onStart: () => void = () => undefined;
  /** Called at the end of every lap, before the next one starts. */
  onFinish: (time: number, record: boolean, passed: readonly number[]) => void = () => undefined;
  /** When each point was passed in this lap, counted from the line. */
  private passed: number[] = [];
  private clock = 0;
  private quarter = -1;
  private readonly now = document.createElement('output');
  private readonly record = document.createElement('span');
  private readonly gap = document.createElement('b');

  constructor(private readonly circuit: Circuit) {
    this.element.id = 'laps';
    this.element.append(this.now, this.gap, this.record);
    this.reset();
  }

  /** Seconds since the line, or 0 while no lap is going on. */
  get time(): number {
    return this.quarter < 0 ? 0 : this.clock;
  }

  /** Seconds behind the best lap at the place where the car is now. Negative is faster. */
  get behind(): number | null {
    const last = this.passed.length - 1,
      before = this.best?.passed[last];
    return last < 1 || before === undefined ? null : this.passed[last]! - before;
  }

  forget(): void {
    this.best = null;
    this.write();
  }

  /** Forgets the lap that is going on. */
  reset(): void {
    this.clock = 0;
    this.passed = [];
    this.quarter = -1;
    this.write();
  }

  /** Takes back time, and quarters that the car leaves through their beginning. */
  rewind(car: Car, seconds: number): void {
    if (this.quarter < 0) return;
    this.clock -= seconds;
    while (this.passed.length > 0 && this.passed.at(-1)! > this.clock) this.passed.pop();
    // Back over the line: what was driven before it is over.
    if (this.clock <= 0) {
      this.reset();
      return;
    }
    const quarter = this.quarterOf(car);
    if (quarter !== null && quarter === this.quarter - 1) this.quarter = quarter;
    this.write();
  }

  /** How many points of the circuit lie between the line and the car, or null far away from the road. */
  private pointOf(car: Car): number | null {
    const near = this.circuit.nearest(car.position.x, car.position.z, 20),
      n = this.circuit.points.length;
    return near && (near.index - START + n) % n;
  }

  private quarterOf(car: Car): number | null {
    const point = this.pointOf(car);
    return point === null ? null : Math.floor((point / this.circuit.points.length) * 4);
  }

  /** Returns what to tell the player when a lap is done. */
  update(car: Car, dt: number): string | null {
    const quarter = this.quarterOf(car);
    if (this.quarter >= 0) this.clock += dt;
    let message: string | null = null;
    if (quarter !== null) {
      if (quarter === 0 && this.quarter === 3) {
        const first = this.best === null,
          time = this.clock,
          record = this.best === null || time < this.best.time;
        if (record) this.best = { time, passed: this.passed };
        message = `${record && !first ? 'Best lap' : 'Lap'} ${show(time)}`;
        this.onFinish(time, record, this.passed);
        this.clock = 0;
        this.passed = [];
        this.quarter = 0;
        this.onStart();
      } else if (this.quarter < 0) {
        // The clock starts at the line.
        if (quarter === 0 && car.speed > 1) {
          this.quarter = 0;
          this.onStart();
        }
      } else if (quarter === this.quarter + 1) this.quarter = quarter;
    }
    const point = this.quarter < 0 ? null : this.pointOf(car);
    // Only as far as the quarters allow, so that the last points do not count as passed at the start.
    if (point !== null && quarter === this.quarter) while (this.passed.length <= point) this.passed.push(this.clock);
    this.write();
    return message;
  }

  private write(): void {
    this.element.classList.toggle('on', this.quarter >= 0);
    this.now.textContent = show(this.clock);
    this.record.textContent = this.best === null ? 'Lap' : `Best ${show(this.best.time)}`;
    const { behind } = this;
    this.gap.textContent = behind === null ? '' : `${behind < 0 ? '−' : '+'}${Math.abs(behind).toFixed(2)}`;
    this.gap.className = behind !== null && behind < 0 ? 'ahead' : 'behind';
  }
}
