import type { Car } from '../Car.js';
import type { CarInput } from '../physics/CarSimulation.js';
import { frameTime } from '../physics/math.js';
import type { CarCommand } from '../state/carState.js';
import type { Look } from './ChaseCamera.js';
import { DEAD_ZONES, isPressed, latestPad, live, type PadInput, readGamepads, readPad } from './gamepad.js';
import { isForPage, isShortcut, towards } from './keys.js';
import { Rumble, USUAL_STRENGTH } from './Rumble.js';

/** The keys and the parts of a controller that do one thing. */
export interface Binding {
  /** Places on the keyboard, as in `KeyboardEvent.code`: `'KeyW'` is that key on any layout. */
  readonly keys?: readonly string[];
  /** Named as on an Xbox controller. */
  readonly pad?: readonly PadInput[];
}

/** What each key and button does at first. */
export const driverBindings = {
  throttle: { keys: ['KeyW', 'ArrowUp'], pad: ['rightTrigger'] },
  brake: { keys: ['KeyS', 'ArrowDown'], pad: ['leftTrigger'] },
  steerLeft: { keys: ['KeyA', 'ArrowLeft'], pad: ['leftStickLeft'] },
  steerRight: { keys: ['KeyD', 'ArrowRight'], pad: ['leftStickRight'] },
  handbrake: { keys: ['Space'], pad: ['a'] },
  clutch: { keys: ['ShiftLeft', 'ShiftRight'], pad: ['leftBumper'] },
  lookLeft: { keys: ['Numpad4'], pad: ['rightStickLeft'] },
  lookRight: { keys: ['Numpad6'], pad: ['rightStickRight'] },
  lookAhead: { keys: ['Numpad8'], pad: ['rightStickUp'] },
  lookBack: { keys: ['Numpad2'], pad: ['rightStickDown'] },
  shiftUp: { keys: ['KeyE'], pad: ['b'] },
  shiftDown: { keys: ['KeyQ'], pad: ['x'] },
  'headlights.next': { keys: ['KeyL'], pad: ['up'] },
  'indicators.left': { keys: ['KeyZ'], pad: ['left'] },
  'indicators.right': { keys: ['KeyC'], pad: ['right'] },
  'indicators.hazard': { keys: ['KeyX'], pad: ['down'] },
} as const satisfies Readonly<Record<string, Binding>>;

/** What works for as long as it is held. */
const HELD = [
  'throttle',
  'brake',
  'steerLeft',
  'steerRight',
  'handbrake',
  'clutch',
  'lookLeft',
  'lookRight',
  'lookAhead',
  'lookBack',
] as const;
type Held = (typeof HELD)[number];
/** What the controls know how to do. Any other name in the bindings is yours and arrives in `onAction`. */
export type DriverAction = Held | 'shiftUp' | 'shiftDown' | CarCommand;
/** `null` takes the keys and buttons of an action away. */
export type DriverBindings = { readonly [K in DriverAction]?: Binding | null };
type AnyBindings = DriverBindings & Readonly<Record<string, Binding | null>>;
type Own<B> = Exclude<keyof B & string, DriverAction>;

export interface DriverControlsOptions<B extends AnyBindings = AnyBindings> {
  /**
   * Changes to {@link driverBindings}, and actions of your own. Light switches work by their command:
   * `{ 'frontFog.toggle': { keys: ['KeyG'] } }`.
   */
  readonly bindings?: B;
  /** Called once per press for the actions that only your game knows. */
  readonly onAction?: (action: Own<B>) => void;
  /** How strongly controllers shake, from 0 (off) to 1 (all they can do). Defaults to 0.42. */
  readonly rumble?: number;
  /** How far sticks and triggers move before anything happens, 0 to 1. */
  readonly deadZones?: { readonly steer?: number; readonly look?: number; readonly pedals?: number };
  /** How quickly keys move the pedals and the wheel, in full travels per second. */
  readonly keySpeed?: { readonly throttle?: number; readonly brake?: number; readonly steer?: number };
  /** Where key events arrive. The window by default. */
  readonly target?: EventTarget;
  /** Where controllers come from. The browser by default. */
  readonly gamepads?: () => readonly (Gamepad | null)[];
}

type AnyCar = Pick<Car, 'input' | 'on' | 'send' | 'shiftUp' | 'shiftDown' | 'simulation' | 'disposed'>;
const HANDS_OFF: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 };
const isHeld = (action: string): action is Held => (HELD as readonly string[]).includes(action);
const isCommand = (action: string): action is CarCommand => action.includes('.');

