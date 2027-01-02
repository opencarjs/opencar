import { Group } from 'three';

import { type Car, type CarConfigInput, type CarPart, GhostCar, GhostLap, GhostRecorder } from '../../src/index.js';
import type { Laps } from './hud/Laps.js';

type AnyCar = Car<readonly CarPart[]>;
interface Record_ {
  readonly time: number;
  /** When each point of the circuit was passed. */
  readonly passed: readonly number[];
  readonly drive: GhostLap;
  /** The car it was driven with, as a link holds it. */
  readonly car: string;
}
// The number goes up when the track changes, because old ghosts would drive beside it.
const KEY = 'opencar best lap 2';

/** Records every lap and lets the best one drive along, see-through, until it is beaten. */
export class GhostLaps extends Group {
  private recorder: GhostRecorder | null = null;
  private recorded: AnyCar | null = null;
  private best: Record_ | null = null;
  private ghost: AnyCar | null = null;
  private shown = true;
  /** Leaves out laps that began somewhere else than at the line. */
  private running = false;

  /**
   * @param describe the car as it is now
   * @param dress makes a config of such a description, or null if it cannot
   */
  constructor(
    private readonly laps: Laps,
    private readonly describe: () => string,
    private readonly dress: (car: string) => readonly CarConfigInput[] | null,
  ) {
    super();
    this.userData['solid'] = false;
    this.load();
    laps.onStart = () => {
      this.recorder?.clear();
      this.running = this.recorder !== null;
      if (this.ghost) this.ghost.visible = true;
    };
    laps.onFinish = (time, record, passed) => {
      if (this.running && record && this.recorder)
        this.keep({ time, passed, drive: this.recorder.finish(), car: this.describe() });
      else this.recorder?.clear();
      this.running = this.recorder !== null;
    };
  }

  get enabled(): boolean {
    return this.shown;
  }
  set enabled(on: boolean) {
    this.shown = on;
    if (!on) this.hide();
    else this.build();
  }

  /** Call once per frame after the cars have moved. `back` is how many seconds were taken back by rewinding. */
  update(car: AnyCar, dt: number, back: number): void {
    if (this.recorded !== car) {
      this.recorded = car;
      this.recorder = new GhostRecorder(car);
      this.running = false;
    }
    if (this.running) {
      if (back > 0) this.recorder!.back(back);
      else this.recorder!.record(dt);
    }
    const { ghost } = this;
    if (!ghost) return;
    const { time } = this.laps;
    ghost.visible = this.shown && time > 0 && time < (this.best?.time ?? 0);
    if (ghost.visible) (ghost as GhostCar<readonly CarPart[]>).time = time;
  }

  /** For after a jump to somewhere else. */
  reset(): void {
    this.running = false;
    if (this.ghost) this.ghost.visible = false;
  }

  /** Forgets the best lap, such as when another one is wanted. */
  forget(): void {
    this.best = null;
    this.laps.forget();
    this.hide();
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Not every browser lets a page keep something.
    }
  }

  private keep(best: Record_): void {
    this.best = best;
    try {
      localStorage.setItem(KEY, JSON.stringify(best));
    } catch {
      // Then it lasts until the page is closed.
    }
    this.build();
  }

  private load(): void {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as
        (Omit<Record_, 'drive'> & { drive: string }) | null;
      if (!saved || !(saved.time > 0) || !Array.isArray(saved.passed)) return;
      this.best = { ...saved, drive: GhostLap.from(saved.drive) };
      this.laps.best = { time: saved.time, passed: saved.passed };
      this.build();
    } catch {
      // Nothing there, or from an older version of the demo.
    }
  }

  private hide(): void {
    this.ghost?.dispose();
    this.ghost = null;
  }

  private build(): void {
    this.hide();
    if (!this.best || !this.shown) return;
    const config = this.dress(this.best.car);
    if (!config) return;
    this.ghost = new GhostCar(this.best.drive, config, { opacity: 0.32 });
    this.ghost.visible = false;
    this.add(this.ghost);
  }
}
