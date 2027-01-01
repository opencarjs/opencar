import type { CarInput } from '../../src/index.js';

/*
 * Keyboard and gamepad, laid out like the defaults of Forza Horizon 5.
 *
 *                 Keyboard      Xbox controller
 * Accelerate      W             RT
 * Brake, reverse  S             LT
 * Steer           A, D          left stick
 * Handbrake       Space         A
 * Shift up, down  E, Q          B, X
 * Clutch          Shift         LB
 * Look around     arrow keys    right stick
 * Switch camera   Tab           RB
 * Rewind          R             Y            resets the car here
 *
 * F repairs the car, which Forza has no key for.
 */

export type Action = 'shiftUp' | 'shiftDown' | 'camera' | 'reset' | 'repair';
export type Device = 'keyboard' | 'gamepad';

const KEY_ACTIONS: Readonly<Record<string, Action>> = {
  KeyE: 'shiftUp',
  KeyQ: 'shiftDown',
  Tab: 'camera',
  KeyR: 'reset',
  KeyF: 'repair',
};
/** Keys the browser would otherwise scroll or move the focus with. */
const CAPTURED = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Button numbers of the W3C standard gamepad, which is how browsers report every Xbox One and Elite controller. */
const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7 } as const;
const PAD_ACTIONS: readonly (readonly [button: number, action: Action])[] = [
  [PAD.b, 'shiftUp'],
  [PAD.x, 'shiftDown'],
  [PAD.rb, 'camera'],
  [PAD.y, 'reset'],
];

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
  readonly onAction: (action: Action) => void;
  /** Called when the player switches between keyboard and gamepad. */
  readonly onDevice?: (device: Device) => void;
}

export class Controls {
  /** Where the player looks: x to the right, y ahead. Zero looks straight ahead. */
  readonly look = { x: 0, y: 0 };
  private readonly held = new Set<string>();
  /** Pedals and steering as worked by keys. */
  private readonly eased = { throttle: 0, brake: 0, steer: 0 };
  private pad: { readonly index: number; pressed: readonly boolean[] } | null = null;
  private device: Device = 'keyboard';

  constructor(private readonly options: ControlsOptions) {
    options.keys.addEventListener('keydown', (event) => this.keyDown(event as KeyboardEvent));
    options.keys.addEventListener('keyup', (event) => this.held.delete((event as KeyboardEvent).code));
    // Keys released in another window never report back.
    options.keys.addEventListener('blur', () => this.held.clear());
  }

  private keyDown(event: KeyboardEvent): void {
    // Leave browser shortcuts alone. Shift+Tab always moves the focus, to reach the menus by keyboard.
    if (event.ctrlKey || event.altKey || event.metaKey || (event.code === 'Tab' && event.shiftKey)) return;
    if (belongsToMenu(event)) return;
    if (CAPTURED.has(event.code)) event.preventDefault();
    if (event.repeat) return;
    this.held.add(event.code);
    this.use('keyboard');
    const action = KEY_ACTIONS[event.code];
    if (action) this.options.onAction(action);
  }

  private use(device: Device): void {
    if (device === this.device) return;
    this.device = device;
    this.options.onDevice?.(device);
  }

  /** Reads everything once per frame and writes the car's input. */
  update(input: CarInput, dt: number): void {
    const key = (...codes: readonly string[]): number => +codes.some((code) => this.held.has(code));
    const { eased } = this;
    const towards = (now: number, target: number, rate: number): number =>
      now + Math.max(-rate * dt, Math.min(rate * dt, target - now));
    // Keys are on or off, so ease them like a foot and a hand would.
    eased.throttle = towards(eased.throttle, key('KeyW'), 6);
    eased.brake = towards(eased.brake, key('KeyS'), 7);
    eased.steer = towards(eased.steer, key('KeyD') - key('KeyA'), 4.5);

    const pad = this.readPad();
    const axis = (i: number): number => pad?.axes[i] ?? 0,
      button = (i: number): number => pad?.buttons[i]?.value ?? 0;
    const stick = Math.sign(axis(0)) * live(axis(0), STEER_DEAD_ZONE);
    // Triggers and sticks are smooth already, so they go straight through.
    input.throttle = Math.max(eased.throttle, live(button(PAD.rt), TRIGGER_DEAD_ZONE));
    input.brake = Math.max(eased.brake, live(button(PAD.lt), TRIGGER_DEAD_ZONE));
    input.steer = stick || eased.steer;
    input.handbrake = Math.max(key('Space'), button(PAD.a));
    input.clutch = Math.max(key('ShiftLeft', 'ShiftRight'), button(PAD.lb));

    const tilt = Math.hypot(axis(2), axis(3)),
      reach = live(tilt, LOOK_DEAD_ZONE);
    this.look.x = reach > 0 ? (axis(2) / tilt) * reach : key('ArrowRight') - key('ArrowLeft');
    this.look.y = reach > 0 ? (-axis(3) / tilt) * reach : key('ArrowUp') - key('ArrowDown');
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
    for (const [button, action] of PAD_ACTIONS) if (pressed[button] && !before[button]) this.options.onAction(action);
    return pad;
  }
}
