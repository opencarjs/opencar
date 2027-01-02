import { DEAD_ZONES, latestPad, live, padButtons as PAD } from '../../src/extras/gamepad.js';
import { isForPage, isShortcut, towards } from '../../src/extras/keys.js';
import type { CarCommand, CarInput } from '../../src/index.js';
import type { PadButton } from './hud/glyphs.js';

/** Something the player can do, and what to press for it. */
export interface Binding {
  readonly name: string;
  readonly keys: readonly string[];
  readonly pad: readonly PadButton[];
}
/** Keyboard and gamepad, close to the defaults of Forza Horizon. Shown as it is in the menu. */
export const BINDINGS: readonly { readonly name: string; readonly rows: readonly Binding[] }[] = [
  {
    name: 'Driving',
    rows: [
      { name: 'Accelerate', keys: ['W', '↑'], pad: ['rt'] },
      { name: 'Brake and reverse', keys: ['S', '↓'], pad: ['lt'] },
      { name: 'Steer', keys: ['A', 'D', '←', '→'], pad: ['ls'] },
      { name: 'Handbrake', keys: ['Space'], pad: ['a'] },
      { name: 'Shift up', keys: ['E'], pad: ['b'] },
      { name: 'Shift down', keys: ['Q'], pad: ['x'] },
      { name: 'Clutch', keys: ['Shift'], pad: ['lb'] },
      { name: 'Rewind, while held', keys: ['R'], pad: ['y'] },
    ],
  },
  {
    name: 'View and telemetry',
    rows: [
      { name: 'Look around', keys: ['Mouse', 'Num 2 4 6 8'], pad: ['rs'] },
      { name: 'Switch camera', keys: ['Tab'], pad: ['rb'] },
      { name: 'Telemetry: panel, everything, off', keys: ['T'], pad: ['down'] },
      { name: 'Telemetry page', keys: ['Page Up', 'Page Down'], pad: ['sides'] },
      { name: 'Shortcuts', keys: ['M'], pad: ['view'] },
      { name: 'Menu', keys: ['Esc'], pad: ['menu'] },
    ],
  },
  {
    name: 'Lights',
    rows: [
      { name: 'Headlights: off, low, high', keys: ['L'], pad: ['up'] },
      { name: 'Indicators, while telemetry is off', keys: ['Z', 'C'], pad: ['sides'] },
      { name: 'Hazard lights', keys: ['X'], pad: [] },
      { name: 'Fog lamps, front and rear', keys: ['G', 'B'], pad: [] },
      { name: 'Rain light', keys: ['V'], pad: [] },
    ],
  },
  {
    name: 'Car and track',
    rows: [
      { name: 'Repair', keys: ['F'], pad: [] },
      { name: 'Back onto the wheels', keys: ['U'], pad: [] },
      { name: 'Back to the start, or onto the road', keys: ['Backspace'], pad: [] },
      { name: 'Day, evening, night', keys: ['N'], pad: [] },
    ],
  },
];

export type Action =
  | 'shiftUp'
  | 'shiftDown'
  | 'camera'
  | 'reset'
  | 'repair'
  | 'recover'
  | 'telemetry'
  | 'telemetryNext'
  | 'telemetryPrevious'
  | 'night'
  | 'quick'
  | 'menu';
export type Step =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'accept'
  | 'back'
  | 'nextTab'
  | 'previousTab'
  | 'nextGroup'
  | 'previousGroup'
  /** Gives the chosen setting back the value the car came with. */
  | 'revert'
  /** The button that opens the shortcuts, which also closes them. */
  | 'quick';
export type Device = 'keyboard' | 'gamepad' | 'touch';

