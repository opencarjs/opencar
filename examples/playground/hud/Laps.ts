import type { Car } from '../../../src/index.js';
import type { Circuit } from '../circuit.js';
import { START } from '../scenery.js';

const show = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;

/** Times laps. A lap only counts if the car passed every quarter of the circuit in order. */
export class Laps {
  readonly element = document.createElement('div');
  best: number | null = null;
  private time = 0;
  private quarter = -1;
  private readonly now = document.createElement('output');
  private readonly record = document.createElement('span');

  constructor(private readonly circuit: Circuit) {
    this.element.id = 'laps';
    this.element.append(this.now, this.record);
    this.reset();
  }

  /** Forgets the lap that is going on. */
  reset(): void {
    this.time = 0;
    this.quarter = -1;
    this.write();
  }

  /** Takes back time, and quarters that the car leaves through their beginning. */
  rewind(car: Car, seconds: number): void {
    if (this.quarter < 0) return;
    this.time -= seconds;
    // Back over the line: what was driven before it is over.
    if (this.time <= 0) {
      this.reset();
      return;
    }
    const quarter = this.quarterOf(car);
    if (quarter !== null && quarter === this.quarter - 1) this.quarter = quarter;
    this.write();
  }

  private quarterOf(car: Car): number | null {
    const near = this.circuit.nearest(car.position.x, car.position.z, 20),
      n = this.circuit.points.length;
    return near ? Math.floor((((near.index - START + n) % n) / n) * 4) : null;
  }

  /** Returns what to tell the player when a lap is done. */
  update(car: Car, dt: number): string | null {
    const quarter = this.quarterOf(car);
    if (this.quarter >= 0) this.time += dt;
    let message: string | null = null;
    if (quarter !== null) {
      if (quarter === 0 && this.quarter === 3) {
        const first = this.best === null,
          record = this.best === null || this.time < this.best;
        if (record) this.best = this.time;
        message = `${record && !first ? 'Best lap' : 'Lap'} ${show(this.time)}`;
        this.time = 0;
        this.quarter = 0;
      } else if (this.quarter < 0) {
        // The clock starts at the line.
        if (quarter === 0 && car.speed > 1) this.quarter = 0;
      } else if (quarter === this.quarter + 1) this.quarter = quarter;
    }
    this.write();
    return message;
  }

  private write(): void {
    this.element.classList.toggle('on', this.quarter >= 0);
    this.now.textContent = show(this.time);
    this.record.textContent = this.best === null ? 'Lap' : `Best ${show(this.best)}`;
  }
}
