import type { Object3D } from 'three';

import type { Car, CarCommand, CarInput, CarPart } from '../../../src/index.js';
import type { Circuit } from '../circuit.js';
import { type Action, Controls, type Device, lookWithMouse } from '../controls.js';
import { TouchPad } from '../TouchPad.js';
import { make } from './dom.js';
import { icon, makeOf, padGlyph, showPad } from './glyphs.js';
import { Hud } from './Hud.js';
import { Menu, type Tab } from './Menu.js';
import { QuickMenu, type Shortcut } from './QuickMenu.js';

export interface CockpitOptions {
  /** The car that is driven now. */
  readonly car: () => Car<readonly CarPart[]>;
  /** What each action does. Those left out do nothing. Commands to the lights go to the car if this has none for them. */
  readonly actions: () => Readonly<Partial<Record<Action | CarCommand, () => void>>>;
  /** Where it drives, for the map and the lap times. Without it there are none. */
  readonly course?: { readonly track: Object3D; readonly circuit: Circuit };
  /** Called when the player takes another device. */
  readonly onDevice?: (device: Device) => void;
  /** Called after a menu has opened, and after it has closed. */
  readonly onRest?: (resting: boolean) => void;
}

/** Browsers inside other apps may not have controllers, or not allow them. */
function readGamepads(): readonly (Gamepad | null)[] {
  try {
    return navigator.getGamepads();
  } catch {
    return [];
  }
}

/** Everything between the player and the car: the gauges, telemetry, menus and controls. Each page has one. */
export class Cockpit {
  readonly element = make('div', { className: 'ui' });
  readonly hud: Hud;
  readonly controls: Controls;
  private readonly dialog = make('dialog', { id: 'menu' });
  private menus: { readonly menu: Menu; readonly quick: QuickMenu } | null = null;

  constructor(private readonly options: CockpitOptions) {
    const { element, dialog } = this,
      { actions, car, course } = options;
    element.dataset['device'] = 'keyboard';
    const message = make('div', { id: 'message' });
    message.setAttribute('role', 'status');
    message.setAttribute('popover', 'manual');
    const stuck = make('div', { id: 'stuck' });
    stuck.setAttribute('role', 'status');
    const root = make(
      'div',
      { id: 'hud' },
      make('div', { id: 'left' }),
      make('p', { id: 'help', className: 'keys' }),
      stuck,
      message,
    );
    element.append(root, dialog);
    document.body.append(element);
    this.hud = new Hud(root, course);

    const act = (action: Action | CarCommand): void => {
      const own = actions()[action];
      if (own) own();
      else if (action.includes('.')) car().send(action as CarCommand);
    };
    this.controls = new Controls({
      keys: window,
      gamepads: readGamepads,
      onAction: act,
      onStep: (step) => (this.quick.open ? this.quick : this.menu).step(step),
      onDevice: (device) => {
        element.dataset['device'] = device;
        if (device === 'gamepad') showPad(makeOf(this.controls.padName), element);
        options.onDevice?.(device);
      },
    });
    root.after(new TouchPad(this.controls, act).element);
    addEventListener('pointerdown', ({ pointerType }) => {
      if (pointerType === 'touch') this.controls.use('touch');
    });
    // Phones and tablets show their pedals right away.
    if (matchMedia('(pointer: coarse)').matches) this.controls.use('touch');

    const { telemetry } = this.hud;
    this.hud.onHelp = (help) => actions()[help]?.();
    telemetry.onMode = (mode) => {
      this.controls.paging = mode !== 'off';
      element.dataset['telemetry'] = mode;
    };

    dialog.setAttribute('aria-labelledby', 'menu-title');
    const tabs = make('div');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-labelledby', 'menu-title');
    const panel = make('div', { tabIndex: -1 }),
      hint = make('p', { id: 'menu-hint' }),
      close = make('button', { id: 'menu-close', type: 'button' }, icon('close')),
      stage = make('div', { className: 'stage' });
    panel.setAttribute('role', 'tabpanel');
    hint.setAttribute('aria-live', 'polite');
    close.setAttribute('aria-label', 'Close the menu');
    dialog.append(
      make(
        'header',
        {},
        make('h1', { id: 'menu-title', textContent: 'OpenCar' }),
        make('kbd', { className: 'keyboard', textContent: 'Q' }),
        make('span', { className: 'gamepad' }, padGlyph('lb')),
        tabs,
        make('kbd', { className: 'keyboard', textContent: 'E' }),
        make('span', { className: 'gamepad' }, padGlyph('rb')),
        close,
      ),
      make('div', { className: 'board' }, panel, hint),
      stage,
      make('footer', {}, make('p', { id: 'menu-keys', className: 'keys' })),
    );
    lookWithMouse(stage, this.controls);
  }

  /** Fills the menu and the ring of shortcuts. Call it once, before the first `update`. */
  furnish(tabs: readonly Tab[], shortcuts: readonly Shortcut[]): void {
    const menu = new Menu(this.dialog, tabs, () => this.rest(false)),
      quick = new QuickMenu(shortcuts, () => {
        // In this order, or the stick that chose something would steer the car.
        this.rest(false);
        this.controls.pointing = false;
      });
    this.element.append(quick.element);
    this.menus = { menu, quick };
  }

  get menu(): Menu {
    return this.menus!.menu;
  }
  get quick(): QuickMenu {
    return this.menus!.quick;
  }
  /** Whether a menu is open. */
  get resting(): boolean {
    return this.menu.open || this.quick.open;
  }

  openMenu(): void {
    this.menu.show();
    this.rest(true);
  }

  openShortcuts(): void {
    // Whatever helps the car is chosen already. These two come first.
    this.quick.show(this.hud.needs === 'recover' ? 1 : 0);
    this.controls.pointing = true;
    this.rest(true);
  }

  private rest(on: boolean): void {
    this.controls.inMenu = on;
    this.element.classList.toggle('in-menu', this.menu.open);
    this.options.onRest?.(on);
  }

  /** Reads keys and controllers. Call it every frame, before the car. */
  read(input: CarInput, dt: number): void {
    this.controls.update(input, dt);
    if (this.quick.open) this.quick.point(this.controls.stick);
    if (this.resting) input.handbrake = 1;
  }
}

/** The telemetry as a shortcut, which every page has. */
export const telemetryShortcut = ({ hud }: Cockpit): Shortcut => ({
  label: 'Telemetry',
  icon: 'telemetry',
  state: () => ({ off: 'Off', panel: 'Panel', full: 'Everything' })[hud.telemetry.mode],
  run: () => hud.telemetry.cycle(),
  stays: true,
});
