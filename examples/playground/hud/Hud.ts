import type { Object3D } from 'three';

import type { Car } from '../../../src/index.js';
import { type Circuit, ROAD } from '../circuit.js';
import { Dial, type Units } from './Dial.js';
import { make } from './dom.js';
import { icon, prompt } from './glyphs.js';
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
  private readonly map: RoundMap | null;
  /** Only on a course. */
  readonly laps: Laps | null;
  /** Called by the button that touch screens get when the car cannot go on. */
  onHelp: (help: 'repair' | 'recover') => void = () => undefined;
  private readonly message: HTMLElement;
  private readonly stuck: HTMLElement;
  private trouble = '';
  private readonly help: HTMLElement;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(root: HTMLElement, course?: { readonly track: Object3D; readonly circuit: Circuit }) {
    this.map =
      course === undefined
        ? null
        : new RoundMap(mapShapes(course.track), {
            line: course.circuit.points.map((p) => p.position),
            width: ROAD * 2,
          });
    this.laps = course === undefined ? null : new Laps(course.circuit);
    this.message = root.querySelector<HTMLElement>('#message')!;
    this.stuck = root.querySelector<HTMLElement>('#stuck')!;
    this.help = root.querySelector<HTMLElement>('#help')!;
    const left = root.querySelector<HTMLElement>('#left')!;
    left.append(
      ...(this.map ? [this.map.element] : []),
      make(
        'p',
        { className: 'keys' },
        prompt('Menu', ['Esc'], ['menu']),
        prompt('Telemetry', ['T'], ['down']),
        prompt('Shortcuts', ['M'], ['view']),
      ),
    );
    this.help.append(
      prompt('Drive', ['W', 'A', 'S', 'D'], ['rt', 'lt', 'ls']),
      prompt('Handbrake', ['Space'], ['a']),
      prompt('Rewind', ['R'], ['y']),
      prompt('Look around', ['Mouse'], ['rs']),
    );
    root.append(this.dial.element, this.telemetry.element, ...(this.laps ? [this.laps.element] : []));
  }

  /** What would help the car right now, or null if nothing is wrong. */
  get needs(): 'repair' | 'recover' | null {
    return this.trouble === '' ? null : this.trouble.endsWith('F') ? 'repair' : 'recover';
  }

  /** Shows a short note about something that broke. */
  warn(text: string): void {
    this.say(text, true);
  }

  /** Shows a short note for a moment. */
  say(text: string, warning = false): void {
    clearTimeout(this.messageTimer);
    this.message.classList.toggle('warning', warning);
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
      repairs = key === 'F',
      does = repairs ? 'Repair' : 'Back onto the wheels',
      button = make('button', { type: 'button', className: 'touch', textContent: does });
    button.addEventListener('click', () => this.onHelp(repairs ? 'repair' : 'recover'));
    // The shortcuts open with whatever helps already chosen.
    this.stuck.append(icon('warning'), make('b', { textContent: what! }), prompt(does, [key], ['view', 'a']), button);
  }

  /** `back` is how many seconds were just taken back by rewinding. */
  update(car: Car, dt: number, others: readonly Car[] = [], back = 0): void {
    this.explain(car);
    this.dial.update(car, this.units);
    this.map?.update(car, others, this.onCircuit);
    if (back > 0) this.telemetry.motion.rewind(back);
    this.telemetry.update(car, back > 0 ? 0 : dt, this.units);
    if (back > 0) this.laps?.rewind(car, back);
    const finished = this.onCircuit && back === 0 ? this.laps?.update(car, dt) : null;
    if (finished) this.say(finished);
    // Whoever gets this fast has found the pedals.
    if (Math.abs(car.speed) > 12) this.help.classList.add('done');
  }
}