/**
 * Drives a car with the keyboard or a controller, whichever was used last.
 *
 * ```ts
 * const controls = new DriverControls({
 *   bindings: { reset: { keys: ['KeyR'], pad: ['view'] } },
 *   onAction: () => car.reset(),
 * });
 * controls.update(car, dt); // every frame, before the car
 * ```
 */
export class DriverControls<const B extends AnyBindings = AnyBindings> {
  /** Where the player looks, for `ChaseCamera`. */
  readonly look: Look = { x: 0, y: 0 };
  readonly rumble: Rumble;
  /** What was used last, for help on the screen. */
  device: 'keyboard' | 'gamepad' = 'keyboard';
  private readonly options: DriverControlsOptions<B>;
  private readonly bindings = new Map<string, Binding>(Object.entries(driverBindings));
  private readonly deadZones: { readonly steer: number; readonly look: number; readonly pedals: number };
  private readonly keySpeed: { readonly throttle: number; readonly brake: number; readonly steer: number };
  private readonly target: EventTarget | null;
  private readonly lifetime = new AbortController();
  private readonly keysDown = new Set<string>();
  /** Pedals and steering as worked by keys. */
  private readonly eased = { throttle: 0, brake: 0, steer: 0 };
  /** The controller in use, and which of the actions it holds down. */
  private padIndex = -1;
  private readonly padHolds = new Set<string>();
  private car: AnyCar | null = null;
  private resting = false;

  constructor(options: DriverControlsOptions<B> = {}) {
    this.options = options;
    this.deadZones = { ...DEAD_ZONES, ...options.deadZones };
    this.keySpeed = { throttle: 6, brake: 7, steer: 8, ...options.keySpeed };
    this.rumble = new Rumble({ strength: options.rumble ?? USUAL_STRENGTH });
    if (options.bindings) this.bind(options.bindings);
    this.target = options.target ?? (typeof window === 'undefined' ? null : window);
    const { signal } = this.lifetime;
    this.target?.addEventListener('keydown', (event) => this.keyDown(event as KeyboardEvent), { signal });
    this.target?.addEventListener('keyup', (event) => this.keyUp(event as KeyboardEvent), { signal });
    // Keys released in another window never report back.
    this.target?.addEventListener('blur', () => this.keysDown.clear(), { signal });
  }

  /** Changes what keys and buttons do, for a menu in which players choose their own. What you leave out stays. */
  bind(changes: { readonly [K in DriverAction | Own<B>]?: Binding | null }): void {
    for (const [action, binding] of Object.entries(changes) as [string, Binding | null | undefined][])
      if (binding === null) this.bindings.delete(action);
      else if (binding) this.bindings.set(action, { ...this.bindings.get(action), ...binding });
  }

  /** The keys and buttons of an action, to show them to the player. */
  bindingOf(action: DriverAction | Own<B>): Binding {
    return this.bindings.get(action) ?? {};
  }

  /** Takes the hands off the wheel, such as while a menu is open. Only actions of your own still arrive. */
  get paused(): boolean {
    return this.resting;
  }
  set paused(paused: boolean) {
    this.resting = paused;
    if (paused) this.letGo();
  }

  private get disposed(): boolean {
    return this.lifetime.signal.aborted;
  }

