import type { Step } from '../controls.js';
import { make, write } from './dom.js';
import { icon, type IconName, type PadButton, prompt } from './glyphs.js';

interface RowBase {
  readonly label: string;
  /** What it does, in a sentence. Shown while the row is chosen. */
  readonly hint?: string;
  /** Brings back what the car came with. Left out, the stock value is set like any other. */
  readonly revert?: () => void;
  /** Whether anything is different from that. Left out, the values are compared. */
  readonly changed?: () => boolean;
}
export interface RangeRow extends RowBase {
  readonly kind: 'range';
  readonly min: number;
  readonly max: number;
  readonly get: () => number;
  readonly set: (value: number) => void;
  /** What the car came with. The slider marks it, and one button brings it back. */
  readonly stock?: () => number;
  readonly format: (value: number) => string;
}
export interface Option {
  readonly value: string;
  readonly label: string;
  /** A colour to show. */
  readonly swatch?: string;
  /** The address of a picture to show. */
  readonly image?: string;
}
export interface ChoiceRow extends RowBase {
  readonly kind: 'choice';
  readonly options: readonly Option[];
  readonly get: () => string;
  readonly set: (value: string) => void;
  readonly stock?: () => string;
}
export interface ToggleRow extends RowBase {
  readonly kind: 'toggle';
  readonly get: () => boolean;
  readonly set: (on: boolean) => void;
  readonly stock?: () => boolean;
}
export interface ActionRow extends RowBase {
  readonly kind: 'action';
  readonly run: () => void;
  readonly icon?: IconName;
  /** The one thing most people open the menu for. */
  readonly main?: boolean;
}
export type Row = RangeRow | ChoiceRow | ToggleRow | ActionRow;
/** Rows that belong together. Actions next to each other are laid out as tiles, two in a line. */
export interface Group {
  readonly name?: string;
  readonly rows?: readonly Row[];
  /** Plain facts below the rows, read again after every change. */
  readonly facts?: () => readonly (readonly [name: string, value: string])[];
  /** Anything else, such as a table. */
  readonly content?: HTMLElement;
}
export interface Tab {
  readonly name: string;
  readonly groups: readonly Group[];
}

/** How many presses it takes from one end of a slider to the other. Holding the direction goes faster. */
const STEPS = 40;
/** Milliseconds between steps that still count as holding, and how many of them until it goes faster. */
const HELD = 160,
  RUN_UP = 5;
/** Choices with more options than this open a list. */
const FEW = 4;
/** Letters that fit next to each other in one row. */
const ROOM = 30;

/** One row on screen: what gets the focus, and how to work it. */
interface Live {
  readonly row: Row;
  readonly element: HTMLElement;
  readonly control: HTMLElement;
  /** Moves the value one step. Returns false if there is nothing to move, so that the focus moves instead. */
  readonly step: (direction: 1 | -1) => boolean;
  readonly accept: () => void;
  readonly revert: () => void;
  readonly changed: () => boolean;
  readonly refresh: () => void;
}
/** The list of a choice while it is open. */
interface Picker {
  readonly row: ChoiceRow;
  readonly element: HTMLElement;
  readonly buttons: readonly HTMLButtonElement[];
  at: number;
}

const slug = (text: string): string => text.toLowerCase().replaceAll(/\W+/g, '-');

/** Puts rows into lines, which is what up and down move between: two tiles in a line, everything else alone. */
export function linesOf(groups: readonly (readonly { readonly tile: boolean }[])[]): number[][] {
  const lines: number[][] = [];
  let index = 0;
  for (const rows of groups) {
    let open: number[] | null = null;
    for (const { tile } of rows) {
      if (tile && open && open.length < 2) open.push(index);
      else lines.push((open = [index]));
      if (!tile) open = null;
      index++;
    }
  }
  return lines;
}

/**
 * The pause menu: an overhead sign with the tabs, a board with the settings of one of them, and the car beside it.
 * Keys and controller buttons arrive as steps from `Controls`. The mouse and fingers work the same controls directly.
 */