const KEY_ACTIONS: Readonly<Record<string, Action | CarCommand>> = {
  KeyL: 'headlights.next',
  KeyZ: 'indicators.left',
  KeyC: 'indicators.right',
  KeyX: 'indicators.hazard',
  KeyG: 'frontFog.toggle',
  KeyB: 'rearFog.toggle',
  KeyV: 'rainLight.toggle',
  KeyN: 'night',
  KeyE: 'shiftUp',
  KeyQ: 'shiftDown',
  Tab: 'camera',
  Backspace: 'reset',
  KeyF: 'repair',
  KeyU: 'recover',
  KeyT: 'telemetry',
  PageDown: 'telemetryNext',
  PageUp: 'telemetryPrevious',
  KeyM: 'quick',
  Escape: 'menu',
};
const KEY_STEPS: Readonly<Record<string, Step>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Enter: 'accept',
  Space: 'accept',
  Escape: 'back',
  KeyE: 'nextTab',
  KeyQ: 'previousTab',
  PageDown: 'nextGroup',
  PageUp: 'previousGroup',
  Backspace: 'revert',
  KeyM: 'quick',
};
/** Keys the browser would otherwise scroll, move the focus or close the menu with. */
const CAPTURED = new Set([
  'Space',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
]);

const PAD_ACTIONS: readonly (readonly [button: number, action: Action | CarCommand])[] = [
  [PAD.b, 'shiftUp'],
  [PAD.x, 'shiftDown'],
  [PAD.rightBumper, 'camera'],
  [PAD.menu, 'menu'],
  [PAD.view, 'quick'],
  [PAD.up, 'headlights.next'],
  [PAD.left, 'indicators.left'],
  [PAD.right, 'indicators.right'],
  [PAD.down, 'telemetry'],
];
/** What the sides of the d-pad do instead while the telemetry is open. */
const PAD_PAGES: Readonly<Record<number, Action>> = {
  [PAD.left]: 'telemetryPrevious',
  [PAD.right]: 'telemetryNext',
};
const PAD_STEPS: readonly (readonly [button: number, step: Step])[] = [
  [PAD.a, 'accept'],
  [PAD.b, 'back'],
  [PAD.menu, 'back'],
  [PAD.rightBumper, 'nextTab'],
  [PAD.leftBumper, 'previousTab'],
  [PAD.rightTrigger, 'nextGroup'],
  [PAD.leftTrigger, 'previousGroup'],
  [PAD.x, 'revert'],
  [PAD.view, 'quick'],
];
/** Whoever holds the gas while the menu closes wants to drive on. */
const isTrigger = (button: number): boolean => button === PAD.leftTrigger || button === PAD.rightTrigger;
/** A held direction repeats in the menu: first after a pause, then quickly. */
const REPEAT_DELAY = 0.38,
  REPEAT_INTERVAL = 0.07;

export interface ControlsOptions {
  /** Where key events arrive. */
  readonly keys: EventTarget;
  readonly gamepads: () => readonly (Gamepad | null)[];
  /** Light switches arrive as the command for `car.send`. */
  readonly onAction: (action: Action | CarCommand) => void;
  /** Called instead of `onAction` while `inMenu` is set. */
  readonly onStep?: (step: Step) => void;
  /** Called when the player switches between keyboard and gamepad. */
  readonly onDevice?: (device: Device) => void;
}

export class Controls {
  /** Where the player looks: x to the right, y ahead. Zero looks straight ahead. */
  readonly look = { x: 0, y: 0 };
  /** Hands keys and buttons to the menu. The car gets no input meanwhile. */
  get inMenu(): boolean {
    return this.resting;
  }
  set inMenu(on: boolean) {
    if (on === this.resting) return;
    this.resting = on;
    // What was held to steer should not move through the menu, and what chose something there should not drive.
    if (on) this.direction = this.directionOf(this.latest);
    else {
      this.stale = new Set(this.pad?.pressed.flatMap((down, i) => (down && !isTrigger(i) ? [i] : [])));
      this.stickStale = this.pointing;
    }
    this.repeatIn = Infinity;
  }
  private resting = false;
  /** Buttons that were held when the menu closed. They count again once they have been let go. */
  private stale = new Set<number>();
  private stickStale = false;
  /** Lets the sides of the d-pad turn the pages of the telemetry. */
  paging = false;
  /** The left stick points at something in the menu, see `stick`, instead of moving step by step. */
  pointing = false;
  /** The left stick while `inMenu` is set: x to the right, y up. */
  readonly stick = { x: 0, y: 0 };
  /** Whether the player wants to go back in time. */
  rewinding = false;
  /** What fingers, or the mouse, do on the screen. Written by `TouchPad` and `lookWithMouse`. */
  readonly touch = { throttle: 0, brake: 0, steer: 0, handbrake: 0, rewind: 0, look: { x: 0, y: 0 } };
  private readonly held = new Set<string>();
  /** Pedals and steering as worked by keys. */
  private readonly eased = { throttle: 0, brake: 0, steer: 0 };
  private pad: { readonly index: number; pressed: readonly boolean[] } | null = null;
  /** The controller as it was read last. */
  private latest: Gamepad | null = null;
  private device: Device = 'keyboard';
  private direction: Step | null = null;
  private repeatIn = 0;