  /** Reads keys and controllers and works the car. Call it once per frame, before the car. */
  update(car: AnyCar, dt: number): void {
    if (this.disposed) return;
    if (this.car && this.car !== car) Object.assign(this.car.input, HANDS_OFF);
    this.car = car;
    const step = frameTime(dt, 0.1),
      pad = this.takePad();
    // One of the buttons may have paused the game.
    if (this.resting || this.disposed) return;
    const { eased, keySpeed, deadZones, look } = this,
      { input } = car;
    eased.throttle = towards(eased.throttle, this.key('throttle'), keySpeed.throttle * step);
    eased.brake = towards(eased.brake, this.key('brake'), keySpeed.brake * step);
    eased.steer = towards(eased.steer, this.key('steerRight') - this.key('steerLeft'), keySpeed.steer * step);

    // Triggers and sticks are smooth already, so they go straight through.
    const push = this.pad(pad, 'steerRight') - this.pad(pad, 'steerLeft'),
      stick = Math.sign(push) * live(push, deadZones.steer);
    input.throttle = Math.max(eased.throttle, live(this.pad(pad, 'throttle'), deadZones.pedals));
    input.brake = Math.max(eased.brake, live(this.pad(pad, 'brake'), deadZones.pedals));
    input.steer = stick || eased.steer;
    input.handbrake = Math.max(this.key('handbrake'), live(this.pad(pad, 'handbrake'), deadZones.pedals));
    input.clutch = Math.max(this.key('clutch'), live(this.pad(pad, 'clutch'), deadZones.pedals));
    // With a manual clutch the engine can stall. Pressing the clutch starts it again.
    const { drivetrain } = car.simulation;
    if (!drivetrain.ignition && input.clutch > 0.5) drivetrain.startEngine();

    const x = this.pad(pad, 'lookRight') - this.pad(pad, 'lookLeft'),
      y = this.pad(pad, 'lookAhead') - this.pad(pad, 'lookBack'),
      tilt = Math.hypot(x, y),
      reach = live(tilt, deadZones.look);
    Object.assign(
      look,
      reach > 0
        ? { x: (x / tilt) * reach, y: (y / tilt) * reach }
        : { x: this.key('lookRight') - this.key('lookLeft'), y: this.key('lookAhead') - this.key('lookBack') },
    );
    if (pad && (stick !== 0 || reach > 0 || pad.buttons.some((b) => b.value > 0.1))) this.device = 'gamepad';
    // Nobody holds the other one.
    this.rumble.update(car, dt, this.device === 'gamepad' ? pad : null);
  }

  /** Lets go of the car and of the keyboard. */
  dispose(): void {
    if (this.disposed) return;
    this.letGo();
    this.lifetime.abort();
    this.rumble.dispose();
    this.car = null;
  }

  private letGo(): void {
    this.keysDown.clear();
    Object.assign(this.eased, { throttle: 0, brake: 0, steer: 0 });
    Object.assign(this.look, { x: 0, y: 0 });
    if (this.car) Object.assign(this.car.input, HANDS_OFF);
    this.rumble.stop();
  }

  private key(action: Held): number {
    return this.bindings.get(action)?.keys?.some((code) => this.keysDown.has(code)) ? 1 : 0;
  }
  private pad(pad: Gamepad | null, action: Held): number {
    let most = 0;
    for (const input of this.bindings.get(action)?.pad ?? []) most = Math.max(most, readPad(pad, input));
    return most;
  }

  private keyDown(event: KeyboardEvent): void {
    if (isShortcut(event) || isForPage(event)) return;
    const { code } = event,
      actions = Array.from(this.bindings).flatMap(([action, { keys }]) => (keys?.includes(code) ? [action] : [])),
      mine = this.resting ? actions.filter((action) => this.isOwn(action)) : actions;
    if (mine.length === 0) return;
    // Or the browser would scroll, search or move the focus.
    event.preventDefault();
    this.device = 'keyboard';
    this.keysDown.add(code);
    if (!event.repeat) for (const action of mine) this.fire(action);
  }

  private keyUp({ code }: KeyboardEvent): void {
    this.keysDown.delete(code);
    // While this key is down, a Mac does not tell which others were let go.
    if (code.startsWith('Meta')) this.keysDown.clear();
  }

  private isOwn(action: string): action is Own<B> {
    return !(isHeld(action) || isCommand(action) || action === 'shiftUp' || action === 'shiftDown');
  }

  private fire(action: string): void {
    const { car } = this;
    if (this.isOwn(action)) this.options.onAction?.(action);
    else if (!car || this.resting || isHeld(action)) return;
    else if (isCommand(action)) car.send(action);
    else if (action === 'shiftUp') car.shiftUp();
    else car.shiftDown();
  }

  /** Picks the controller used last, and does what its newly pressed buttons are for. */
  private takePad(): Gamepad | null {
    const pad = latestPad((this.options.gamepads ?? readGamepads)()),
      { padHolds } = this;
    // Buttons already down on a controller that just took over are not new presses.
    const isNew = pad?.index !== this.padIndex;
    this.padIndex = pad?.index ?? -1;
    if (!pad) {
      padHolds.clear();
      return null;
    }
    for (const [action, { pad: inputs }] of this.bindings) {
      if (isHeld(action)) continue;
      const pressed = inputs?.some((input) => isPressed(pad, input)) ?? false,
        before = padHolds.has(action);
      if (pressed === before) continue;
      if (pressed) padHolds.add(action);
      else padHolds.delete(action);
      if (!pressed || isNew) continue;
      this.device = 'gamepad';
      this.fire(action);
      if (this.disposed) return null;
    }
    return pad;
  }
}
