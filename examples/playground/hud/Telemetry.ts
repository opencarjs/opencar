import type { Car } from '../../../src/index.js';
import type { Units } from './Dial.js';
import { make, write } from './dom.js';
import { icon, type IconName, prompt } from './glyphs.js';
import { Motion } from './Motion.js';
import { PICTURES } from './pictures.js';
import { type Reading, type Section, type SectionName, SECTIONS, type Source } from './readings.js';

export const TELEMETRY_PAGES: readonly SectionName[] = SECTIONS.map(({ name }) => name);
/** A panel with one page beside the road, or everything at once. */
export const TELEMETRY_MODES = ['off', 'panel', 'full'] as const;
export type TelemetryMode = (typeof TELEMETRY_MODES)[number];

const WHEELS = [
  ['FL', 'Front left'],
  ['FR', 'Front right'],
  ['RL', 'Rear left'],
  ['RR', 'Rear right'],
] as const;
/** Where each section goes on the board. The middle stays free for the road. */
const PLACES: readonly (readonly [className: string, sections: readonly SectionName[]])[] = [
  ['wheels', ['Grip', 'Suspension', 'Tires', 'Brakes']],
  ['strip', ['Driving', 'Motion']],
  ['machine', ['Engine', 'Drivetrain', 'Fluids', 'Air', 'Body']],
];
/** Numbers that change more often than this cannot be read. Milliseconds. */
const READABLE = 90;

/** Shows one reading, and touches the page only where something changed. */
function show(element: HTMLElement, withUnit: boolean): (reading: Reading) => void {
  const value = make('b'),
    unit = make('small'),
    last = { text: '', unit: '', status: '', fill: '' };
  element.append(value);
  if (withUnit) element.append(unit);
  return (reading) => {
    const { text, unit: of = '', status = '' } = reading,
      fill = reading.fill === undefined ? '' : reading.fill.toFixed(2);
    if (text !== last.text) value.textContent = last.text = text;
    if (withUnit && of !== last.unit) unit.textContent = last.unit = of;
    if (status !== last.status) element.dataset['status'] = last.status = status;
    if (fill !== last.fill) {
      element.classList.toggle('filled', fill !== '');
      element.style.setProperty('--fill', (last.fill = fill));
    }
  };
}

/** One section on the page: a picture, a table with a column for each wheel, and a list. */
class Readout {
  readonly element: HTMLElement;
  private readonly updates: ((source: Source) => void)[] = [];
  private readonly canvas: HTMLCanvasElement | null = null;
  private readonly size = { width: 0, height: 0 };

  constructor(private readonly section: Section) {
    const { name, wheels, rows } = section;
    this.element = make('section', { className: 'readout' }, make('h3', { textContent: name }));
    this.element.dataset['name'] = name;
    const picture = PICTURES[name];
    if (picture) {
      this.canvas = make('canvas');
      this.canvas.setAttribute('role', 'img');
      this.canvas.setAttribute('aria-label', picture.label);
      this.canvas.style.height = `${picture.height / 16}em`;
      // Asking for the size in every frame would make the browser work out the whole page again.
      new ResizeObserver(([entry]) => {
        this.size.width = entry!.contentRect.width;
        this.size.height = entry!.contentRect.height;
      }).observe(this.canvas);
      this.element.append(this.canvas);
    }
    if (wheels) {
      const head = make('tr', {}, make('td'));
      for (const [short, long] of WHEELS) head.append(make('th', { scope: 'col', textContent: short, title: long }));
      const body = make('tbody');
      for (const { label, unit, read } of wheels) {
        const row = make('tr', {}, make('th', { scope: 'row', textContent: label }));
        if (unit) {
          const small = make('small', { textContent: typeof unit === 'string' ? unit : '' });
          row.firstElementChild!.append(small);
          if (typeof unit !== 'string') this.updates.push(({ units }) => write(small, unit(units)));
        }
        for (const i of [0, 1, 2, 3] as const) {
          const cell = make('td'),
            fill = show(cell, false);
          row.append(cell);
          this.updates.push((source) => fill(read(source.car.simulation.wheels[i], source, i)));
        }
        body.append(row);
      }
      this.element.append(make('table', {}, make('thead', {}, head), body));
    }
    if (rows) {
      const box = make('dl');
      for (const { label, read, wide } of rows) {
        const value = make('dd'),
          fill = show(value, true);
        box.append(make('div', { className: wide ? 'wide' : '' }, make('dt', { textContent: label }), value));
        this.updates.push((source) => fill(read(source)));
      }
      this.element.append(box);
    }
  }

  write(source: Source): void {
    for (const update of this.updates) update(source);
  }