  constructor(private readonly options: ControlsOptions) {
    options.keys.addEventListener('keydown', (event) => this.keyDown(event as KeyboardEvent));
    options.keys.addEventListener('keyup', (event) => this.held.delete((event as KeyboardEvent).code));
    // Keys released in another window never report back.
    options.keys.addEventListener('blur', () => this.held.clear());
  }

  /** The controller that the player drives with, for `Rumble`. Null with the keyboard, and in the menu. */
  get gamepad(): Gamepad | null {
    return this.device === 'gamepad' && !this.inMenu ? this.latest : null;
  }

  /** What the controller in use calls itself. */
  get padName(): string {
    return this.latest?.id ?? '';
  }

  private keyDown(event: KeyboardEvent): void {
    if (isShortcut(event)) return;
    if (this.inMenu) {
      const step = KEY_STEPS[event.code];
      if (!step) return;
      event.preventDefault();
      this.use('keyboard');
      // Only directions may repeat, or holding Enter would flip a switch back and forth.
      if (!event.repeat || ['up', 'down', 'left', 'right'].includes(step)) this.options.onStep?.(step);
      return;
    }
    if (isForPage(event)) return;
    if (CAPTURED.has(event.code)) event.preventDefault();
    if (event.repeat) return;
    this.held.add(event.code);
    this.use('keyboard');
    const action = KEY_ACTIONS[event.code];
    if (action) this.options.onAction(action);
  }

  /** Switches the help on the screen to another device. */
  use(device: Device): void {
    if (device === this.device) return;
    this.device = device;
    this.options.onDevice?.(device);
  }

