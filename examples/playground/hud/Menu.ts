import type { Step } from '../controls.js';

interface RowBase {
  readonly label: string;
}
export interface RangeRow extends RowBase {
  readonly kind: 'range';
  readonly min: number;
  readonly max: number;
  readonly get: () => number;
  readonly set: (value: number) => void;
  readonly format: (value: number) => string;
}
export interface ChoiceRow extends RowBase {
  readonly kind: 'choice';
  readonly options: readonly { readonly value: string; readonly label: string; readonly swatch?: string }[];
  readonly get: () => string;
  readonly set: (value: string) => void;
}
export interface ToggleRow extends RowBase {
  readonly kind: 'toggle';
  readonly get: () => boolean;
  readonly set: (on: boolean) => void;
}
export interface ActionRow extends RowBase {
  readonly kind: 'action';
  readonly run: () => void;
}
export type Row = RangeRow | ChoiceRow | ToggleRow | ActionRow;
export interface Tab {
  readonly name: string;
  readonly rows: readonly Row[];
  /** Plain content below the rows, such as a table. */
  readonly content?: HTMLElement;
}

const STEPS = 20;

function make<K extends keyof HTMLElementTagNameMap>(
  name: K,
  properties: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: readonly (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(name), properties);
  element.append(...children);
  return element;
}

/** One row on screen: what gets the focus, and how to work it. */
interface Live {
  readonly element: HTMLElement;
  readonly control: HTMLElement;
  /** Moves the value one step, or does nothing for an action. */
  readonly step: (direction: 1 | -1) => void;
  readonly accept: () => void;
  readonly refresh: () => void;
}

/**
 * The pause menu. Rows hold native controls, so the mouse and screen readers work as usual.
 * Keys and controller buttons arrive as steps from `Controls`.
 */
