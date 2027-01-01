import type { Object3D } from 'three';

import type { Car } from '../../../src/index.js';
import { type Circuit, ROAD } from '../circuit.js';
import { Dial, type Units } from './Dial.js';
import { Laps } from './Laps.js';
import { mapShapes, RoundMap } from './RoundMap.js';
import { Telemetry } from './Telemetry.js';

/** Everything drawn over the game while driving. */
export class Hud {
  readonly telemetry = new Telemetry();
  units: Units = 'km/h';
  /** Turn this off on other tracks, which have no map and no lap times. */
  onCircuit = true;
  private readonly dial = new Dial();
  private readonly map: RoundMap;
  readonly laps: Laps;
  private readonly message: HTMLElement;
  private readonly help: HTMLElement;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, track: Object3D, circuit: Circuit) {
    this.map = new RoundMap(mapShapes(track), { line: circuit.points.map((p) => p.position), width: ROAD * 2 });
    this.laps = new Laps(circuit);
    this.message = root.querySelector<HTMLElement>('#message')!;
    this.help = root.querySelector<HTMLElement>('#help')!;
    root.querySelector('#left')!.prepend(this.map.element);
    root.append(this.dial.element, this.telemetry.element, this.laps.element);
  }

  /** Shows a short note for a moment. */
  say(text: string): void {
    clearTimeout(this.messageTimer);
    this.message.textContent = text;
    this.message.classList.add('shown');
    this.messageTimer = setTimeout(() => this.message.classList.remove('shown'), 2600);
  }

  update(car: Car, dt: number, others: readonly Car[] = []): void {
    this.dial.update(car, this.units);
    this.map.update(car, others, this.onCircuit);
    this.telemetry.update(car, dt);
    const finished = this.onCircuit ? this.laps.update(car, dt) : null;
    if (finished) this.say(finished);
    // Whoever gets this fast has found the pedals.
    if (Math.abs(car.speed) > 12) this.help.classList.add('done');
  }
}