  /** Reads everything once per frame and writes the car's input. */
  update(input: CarInput, dt: number): void {
    if (this.inMenu) {
      this.held.clear();
      Object.assign(this.eased, { throttle: 0, brake: 0, steer: 0 });
      Object.assign(input, { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
      this.rewinding = false;
      const pad = this.readPad();
      // The car on show can be looked at from all sides.
      this.lookAround(pad);
      Object.assign(this.stick, { x: pad?.axes[0] ?? 0, y: -(pad?.axes[1] ?? 0) });
      if (this.inMenu) this.navigate(pad, dt);
      return;
    }
    const key = (...codes: readonly string[]): number => +codes.some((code) => this.held.has(code));
    const { eased, touch } = this;
    eased.throttle = towards(eased.throttle, Math.max(key('KeyW', 'ArrowUp'), touch.throttle), 6 * dt);
    eased.brake = towards(eased.brake, Math.max(key('KeyS', 'ArrowDown'), touch.brake), 7 * dt);
    eased.steer = towards(
      eased.steer,
      touch.steer || key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft'),
      (touch.steer ? 14 : 8) * dt,
    );

    const pad = this.readPad();
    const axis = (i: number): number => pad?.axes[i] ?? 0,
      button = (i: number): number => (this.stale.has(i) ? 0 : (pad?.buttons[i]?.value ?? 0));
    for (const i of this.stale) if (!pad?.buttons[i]?.pressed) this.stale.delete(i);
    if (live(axis(0), DEAD_ZONES.steer) === 0) this.stickStale = false;
    const stick = this.stickStale ? 0 : Math.sign(axis(0)) * live(axis(0), DEAD_ZONES.steer);
    // Triggers and sticks are smooth already, so they go straight through.
    input.throttle = Math.max(eased.throttle, live(button(PAD.rightTrigger), DEAD_ZONES.pedals));
    input.brake = Math.max(eased.brake, live(button(PAD.leftTrigger), DEAD_ZONES.pedals));
    input.steer = stick || eased.steer;
    input.handbrake = Math.max(key('Space'), button(PAD.a), touch.handbrake);
    input.clutch = Math.max(key('ShiftLeft', 'ShiftRight'), button(PAD.leftBumper));
    this.rewinding = key('KeyR') > 0 || button(PAD.y) > 0.5 || touch.rewind > 0;

    const looking = this.lookAround(pad);
    if (pad && (stick !== 0 || looking || pad.buttons.some((b) => b.value > 0.1))) this.use('gamepad');
  }

  /** Turns the camera with the right stick, or else a finger, the mouse or the number pad. Returns whether it was the stick. */
  private lookAround(pad: Gamepad | null): boolean {
    const key = (code: string): number => +this.held.has(code),
      { look } = this.touch,
      x = pad?.axes[2] ?? 0,
      y = pad?.axes[3] ?? 0,
      tilt = Math.hypot(x, y),
      reach = live(tilt, DEAD_ZONES.look);
    this.look.x = reach > 0 ? (x / tilt) * reach : look.x || key('Numpad6') - key('Numpad4');
    this.look.y = reach > 0 ? (-y / tilt) * reach : look.y || key('Numpad8') - key('Numpad2');
    return reach > 0;
  }

  /** Picks the controller used last and fires actions for newly pressed buttons. */
  private readPad(): Gamepad | null {
    const pad = latestPad(this.options.gamepads());
    this.latest = pad;
    if (!pad) {
      this.pad = null;
      return null;
    }
    const pressed = pad.buttons.map((b) => b.pressed);
    // Buttons already down on a controller that just took over are not new presses.
    const before = this.pad?.index === pad.index ? this.pad.pressed : pressed;
    this.pad = { index: pad.index, pressed };
    const isNew = ([button]: readonly [number, unknown]): boolean => !!pressed[button] && !before[button];
    if (this.inMenu) {
      const press = PAD_STEPS.find(isNew);
      if (press) {
        this.use('gamepad');
        this.options.onStep?.(press[1]);
      }
    } else
      for (const press of PAD_ACTIONS)
        if (isNew(press)) this.options.onAction((this.paging && PAD_PAGES[press[0]]) || press[1]);
    return pad;
  }

  /** Where the d-pad or the left stick points. */
  private directionOf(pad: Gamepad | null): Step | null {
    const down = (button: number): boolean => pad?.buttons[button]?.pressed ?? false,
      x = this.pointing ? 0 : (pad?.axes[0] ?? 0),
      y = this.pointing ? 0 : (pad?.axes[1] ?? 0);
    const sideways = Math.abs(x) > Math.abs(y);
    if (down(PAD.up) || (!sideways && y < -0.5)) return 'up';
    if (down(PAD.down) || (!sideways && y > 0.5)) return 'down';
    if (down(PAD.left) || (sideways && x < -0.5)) return 'left';
    return down(PAD.right) || (sideways && x > 0.5) ? 'right' : null;
  }

  /** Moves through the menu, and goes on while a direction is held. */
  private navigate(pad: Gamepad | null, dt: number): void {
    const direction = this.directionOf(pad);
    const changed = direction !== this.direction;
    this.direction = direction;
    if (!direction) return;
    this.repeatIn = changed ? REPEAT_DELAY : this.repeatIn - dt;
    if (!changed && this.repeatIn > 0) return;
    if (!changed) this.repeatIn = REPEAT_INTERVAL;
    this.use('gamepad');
    this.options.onStep?.(direction);
  }
}

/** Looks around while the picture is dragged with the mouse, as far as it is dragged. */
export function lookWithMouse(picture: HTMLElement, { touch }: Controls): void {
  let from: { readonly x: number; readonly y: number } | null = null;
  picture.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse') return;
    from = { x: event.clientX, y: event.clientY };
    picture.setPointerCapture(event.pointerId);
  });
  picture.addEventListener('pointermove', (event) => {
    if (!from) return;
    const reach = (way: number): number => Math.max(-1, Math.min(1, way / 220));
    touch.look.x = reach(event.clientX - from.x);
    touch.look.y = -reach(event.clientY - from.y);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    picture.addEventListener(type, () => {
      if (!from) return;
      from = null;
      touch.look.x = touch.look.y = 0;
    });
}
