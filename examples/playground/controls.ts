import type { CarCommand, CarInput } from '../../src/index.js';

/** Keyboard and gamepad, close to the defaults of Forza Horizon. Shown as it is in the menu. */
export const BINDINGS: readonly { readonly name: string; readonly keys: string; readonly pad: string }[] = [
  { name: 'Accelerate', keys: 'W ↑', pad: 'RT' },
  { name: 'Brake and reverse', keys: 'S ↓', pad: 'LT' },
  { name: 'Steer', keys: 'A D ← →', pad: 'Left stick' },
  { name: 'Handbrake', keys: 'Space', pad: 'A' },
  { name: 'Look around', keys: 'Drag, or number pad', pad: 'Right stick' },
  { name: 'Switch camera', keys: 'Tab', pad: 'RB' },
  { name: 'Shift up and down', keys: 'E Q', pad: 'B X' },
  { name: 'Clutch', keys: 'Shift', pad: 'LB' },
  { name: 'Headlights: off, low, high', keys: 'L', pad: 'D-pad up' },
  { name: 'Indicators', keys: 'Z C', pad: 'D-pad left, right' },
  { name: 'Hazard lights', keys: 'X', pad: 'D-pad down' },
  { name: 'Fog lamps, front and rear', keys: 'G B', pad: 'In the menu' },
  { name: 'Rain light', keys: 'V', pad: 'In the menu' },
  { name: 'Day, evening, night', keys: 'N', pad: 'In the menu' },
  { name: 'Rewind, while held', keys: 'R', pad: 'Y' },
  { name: 'Back to the start', keys: 'Backspace', pad: 'In the menu' },
  { name: 'Back onto the wheels', keys: 'U', pad: 'In the menu' },
  { name: 'Repair', keys: 'F', pad: 'View' },
  { name: 'Telemetry', keys: 'T', pad: 'In the menu' },
  { name: 'Telemetry page', keys: 'Page Up, Page Down', pad: 'In the menu' },
  { name: 'Menu', keys: 'Esc', pad: 'Menu' },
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
  | 'menu';
export type Step = 'up' | 'down' | 'left' | 'right' | 'accept' | 'back' | 'nextTab' | 'previousTab';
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

/** Button numbers of the W3C standard gamepad, which is how browsers report every Xbox One and Elite controller. */
const PAD = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  view: 8,
  menu: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;
const PAD_ACTIONS: readonly (readonly [button: number, action: Action | CarCommand])[] = [
  [PAD.b, 'shiftUp'],
  [PAD.x, 'shiftDown'],
  [PAD.rb, 'camera'],
  [PAD.menu, 'menu'],
  [PAD.view, 'repair'],
  [PAD.up, 'headlights.next'],
  [PAD.left, 'indicators.left'],
  [PAD.right, 'indicators.right'],
  [PAD.down, 'indicators.hazard'],
];
const PAD_STEPS: readonly (readonly [button: number, step: Step])[] = [
  [PAD.a, 'accept'],
  [PAD.b, 'back'],
  [PAD.menu, 'back'],
  [PAD.rb, 'nextTab'],
  [PAD.lb, 'previousTab'],
];
/** A held direction repeats in the menu: first after a pause, then quickly. */
const REPEAT_DELAY = 0.38,
  REPEAT_INTERVAL = 0.07;

/** Worn sticks rest a little off centre, and triggers do not always reach their ends. */
const STEER_DEAD_ZONE = 0.12,
  LOOK_DEAD_ZONE = 0.25,
  TRIGGER_DEAD_ZONE = 0.04;

/** Rescales what lies between the dead zone and nearly full travel to 0..1, so that nothing jumps at the edge. */
const live = (value: number, deadZone: number): number =>
  Math.max(0, Math.min(1, (Math.abs(value) - deadZone) / (0.97 - deadZone)));

/** Is this key meant for the menu control that has the focus? */
function belongsToMenu({ target, code }: KeyboardEvent): boolean {
  const { tagName, type } = (target ?? {}) as Partial<HTMLInputElement>;
  if (tagName === 'SELECT' || (tagName === 'INPUT' && type !== 'checkbox')) return true;
  // Buttons and checkboxes only need a few keys, so you can drive on after clicking one.
  return (tagName === 'BUTTON' || tagName === 'INPUT') && ['Space', 'Enter', 'Tab'].includes(code);
}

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
  inMenu = false;
  /** Whether the player wants to go back in time. */
  rewinding = false;
  /** What fingers, or the mouse, do on the screen. Written by `TouchPad` and `lookWithMouse`. */
  readonly touch = { throttle: 0, brake: 0, steer: 0, handbrake: 0, rewind: 0, look: { x: 0, y: 0 } };
  private readonly held = new Set<string>();
  /** Pedals and steering as worked by keys. */
  private readonly eased = { throttle: 0, brake: 0, steer: 0 };
  private pad: { readonly index: number; pressed: readonly boolean[] } | null = null;
  private device: Device = 'keyboard';
  private direction: Step | null = null;
  private repeatIn = 0;

  constructor(private readonly options: ControlsOptions) {
    options.keys.addEventListener('keydown', (event) => this.keyDown(event as KeyboardEvent));
    options.keys.addEventListener('keyup', (event) => this.held.delete((event as KeyboardEvent).code));
    // Keys released in another window never report back.
    options.keys.addEventListener('blur', () => this.held.clear());
  }

  private keyDown(event: KeyboardEvent): void {
    // Leave browser shortcuts alone. Shift+Tab always moves the focus, to reach the menus by keyboard.
    if (event.ctrlKey || event.altKey || event.metaKey || (event.code === 'Tab' && event.shiftKey)) return;
    if (this.inMenu) {
      const step = KEY_STEPS[event.code];
      if (!step) return;
      event.preventDefault();
      this.use('keyboard');
      // Only directions may repeat, or holding Enter would flip a switch back and forth.
      if (!event.repeat || ['up', 'down', 'left', 'right'].includes(step)) this.options.onStep?.(step);
      return;
    }
    if (belongsToMenu(event)) return;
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
      this.look.x = this.look.y = 0;
      this.rewinding = false;
      const pad = this.readPad();
      if (this.inMenu) this.navigate(pad, dt);
      return;
    }
    const key = (...codes: readonly string[]): number => +codes.some((code) => this.held.has(code));
    const { eased, touch } = this;
    const towards = (now: number, target: number, rate: number): number =>
      now + Math.max(-rate * dt, Math.min(rate * dt, target - now));
    // Keys are on or off, so ease them like a foot and a hand would.
    eased.throttle = towards(eased.throttle, Math.max(key('KeyW', 'ArrowUp'), touch.throttle), 6);
    eased.brake = towards(eased.brake, Math.max(key('KeyS', 'ArrowDown'), touch.brake), 7);
    eased.steer = towards(
      eased.steer,
      touch.steer || key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft'),
      touch.steer ? 14 : 8,
    );

    const pad = this.readPad();
    const axis = (i: number): number => pad?.axes[i] ?? 0,
      button = (i: number): number => pad?.buttons[i]?.value ?? 0;
    const stick = Math.sign(axis(0)) * live(axis(0), STEER_DEAD_ZONE);
    // Triggers and sticks are smooth already, so they go straight through.
    input.throttle = Math.max(eased.throttle, live(button(PAD.rt), TRIGGER_DEAD_ZONE));
    input.brake = Math.max(eased.brake, live(button(PAD.lt), TRIGGER_DEAD_ZONE));
    input.steer = stick || eased.steer;
    input.handbrake = Math.max(key('Space'), button(PAD.a), touch.handbrake);
    input.clutch = Math.max(key('ShiftLeft', 'ShiftRight'), button(PAD.lb));
    this.rewinding = key('KeyR') > 0 || button(PAD.y) > 0.5 || touch.rewind > 0;

    const tilt = Math.hypot(axis(2), axis(3)),
      reach = live(tilt, LOOK_DEAD_ZONE);
    this.look.x = reach > 0 ? (axis(2) / tilt) * reach : touch.look.x || key('Numpad6') - key('Numpad4');
    this.look.y = reach > 0 ? (-axis(3) / tilt) * reach : touch.look.y || key('Numpad8') - key('Numpad2');
    if (pad && (stick !== 0 || reach > 0 || pad.buttons.some((b) => b.value > 0.1))) this.use('gamepad');
  }

  /** Picks the controller used last and fires actions for newly pressed buttons. */
  private readPad(): Gamepad | null {
    let pad: Gamepad | null = null;
    for (const candidate of this.options.gamepads())
      if (candidate?.connected && candidate.mapping === 'standard' && !(pad && pad.timestamp >= candidate.timestamp))
        pad = candidate;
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
    } else for (const press of PAD_ACTIONS) if (isNew(press)) this.options.onAction(press[1]);
    return pad;
  }

  /** Moves through the menu with the d-pad or the left stick. */
  private navigate(pad: Gamepad | null, dt: number): void {
    const down = (button: number): boolean => pad?.buttons[button]?.pressed ?? false,
      x = pad?.axes[0] ?? 0,
      y = pad?.axes[1] ?? 0;
    const sideways = Math.abs(x) > Math.abs(y);
    const direction: Step | null =
      down(PAD.up) || (!sideways && y < -0.5)
        ? 'up'
        : down(PAD.down) || (!sideways && y > 0.5)
          ? 'down'
          : down(PAD.left) || (sideways && x < -0.5)
            ? 'left'
            : down(PAD.right) || (sideways && x > 0.5)
              ? 'right'
              : null;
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