export class Menu {
  private readonly tabBar: HTMLElement;
  private readonly board: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly keys: HTMLElement;
  private readonly tabButtons: readonly HTMLButtonElement[];
  private live: readonly Live[] = [];
  private lines: readonly (readonly number[])[] = [];
  /** The first row of each group, for jumping from one to the next. */
  private starts: readonly number[] = [];
  private facts: readonly (() => void)[] = [];
  private tab = 0;
  /** The row to return to in each tab. */
  private readonly rows: number[];
  private picker: Picker | null = null;
  private hold = { direction: 0, at: 0, count: 0 };
  /** Which keys the line at the bottom explains now. */
  private explained = '';

  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly tabs: readonly Tab[],
    private readonly onClose: () => void,
  ) {
    this.rows = tabs.map(() => 0);
    const find = (selector: string): HTMLElement => dialog.querySelector<HTMLElement>(selector)!;
    this.tabBar = find('[role=tablist]');
    this.board = find('.board');
    this.panel = find('[role=tabpanel]');
    this.hint = find('#menu-hint');
    this.keys = find('#menu-keys');
    this.tabButtons = tabs.map(({ name }, i) => {
      const button = make('button', { type: 'button', textContent: name, id: `tab-${i}`, tabIndex: -1 });
      button.setAttribute('role', 'tab');
      button.addEventListener('click', () => this.show(i));
      return button;
    });
    this.tabBar.append(...this.tabButtons);
    find('#menu-close').addEventListener('click', () => this.close());
    // The browser's own way to close a dialog, for example a back gesture.
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (this.picker) this.unpick();
      else this.close();
    });
  }

  /** Name of the tab on screen. */
  get current(): string {
    return this.tabs[this.tab]!.name;
  }

  get open(): boolean {
    return this.dialog.open;
  }

  /** How much of the screen the board covers, in pixels from the left. */
  get width(): number {
    return this.board.getBoundingClientRect().right;
  }

  show(tab = this.tab): void {
    this.closePicker();
    this.tab = (tab + this.tabs.length) % this.tabs.length;
    if (!this.dialog.open) this.dialog.showModal();
    this.tabButtons.forEach((button, i) => button.setAttribute('aria-selected', String(i === this.tab)));
    this.tabButtons[this.tab]!.scrollIntoView({ block: 'nearest', inline: 'center' });
    this.panel.setAttribute('aria-labelledby', `tab-${this.tab}`);
    const { groups } = this.tabs[this.tab]!,
      live: Live[] = [],
      starts: number[] = [],
      facts: (() => void)[] = [];
    this.panel.replaceChildren(
      ...groups.map(({ name, rows = [], facts: read, content }) => {
        const box = make('section', { className: 'group' });
        if (name) box.append(make('h2', { textContent: name }));
        if (rows.length > 0) starts.push(live.length);
        for (const row of rows) {
          const one = this.build(row);
          live.push(one);
          box.append(one.element);
        }
        if (read) {
          const list = make('dl', { className: 'facts' });
          facts.push(() =>
            list.replaceChildren(
              ...read().map(([term, value]) =>
                make('div', {}, make('dt', { textContent: term }), make('dd', { textContent: value })),
              ),
            ),
          );
          box.append(list);
        }
        if (content) box.append(content);
        return box;
      }),
    );
    this.live = live;
    this.starts = starts;
    this.facts = facts;
    this.lines = linesOf(
      groups.map(({ rows = [] }) => rows.map((row) => ({ tile: row.kind === 'action' && !row.main }))),
    );
    for (const fact of facts) fact();
    this.panel.scrollTop = 0;
    this.focus(this.rows[this.tab]!);
  }

  close(): void {
    if (!this.dialog.open) return;
    this.closePicker();
    this.dialog.close();
    this.onClose();
  }

  /** Reads all values again, because choosing a car changes most of them. */
  refresh(): void {
    if (!this.open) return;
    for (const row of this.live) row.refresh();
    for (const fact of this.facts) fact();
    this.explain();
  }

  step(step: Step): void {
    if (this.picker && this.stepPicker(this.picker, step)) return;
    const at = this.rows[this.tab]!,
      row = this.live[at];
    switch (step) {
      case 'back':
        this.close();
        break;
      case 'nextTab':
        this.show(this.tab + 1);
        break;
      case 'previousTab':
        this.show(this.tab - 1);
        break;
      case 'up':
      case 'down':
        this.moveLine(step === 'up' ? -1 : 1);
        break;
      case 'left':
      case 'right': {
        const direction = step === 'right' ? 1 : -1;
        if (row && !row.step(direction)) this.moveAside(direction);
        break;
      }
      case 'nextGroup':
      case 'previousGroup':
        this.jump(step === 'nextGroup' ? 1 : -1);
        break;
      case 'accept': {
        const on = document.activeElement;
        // The button that closes the menu, and links.
        if (on instanceof HTMLElement && on !== row?.control && on.matches('#menu-close, a')) on.click();
        else row?.accept();
        break;
      }
      case 'revert':
        row?.revert();
        break;
      case 'quick':
        break;
    }
  }

  private moveLine(by: 1 | -1): void {
    if (this.live.length === 0) {
      // A page to read: move through it instead.
      this.panel.scrollBy({ top: by * 90 });
      return;
    }
    const at = this.rows[this.tab]!,
      line = this.lines.findIndex((l) => l.includes(at)),
      column = this.lines[line]!.indexOf(at);
    const next = this.lines[(line + by + this.lines.length) % this.lines.length]!;
    this.focus(next[Math.min(column, next.length - 1)]!);
  }

  private moveAside(by: 1 | -1): void {
    const at = this.rows[this.tab]!,
      line = this.lines.find((l) => l.includes(at))!,
      next = line[line.indexOf(at) + by];
    if (next !== undefined) this.focus(next);
  }

  /** To the first row of the next group, or of this one and then the one before. */
  private jump(by: 1 | -1): void {
    const at = this.rows[this.tab]!,
      { starts } = this;
    if (starts.length === 0) {
      this.panel.scrollBy({ top: by * this.panel.clientHeight * 0.8 });
      return;
    }
    this.focus(
      by > 0 ? (starts.find((start) => start > at) ?? starts[0]!) : (starts.findLast((s) => s < at) ?? starts.at(-1)!),
    );
  }

  private focus(row: number): void {
    const count = this.live.length;
    if (count === 0) {
      this.panel.focus();
      this.explain();
      return;
    }
    const at = Math.min(row, count - 1);
    this.rows[this.tab] = at;
    const { control, element } = this.live[at]!;
    control.focus({ preventScroll: true });
    // With the first row of a group, its name comes into view, too.
    const shown = this.starts.includes(at) ? element.parentElement!.firstElementChild! : element;
    if (at === 0) this.panel.scrollTop = 0;
    else {
      shown.scrollIntoView({ block: 'nearest' });
      element.scrollIntoView({ block: 'nearest' });
    }
    this.explain();
  }

  /** Writes below the board what the chosen row does, and which keys work it. */
  private explain(): void {
    const at = this.rows[this.tab]!,
      live = this.live[at],
      row = live?.row;
    write(this.hint, row?.hint ?? (row ? '' : 'Everything you can press while driving.'));
    const changed = live?.changed() ?? false,
      list = row?.kind === 'choice' && this.opensList(row);
    const state = [this.picker ? 'picker' : (row?.kind ?? 'page'), list, changed, this.starts.length > 1].join();
    if (state === this.explained) return;
    this.explained = state;
    const keys: (readonly [string, readonly string[], readonly PadButton[]])[] = [];
    if (this.picker) keys.push(['Choose', ['Enter'], ['a']], ['Back', ['Esc'], ['b']]);
    else {
      if (row?.kind === 'range' || row?.kind === 'choice') keys.push(['Change', ['←', '→'], ['sides']]);
      if (list) keys.push(['Show all', ['Enter'], ['a']]);
      if (row?.kind === 'toggle') keys.push(['Switch', ['Enter'], ['a']]);
      if (row?.kind === 'action') keys.push(['Do it', ['Enter'], ['a']]);
      if (changed) keys.push(['Undo', ['Backspace'], ['x']]);
      if (!row) keys.push(['Scroll', ['↑', '↓'], ['dpad']]);
      if (this.starts.length > 1) keys.push(['Next group', ['PgDn'], ['rt']]);
      keys.push(['Look around', [], ['rs']], ['Drive', ['Esc'], ['b']]);
    }
    this.keys.replaceChildren(...keys.map(([text, board, pad]) => prompt(text, board, pad)));
  }

  private opensList({ options }: ChoiceRow): boolean {
    return options.length > FEW && !options.some((o) => o.swatch ?? o.image);
  }

  // ---- the list of a choice ----

  private pick(row: ChoiceRow): void {
    const now = row.get();
    const buttons = row.options.map(({ value, label }, i) => {
      const button = make('button', { type: 'button', textContent: label, tabIndex: -1 });
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(value === now));
      button.addEventListener('click', () => this.take(row, i));
      button.addEventListener('pointermove', () => {
        if (this.picker && document.activeElement !== button) this.point(this.picker, i);
      });
      return button;
    });
    const list = make('div', { className: 'options' }, ...buttons);
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', row.label);
    const element = make('div', { className: 'picker' }, make('h2', { textContent: row.label }), list);
    this.picker = { row, element, buttons, at: 0 };
    this.board.append(element);
    // Nothing behind the list can be reached meanwhile.
    this.panel.inert = true;
    this.point(
      this.picker,
      Math.max(
        0,
        row.options.findIndex((o) => o.value === now),
      ),
    );
    this.explain();
  }

  private point(picker: Picker, i: number): void {
    picker.at = (i + picker.buttons.length) % picker.buttons.length;
    const button = picker.buttons[picker.at]!;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest' });
  }

  private take(row: ChoiceRow, i: number): void {
    row.set(row.options[i]!.value);
    this.unpick();
    this.refresh();
  }

  /** Takes the list away without a word about where the focus goes. */
  private closePicker(): void {
    this.picker?.element.remove();
    this.picker = null;
    this.panel.inert = false;
  }

  private unpick(): void {
    this.closePicker();
    this.focus(this.rows[this.tab]!);
  }

  /** Returns false for steps that the list leaves to the menu behind it. */
  private stepPicker(picker: Picker, step: Step): boolean {
    if (step === 'up' || step === 'down') this.point(picker, picker.at + (step === 'up' ? -1 : 1));
    else if (step === 'nextGroup' || step === 'previousGroup')
      this.point(picker, Math.max(0, Math.min(picker.buttons.length - 1, picker.at + (step === 'nextGroup' ? 8 : -8))));
    else if (step === 'accept') this.take(picker.row, picker.at);
    else if (step === 'back') this.unpick();
    else return step !== 'nextTab' && step !== 'previousTab';
    return true;
  }

  // ---- rows ----

  /** How many steps this press is worth: more once the direction has been held for a while. */
  private pace(direction: 1 | -1): number {
    const now = performance.now(),
      { hold } = this;
    const goesOn = hold.direction === direction && now - hold.at < HELD;
    this.hold = { direction, at: now, count: goesOn ? hold.count + 1 : 0 };
    return this.hold.count > RUN_UP ? 2 : 1;
  }

  private build(row: Row): Live {
    const id = `row-${slug(row.label)}`;
    const after = (apply: () => void) => (): void => {
      apply();
      this.refresh();
    };
    const finish = (
      control: HTMLElement,
      parts: readonly HTMLElement[],
      rest: Pick<Live, 'step' | 'accept' | 'refresh'> & Partial<Pick<Live, 'revert' | 'changed'>>,
      className = '',
    ): Live => {
      control.id = id;
      const element = make('div', { className: `row ${row.kind} ${className}`.trim() }, ...parts);
      if ('stock' in row) {
        // For the mouse and for fingers. Keys and controllers have a button of their own for it.
        const undo = make('button', { type: 'button', className: 'undo', tabIndex: -1, title: 'Undo' }, icon('undo'));
        undo.setAttribute('aria-label', `Undo: ${row.label}`);
        undo.addEventListener('click', () => {
          live.revert();
          control.focus({ preventScroll: true });
        });
        parts[0]!.after(undo);
      }
      const live: Live = {
        row,
        element,
        control,
        ...rest,
        revert: () => {
          if (!live.changed()) return;
          if (row.revert) after(row.revert)();
          else rest.revert?.();
        },
        changed: () => row.changed?.() ?? rest.changed?.() ?? false,
        refresh: () => {
          rest.refresh();
          element.classList.toggle('changed', live.changed());
        },
      };
      // Pointing at a row selects it, wherever the selection was.
      const select = (): void => {
        this.rows[this.tab] = this.live.indexOf(live);
        this.explain();
      };
      control.addEventListener('focus', () => {
        if (this.live.includes(live)) select();
      });
      element.addEventListener('pointermove', () => {
        if (document.activeElement !== control) control.focus({ preventScroll: true });
      });
      live.refresh();
      return live;
    };

    switch (row.kind) {
      case 'range': {
        const label = make('label', { textContent: row.label, htmlFor: id }),
          value = make('output', { className: 'value' }),
          input = make('input', { type: 'range', min: String(row.min), max: String(row.max), step: 'any' }),
          track = make('div', { className: 'track' }, input);
        const share = (v: number): string => `${Math.max(0, Math.min(1, (v - row.min) / (row.max - row.min))) * 100}%`;
        const set = (v: number): void => after(() => row.set(Math.max(row.min, Math.min(row.max, v))))();
        input.addEventListener('input', () => set(Number(input.value)));
        return finish(input, [label, track, value], {
          step: (direction) => {
            set(row.get() + (direction * this.pace(direction) * (row.max - row.min)) / STEPS);
            return true;
          },
          accept: () => undefined,
          revert: () => {
            if (row.stock) set(row.stock());
          },
          // What looks the same is the same.
          changed: () => row.stock !== undefined && row.format(row.stock()) !== row.format(row.get()),
          refresh: () => {
            const now = row.get();
            input.value = String(now);
            track.style.setProperty('--fill', share(now));
            if (row.stock)
              track.style.setProperty('--stock-share', String((row.stock() - row.min) / (row.max - row.min)));
            track.classList.toggle('marked', row.stock !== undefined);
            value.textContent = row.format(now);
            input.setAttribute('aria-valuetext', row.format(now));
          },
        });
      }
      case 'choice':
        return this.buildChoice(row, after, finish);
      case 'toggle': {
        const label = make('label', { textContent: row.label, htmlFor: id }),
          value = make('span', { className: 'value' }),
          input = make('input', { type: 'checkbox' });
        value.setAttribute('aria-hidden', 'true');
        input.addEventListener(
          'change',
          after(() => row.set(input.checked)),
        );
        const flip = after(() => row.set(!row.get()));
        return finish(input, [label, value, input], {
          step: (direction) => {
            if (row.get() !== direction > 0) flip();
            return true;
          },
          accept: flip,
          revert: () => {
            if (row.stock && row.stock() !== row.get()) flip();
          },
          changed: () => row.stock !== undefined && row.stock() !== row.get(),
          refresh: () => {
            input.checked = row.get();
            value.textContent = row.get() ? 'On' : 'Off';
          },
        });
      }
      case 'action': {
        const button = make('button', { type: 'button' }, ...(row.icon ? [icon(row.icon)] : []), row.label);
        // Some change what other rows show, such as new tires.
        const run = after(() => row.run());
        button.addEventListener('click', run);
        return finish(
          button,
          [button],
          { step: () => false, accept: run, refresh: () => undefined },
          row.main ? 'main' : '',
        );
      }
    }
  }

  /** Few options stand next to each other, colours and pictures always do, and the rest hides in a list. */
  private buildChoice(
    row: ChoiceRow,
    after: (apply: () => void) => () => void,
    finish: (
      control: HTMLElement,
      parts: readonly HTMLElement[],
      rest: Pick<Live, 'step' | 'accept' | 'refresh'> & Partial<Pick<Live, 'revert' | 'changed'>>,
      className?: string,
    ) => Live,
  ): Live {
    const { options } = row;
    const step = (direction: 1 | -1): true => {
      const found = options.findIndex((o) => o.value === row.get());
      // A value that is not on the list counts as lying between the last and the first.
      const at = found < 0 && direction < 0 ? 0 : found;
      after(() => row.set(options[(at + direction + options.length) % options.length]!.value))();
      return true;
    };
    const rest = {
      step,
      revert: (): void => {
        const stock = row.stock?.();
        if (stock !== undefined && stock !== row.get()) after(() => row.set(stock))();
      },
      changed: (): boolean => row.stock !== undefined && row.stock() !== row.get(),
    };
    const pictured = options.some((o) => o.swatch ?? o.image),
      lengths = options.reduce((sum, { label }) => sum + label.length, 0);
    const label = make('span', { className: 'label', textContent: row.label });
    if (pictured || (options.length <= FEW && lengths <= ROOM)) {
      const name = make('output', { className: 'value' });
      const buttons = options.map(({ value, label: text, swatch, image }, i) => {
        const button = make('button', { type: 'button', tabIndex: -1, title: pictured ? text : '' });
        button.id = `option-${slug(row.label)}-${i}`;
        button.setAttribute('role', 'radio');
        if (swatch) {
          button.style.setProperty('--swatch', swatch);
          button.setAttribute('aria-label', text);
        } else if (image) button.append(make('img', { src: image, alt: '' }), make('span', { textContent: text }));
        else button.textContent = text;
        button.addEventListener('click', () => {
          if (value !== row.get()) after(() => row.set(value))();
          control.focus({ preventScroll: true });
        });
        return button;
      });
      const control = make('div', { className: 'options', tabIndex: -1 }, ...buttons);
      control.setAttribute('role', 'radiogroup');
      control.setAttribute('aria-label', row.label);
      const look = options[0]?.swatch ? 'swatches' : options[0]?.image ? 'cards' : 'segments';
      return finish(
        control,
        look === 'swatches' ? [label, name, control] : look === 'cards' ? [control] : [label, control],
        {
          ...rest,
          accept: () => void step(1),
          refresh: () => {
            const now = row.get();
            buttons.forEach((button, i) => button.setAttribute('aria-checked', String(options[i]!.value === now)));
            // The group has the focus, and this tells which of its options that means.
            const at = buttons[options.findIndex((o) => o.value === now)];
            if (at) control.setAttribute('aria-activedescendant', at.id);
            else control.removeAttribute('aria-activedescendant');
            // A value set elsewhere, such as a preset's own paint, may not be on the list.
            name.textContent = options.find((o) => o.value === now)?.label ?? 'As delivered';
          },
        },
        look,
      );
    }
    const button = make('button', { type: 'button', className: 'choose' });
    const arrow = (direction: 1 | -1): HTMLButtonElement => {
      const element = make('button', { type: 'button', className: 'arrow', tabIndex: -1 });
      element.setAttribute('aria-label', `${row.label}: ${direction < 0 ? 'previous' : 'next'}`);
      element.append(icon(direction < 0 ? 'previous' : 'next'));
      element.addEventListener('click', () => step(direction));
      return element;
    };
    const open = this.opensList(row) ? (): void => this.pick(row) : (): void => void step(1);
    button.addEventListener('click', open);
    if (this.opensList(row)) button.setAttribute('aria-haspopup', 'listbox');
    const field = make('div', { className: 'field' }, arrow(-1), button, arrow(1));
    return finish(
      button,
      [label, field],
      {
        ...rest,
        accept: open,
        refresh: () => {
          const text = options.find((o) => o.value === row.get())?.label ?? 'As delivered';
          write(button, text);
          button.setAttribute('aria-label', `${row.label}: ${text}`);
        },
      },
      'listed',
    );
  }
}
