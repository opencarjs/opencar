import type { Object3D } from 'three';

import type { Car } from '../../../src/index.js';
import { Dial, type Units } from './Dial.js';
import { mapShapes, RoundMap } from './RoundMap.js';
import { Telemetry } from './Telemetry.js';

/** Everything drawn over the game while driving. */
export class Hud {
  readonly telemetry = new Telemetry();
  units: Units = 'km/h';
  private readonly dial = new Dial();
  private readonly map: RoundMap;
  private readonly message: HTMLElement;
  private readonly help: HTMLElement;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, track: Object3D) {
    this.map = new RoundMap(mapShapes(track));
    this.message = root.querySelector<HTMLElement>('#message')!;
    this.help = root.querySelector<HTMLElement>('#help')!;
    root.querySelector('#left')!.prepend(this.map.element);
    root.append(this.dial.element, this.telemetry.element);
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
    this.map.update(car, others);
    this.telemetry.update(car, dt);
    // Whoever gets this fast has found the pedals.
    if (Math.abs(car.speed) > 12) this.help.classList.add('done');
  }
}
