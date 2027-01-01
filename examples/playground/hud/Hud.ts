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
  private readonly stuck: HTMLElement;
  private trouble = '';
  private readonly help: HTMLElement;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, track: Object3D, circuit: Circuit) {
    this.map = new RoundMap(mapShapes(track), { line: circuit.points.map((p) => p.position), width: ROAD * 2 });
    this.laps = new Laps(circuit);
    this.message = root.querySelector<HTMLElement>('#message')!;
    this.stuck = root.querySelector<HTMLElement>('#stuck')!;
    this.help = root.querySelector<HTMLElement>('#help')!;
    root.querySelector('#left')!.prepend(this.map.element);
    root.append(this.dial.element, this.telemetry.element, this.laps.element);
  }

  /** Shows a short note for a moment. */
  say(text: string): void {
    clearTimeout(this.messageTimer);
    this.message.textContent = text;
    // Opening it again puts it on top of everything, also of a menu that was opened meanwhile.
    if (this.message.matches(':popover-open')) this.message.hidePopover();
    this.message.showPopover?.();
    this.message.classList.add('shown');
    this.messageTimer = setTimeout(() => this.message.classList.remove('shown'), 2600);
  }

  /** Says for as long as it lasts why the car does not go on, and what helps. */
  private explain(car: Car): void {
    const { engineCondition, gearboxCondition, brokenGears, clutchCondition, fuelLevel, attitude } =
        car.state.getState(),
      still = Math.abs(car.speed) < 3;
    const [trouble, key] =
      engineCondition === 'seized'
        ? ['Engine seized', 'F']
        : gearboxCondition === 'broken'
          ? ['Gearbox broken', 'F']
          : car.config.transmission.gears.every((_, i) => brokenGears.includes(i + 1))
            ? ['No forward gear left', 'F']
            : clutchCondition === 'burnt'
              ? ['Clutch burnt through', 'F']
              : fuelLevel === 'empty'
                ? ['Out of fuel', 'F']
                : still && (attitude === 'onRoof' || attitude === 'onSide')
                  ? ['On its roof', 'U']
                  : ['', ''];
    const text = trouble && `${attitude === 'onSide' && key === 'U' ? 'On its side' : trouble}|${key}`;
    if (text === this.trouble) return;
    this.trouble = text;
    this.stuck.replaceChildren();
    if (!trouble) return;
    const [what] = text.split('|'),
      help = (device: string, press: string, does: string): HTMLElement => {
        const span = document.createElement('span'),
          kbd = document.createElement('kbd');
        span.className = device;
        kbd.textContent = press;
        span.append(kbd, ` ${does}`);
        return span;
      };
    const does = key === 'F' ? 'Repair' : 'Back onto the wheels';
    this.stuck.append(
      `${what}. `,
      help('keyboard', key, does),
      help('gamepad', key === 'F' ? 'View' : 'Menu', does),
      help('touch', key === 'F' ? 'Repair' : 'Flip', 'above'),
    );
  }

  /** `back` is how many seconds were just taken back by rewinding. */
  update(car: Car, dt: number, others: readonly Car[] = [], back = 0): void {
    this.explain(car);
    this.dial.update(car, this.units);
    this.map.update(car, others, this.onCircuit);
    this.telemetry.update(car, dt);
    if (back > 0) this.laps.rewind(car, back);
    const finished = this.onCircuit && back === 0 ? this.laps.update(car, dt) : null;
    if (finished) this.say(finished);
    // Whoever gets this fast has found the pedals.
    if (Math.abs(car.speed) > 12) this.help.classList.add('done');
  }
}