export class Menu {
  private readonly tabBar: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly resume: HTMLElement;
  private readonly tabButtons: readonly HTMLButtonElement[];
  private live: readonly Live[] = [];
  private tab = 0;
  /** The row to return to in each tab. */
  private readonly rows: number[];

  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly tabs: readonly Tab[],
    private readonly onClose: () => void,
  ) {
    this.rows = tabs.map(() => 0);
    this.tabBar = dialog.querySelector<HTMLElement>('[role=tablist]')!;
    this.panel = dialog.querySelector<HTMLElement>('[role=tabpanel]')!;
    this.tabButtons = tabs.map(({ name }, i) => {
      const button = make('button', { type: 'button', textContent: name, id: `tab-${i}`, tabIndex: -1 });
      button.setAttribute('role', 'tab');
      button.addEventListener('click', () => this.show(i));
      return button;
    });
    this.tabBar.append(...this.tabButtons);
    this.resume = dialog.querySelector<HTMLElement>('#resume')!;
    this.resume.addEventListener('click', () => this.close());
    // The browser's own way to close a dialog, for example a back gesture.
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
  }

  /** Name of the tab on screen. */
  get current(): string {
    return this.tabs[this.tab]!.name;
  }

  get open(): boolean {
    return this.dialog.open;
  }

  show(tab = this.tab): void {
    this.tab = (tab + this.tabs.length) % this.tabs.length;
    if (!this.dialog.open) this.dialog.showModal();
    this.tabButtons.forEach((button, i) => button.setAttribute('aria-selected', String(i === this.tab)));
    this.tabButtons[this.tab]!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.panel.setAttribute('aria-labelledby', `tab-${this.tab}`);
    const { rows, content } = this.tabs[this.tab]!;
    this.live = rows.map((row) => this.build(row));
    this.panel.replaceChildren(...this.live.map((l) => l.element), ...(content ? [content] : []));
    this.panel.scrollTop = 0;
    this.focus(this.rows[this.tab]!);
  }

  close(): void {
    if (!this.dialog.open) return;
    this.dialog.close();
    this.onClose();
  }

  /** Reads all values again, because choosing a car changes most of them. */
  refresh(): void {
    for (const row of this.live) row.refresh();
  }

  step(step: Step): void {
    const row = this.live[this.rows[this.tab]!];
    if (step === 'back') this.close();
    else if (step === 'nextTab') this.show(this.tab + 1);
    else if (step === 'previousTab') this.show(this.tab - 1);
    else if (step === 'up') this.focus(this.rows[this.tab]! - 1);
    else if (step === 'down') this.focus(this.rows[this.tab]! + 1);
    else if (step === 'accept' && document.activeElement === this.resume) this.close();
    else if (step === 'accept') row?.accept();
    else row?.step(step === 'right' ? 1 : -1);
  }

  private focus(row: number): void {
    const count = this.live.length;
    if (count === 0) {
      // A page to read: move through it instead.
      this.panel.scrollBy({ top: row * 60 });
      this.panel.focus();
      return;
    }
    this.rows[this.tab] = (row + count) % count;
    const { control, element } = this.live[this.rows[this.tab]!]!;
    control.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  }

  private build(row: Row): Live {
    const id = `row-${row.label.toLowerCase().replaceAll(/\W+/g, '-')}`;
    const changed = (apply: () => void) => (): void => {
      apply();
      this.refresh();
    };
    const label = make('label', { textContent: row.label, htmlFor: id });
    const value = make('output', { className: 'value' });
    const finish = (
      control: HTMLElement,
      parts: readonly HTMLElement[],
      rest: Omit<Live, 'element' | 'control'>,
    ): Live => {
      control.id = id;
      const element = make('div', { className: `row ${row.kind}` }, ...parts);
      // Pointing at a row selects it, wherever the selection was.
      control.addEventListener(
        'focus',
        () => (this.rows[this.tab] = this.live.findIndex((l) => l.control === control)),
      );
      element.addEventListener('pointermove', () => {
        if (document.activeElement !== control) control.focus({ preventScroll: true });
      });
      rest.refresh();
      return { element, control, ...rest };
    };

    switch (row.kind) {
      case 'range': {
        const input = make('input', { type: 'range', min: String(row.min), max: String(row.max), step: 'any' });
        const set = (v: number): void => changed(() => row.set(Math.max(row.min, Math.min(row.max, v))))();
        input.addEventListener('input', () => set(Number(input.value)));
        return finish(input, [label, input, value], {
          step: (direction) => set(row.get() + (direction * (row.max - row.min)) / STEPS),
          accept: () => undefined,
          refresh: () => {
            const now = row.get();
            input.value = String(now);
            input.style.setProperty('--fill', `${((now - row.min) / (row.max - row.min)) * 100}%`);
            value.textContent = row.format(now);
            input.setAttribute('aria-valuetext', row.format(now));
          },
        });
      }
      case 'choice': {
        const select = make('select');
        select.append(...row.options.map((o) => make('option', { value: o.value, textContent: o.label })));
        select.addEventListener(
          'change',
          changed(() => row.set(select.value)),
        );
        const step = (direction: 1 | -1): void => {
          const found = row.options.findIndex((o) => o.value === row.get());
          // A value that is not on the list counts as lying between the last and the first.
          const at = found < 0 && direction < 0 ? 0 : found;
          changed(() => row.set(row.options[(at + direction + row.options.length) % row.options.length]!.value))();
        };
        const arrow = (direction: 1 | -1, title: string): HTMLButtonElement => {
          const button = make('button', { type: 'button', className: 'arrow', tabIndex: -1, title });
          button.setAttribute('aria-label', `${row.label}: ${title.toLowerCase()}`);
          button.innerHTML = `<svg viewBox="0 0 10 16" aria-hidden="true"><path d="${direction < 0 ? 'M8 2 2 8l6 6' : 'm2 2 6 6-6 6'}"/></svg>`;
          button.addEventListener('click', () => step(direction));
          return button;
        };
        const swatch = make('i', { className: 'swatch' });
        const field = make('div', { className: 'field' }, arrow(-1, 'Previous'), select, arrow(1, 'Next'));
        if (row.options.some((o) => o.swatch)) field.prepend(swatch);
        return finish(select, [label, field], {
          step,
          accept: () => step(1),
          refresh: () => {
            const now = row.get();
            // A value set elsewhere, such as a preset's own paint, may not be on the list.
            const known = row.options.find((o) => o.value === now);
            if (!known && !select.querySelector('[data-own]')) {
              const own = make('option', { textContent: 'As delivered', value: now });
              own.dataset['own'] = '';
              select.prepend(own);
            }
            const own = select.querySelector<HTMLOptionElement>('[data-own]');
            if (own && !known) own.value = now;
            select.value = now;
            swatch.style.background = known?.swatch ?? now;
          },
        });
      }
      case 'toggle': {
        const input = make('input', { type: 'checkbox' });
        input.addEventListener(
          'change',
          changed(() => row.set(input.checked)),
        );
        const flip = changed(() => row.set(!row.get()));
        return finish(input, [label, input, value], {
          step: (direction) => {
            if (row.get() !== direction > 0) flip();
          },
          accept: flip,
          refresh: () => {
            input.checked = row.get();
            value.textContent = row.get() ? 'On' : 'Off';
          },
        });
      }
      case 'action': {
        const button = make('button', { type: 'button', textContent: row.label });
        button.addEventListener('click', () => row.run());
        return finish(button, [button], { step: () => undefined, accept: () => row.run(), refresh: () => undefined });
      }
    }
  }
}