  draw(source: Source): void {
    const { canvas, size } = this,
      picture = PICTURES[this.section.name];
    if (!canvas || !picture || size.width === 0 || size.height === 0) return;
    const ratio = Math.min(devicePixelRatio, 2),
      width = Math.round(size.width * ratio),
      height = Math.round(size.height * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const c = canvas.getContext('2d')!,
      unit = height / picture.height;
    c.setTransform(unit, 0, 0, unit, 0, 0);
    c.clearRect(0, 0, width / unit, picture.height);
    picture.draw(c, width / unit, picture.height, source);
  }
}

/** What the car feels: one page at a time beside the road, or everything at once around it. */
export class Telemetry {
  readonly element = make('section', { id: 'telemetry', hidden: true });
  readonly motion = new Motion();
  /** Called when the panel opens, closes or grows. */
  onMode: (mode: TelemetryMode) => void = () => undefined;
  private readonly title = make('h2');
  private readonly pips = make('ol', { className: 'pips' });
  private readonly readouts: readonly Readout[];
  private current = 0;
  private shown: TelemetryMode = 'off';
  private written = 0;

  constructor() {
    this.element.setAttribute('aria-label', 'Telemetry');
    this.readouts = SECTIONS.map((section) => new Readout(section));
    const button = (name: IconName, label: string, run: () => void, className = ''): HTMLButtonElement => {
      const element = make('button', { type: 'button', title: label, className }, icon(name));
      element.setAttribute('aria-label', label);
      element.addEventListener('click', () => {
        run();
        // Or Enter and Space would press it again.
        element.blur();
      });
      return element;
    };
    this.pips.setAttribute('aria-hidden', 'true');
    this.pips.append(...SECTIONS.map(() => make('li')));
    const head = make(
      'header',
      {},
      button('previous', 'Previous page', () => this.turn(-1), 'turn'),
      this.title,
      button('next', 'Next page', () => this.turn(1), 'turn'),
      this.pips,
      make('span', { className: 'in-full' }, prompt('Close', ['T'], ['down'])),
      button('grow', 'Show everything', () => (this.mode = this.shown === 'full' ? 'panel' : 'full'), 'grow'),
      button('close', 'Close telemetry', () => (this.mode = 'off')),
    );
    const board = make('div', { className: 'board' });
    for (const [className, names] of PLACES)
      board.append(
        make('div', { className }, ...names.map((name) => this.readouts[TELEMETRY_PAGES.indexOf(name)]!.element)),
      );
    const foot = make(
      'footer',
      {},
      prompt('Page', ['PgUp', 'PgDn'], ['sides']),
      prompt('Show everything', ['T'], ['down']),
    );
    this.element.append(head, board, foot);
    this.place();
  }

  get page(): number {
    return this.current;
  }
  set page(page: number) {
    this.current = (page + SECTIONS.length) % SECTIONS.length;
    this.place();
  }

  get mode(): TelemetryMode {
    return this.shown;
  }
  set mode(mode: TelemetryMode) {
    if (mode === this.shown) return;
    this.shown = mode;
    this.place();
    this.onMode(mode);
  }

  /** One button for everything: opens the panel, then shows all of it, then closes. */
  cycle(): void {
    this.mode = TELEMETRY_MODES[(TELEMETRY_MODES.indexOf(this.shown) + 1) % TELEMETRY_MODES.length]!;
  }

  /** The next page or the one before. Opens the panel if it was closed. */
  turn(by: 1 | -1): void {
    if (this.shown === 'off') this.mode = 'panel';
    else this.page += by;
    // On small screens the board is a long list, so this moves through it.
    if (this.shown === 'full')
      this.readouts[this.current]!.element.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  private place(): void {
    const { element, shown, current } = this;
    element.hidden = shown === 'off';
    element.dataset['mode'] = shown;
    this.title.textContent = shown === 'full' ? 'Telemetry' : TELEMETRY_PAGES[current]!;
    this.readouts.forEach((readout, i) => (readout.element.hidden = shown !== 'full' && i !== current));
    [...this.pips.children].forEach((pip, i) => pip.classList.toggle('on', i === current));
    // Whatever comes into view should not wait for its numbers.
    this.written = 0;
  }

  update(car: Car, dt: number, units: Units): void {
    this.motion.update(car, dt);
    if (this.shown === 'off') return;
    const source: Source = { car, motion: this.motion, units },
      visible = this.shown === 'full' ? this.readouts : [this.readouts[this.current]!],
      now = performance.now(),
      due = now - this.written > READABLE;
    if (due) this.written = now;
    for (const readout of visible) {
      if (due) readout.write(source);
      readout.draw(source);
    }
  }
}
