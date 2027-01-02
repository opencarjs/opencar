import type { Step } from '../controls.js';
import { make, write } from './dom.js';
import { icon, type IconName, prompt } from './glyphs.js';

/** Something to do without leaving the road for long. */
export interface Shortcut {
  readonly label: string;
  readonly icon: IconName;
  /** How it stands right now, such as the weather. */
  readonly state?: () => string;
  readonly run: () => void;
  /** Keeps the ring open, for what is often pressed several times. */
  readonly stays?: boolean;
}

/** Where each direction points on the ring, as a share of the way round, clockwise from the top. */
const WAYS: Readonly<Partial<Record<Step, number>>> = { up: 0, right: 0.25, down: 0.5, left: 0.75 };

/**
 * The slot that a direction leads to: one step towards that side, along the shorter way.
 * Exported for the tests.
 */
export function towardsSide(at: number, side: number, count: number): number {
  const target = Math.round(side * count) % count,
    way = (target - at + count) % count;
  if (way === 0) return at;
  return (at + (way <= count / 2 ? 1 : -1) + count) % count;
}

/** A ring of shortcuts. The left stick points at one, the d-pad and the arrows go round, and A does it. */
export class QuickMenu {
  readonly element = make('dialog', { id: 'quick' });
  private readonly buttons: readonly HTMLButtonElement[];
  private readonly states: readonly HTMLElement[];
  private at = 0;

  constructor(
    private readonly shortcuts: readonly Shortcut[],
    private readonly onClose: () => void,
  ) {
    const title = make('h2', { id: 'quick-title', textContent: 'Shortcuts' });
    this.element.setAttribute('aria-labelledby', title.id);
    this.states = shortcuts.map(() => make('small'));
    this.buttons = shortcuts.map((shortcut, i) => {
      const button = make(
        'button',
        { type: 'button' },
        icon(shortcut.icon),
        make('span', { textContent: shortcut.label }),
        this.states[i]!,
      );
      button.style.setProperty('--turn', `${i / shortcuts.length}turn`);
      button.addEventListener('click', () => this.run(i));
      button.addEventListener('pointermove', () => this.choose(i));
      button.addEventListener('focus', () => (this.at = i));
      return button;
    });
    this.element.append(
      make('div', { className: 'ring' }, make('div', { className: 'hub' }, title), ...this.buttons),
      make(
        'p',
        { className: 'keys' },
        prompt('Choose', ['Arrows'], ['ls']),
        prompt('Do it', ['Enter'], ['a']),
        prompt('Back to driving', ['Esc'], ['b']),
      ),
    );
    this.element.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
    // Beside the ring is out of it.
    this.element.addEventListener('click', ({ target }) => {
      if (target === this.element) this.close();
    });
  }

  get open(): boolean {
    return this.element.open;
  }

  /** Opens with this one chosen. */
  show(chosen = 0): void {
    if (this.open) return;
    this.refresh();
    this.element.showModal();
    this.choose(chosen);
  }

  close(): void {
    if (!this.open) return;
    this.element.close();
    this.onClose();
  }

  /** Follows the stick: x to the right, y up. */
  point({ x, y }: { readonly x: number; readonly y: number }): void {
    if (!this.open || Math.hypot(x, y) < 0.6) return;
    const count = this.shortcuts.length;
    this.choose(Math.round(((Math.atan2(x, y) / (2 * Math.PI) + 1) % 1) * count) % count);
  }

  step(step: Step): void {
    const side = WAYS[step];
    if (side !== undefined) this.choose(towardsSide(this.at, side, this.shortcuts.length));
    else if (step === 'accept') this.run(this.at);
    else if (step === 'back' || step === 'quick') this.close();
  }

  private choose(i: number): void {
    this.at = i;
    if (document.activeElement !== this.buttons[i]) this.buttons[i]!.focus({ preventScroll: true });
  }

  private run(i: number): void {
    const { run, stays } = this.shortcuts[i]!;
    if (!stays) this.close();
    run();
    this.refresh();
  }

  private refresh(): void {
    this.shortcuts.forEach(({ state }, i) => write(this.states[i]!, state?.() ?? ''));
  }
}
