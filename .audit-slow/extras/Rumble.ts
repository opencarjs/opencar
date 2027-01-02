import type { Car } from '../Car.js';
import { clamp01, frameTime } from '../physics/math.js';
import { latestPad, readGamepads } from './gamepad.js';
import { ramp, slideOf } from './slides.js';

/** What the car does that a driver would feel, each from 0 to 1. */
export interface RumbleFeel {
  /** A crash. */
  readonly hit: number;
  /** Kerbs, bumps and landings. */
  readonly bump: number;
  /** A gear that engages. */
  readonly shift: number;
  /** Loose or broken ground. */
  readonly rough: number;
  /** Flat spots and burst tires. */
  readonly flat: number;
  /** Tires that slide sideways. */
  readonly slide: number;
  /** Driven wheels that spin. */
  readonly spin: number;
  /** Wheels that lock up. */
  readonly lock: number;
  /** ABS letting go of a wheel and grabbing it again. Alternates between 0 and something else. */
  readonly abs: number;
  /** How much of the front floats on water. It makes everything that comes from the road lighter. */
  readonly floating: number;
}

/** What the motors do, each from 0 to 1. The names are those of the browser. */
export interface RumbleMix {
  /** The big slow motor. */
  readonly strongMagnitude: number;
  /** The small quick one. */
  readonly weakMagnitude: number;
  readonly leftTrigger: number;
  readonly rightTrigger: number;
}

/** Two feelings at once are more than each of them, but never more than all there is. */
const both = (...parts: readonly number[]): number => 1 - parts.reduce((left, part) => left * (1 - clamp01(part)), 1);

/** Mixes everything there is to feel into one effect, because a controller plays only one at a time. */
export function mixRumble(feel: Partial<RumbleFeel>, strength = 1): RumbleMix {
  const {
      hit = 0,
      bump = 0,
      shift = 0,
      rough = 0,
      flat = 0,
      slide = 0,
      spin = 0,
      lock = 0,
      abs = 0,
      floating = 0,
    } = feel,
    // Hands on a wheel that steers water.
    road = 1 - 0.85 * clamp01(floating);
  const scale = (value: number): number => clamp01(value * Math.max(0, strength));
  return {
    strongMagnitude: scale(
      both(hit, 0.7 * bump, road * 0.32 * rough, road * 0.5 * flat, road * 0.14 * slide, road * 0.2 * lock),
    ),
    weakMagnitude: scale(
      both(
        0.6 * hit,
        0.35 * bump,
        0.3 * shift,
        road * 0.2 * rough,
        road * 0.3 * slide,
        road * 0.3 * spin,
        road * 0.25 * lock,
        road * 0.35 * abs,
      ),
    ),
    // The pedals are on the triggers: brake left, throttle right.
    leftTrigger: scale(both(0.5 * hit, road * 0.55 * abs, road * 0.3 * lock)),
    rightTrigger: scale(both(0.5 * hit, road * 0.4 * spin, 0.15 * shift)),
  };
}

export interface RumbleOptions {
  /** 1 is all that the motors can do, and 0 turns it off. Defaults to 0.42, which was chosen on a real controller. */
  readonly strength?: number;
}
export const USUAL_STRENGTH = 0.42;

type AnyCar = Pick<Car, 'on' | 'simulation' | 'disposed'>;
/** Seconds between two effects, and how long each lasts. They overlap, and end by themselves when the page hangs. */
const INTERVAL = 0.04,
  DURATION = 0.13;
/** Less than this nobody feels. */
const FAINT = 0.015;

/**
 * Shakes a controller with what the car does. `DriverControls` has one built in. To use it alone:
 *
 * ```ts
 * const rumble = new Rumble({ strength: 0.3 });
 * rumble.update(car, dt); // every frame
 * ```
 */
export class Rumble {
  strength: number;
  private car: AnyCar | null = null;
  private offs: readonly (() => void)[] = [];
  /** The strongest of each since the last effect. */
  private readonly feel: { -readonly [K in keyof RumbleFeel]: number } = {
    hit: 0,
    bump: 0,
    shift: 0,
    rough: 0,
    flat: 0,
    slide: 0,
    spin: 0,
    lock: 0,
    abs: 0,
    floating: 0,
  };
  private since = INTERVAL;
  private beat = false;
  /** What plays right now. */
  private playing: GamepadHapticActuator | null = null;
  /** Controllers that said they cannot do this. */
  private readonly mute = new WeakSet<GamepadHapticActuator>();
  private gone = false;

  constructor({ strength = USUAL_STRENGTH }: RumbleOptions = {}) {
    this.strength = strength;
  }

  /**
   * Call it once per frame, after the car.
   * @param dt 0 while the game is paused
   * @param pad the controller to shake, or `null` for none. Without it, the one that was touched last
   */
  update(car: AnyCar, dt: number, pad: Gamepad | null = latestPad(readGamepads())): void {
    if (this.gone) return;
    if (car !== this.car) this.listen(car);
    const step = frameTime(dt, 1),
      // Some browsers have controllers that cannot shake.
      actuator = (pad as { readonly vibrationActuator?: GamepadHapticActuator | null } | null)?.vibrationActuator;
    if (step === 0 || car.disposed || !actuator || !(this.strength > 0) || this.mute.has(actuator)) {
      this.stop();
      return;
    }
    if (this.playing && this.playing !== actuator) this.stop();
    this.sense(car);
    this.since += step;
    if (this.since < INTERVAL) return;
    const mix = mixRumble({ ...this.feel, abs: this.beat ? this.feel.abs : 0 }, this.strength);
    this.beat = !this.beat;
    this.fade(Math.min(this.since, 0.25));
    this.since = 0;
    if (Math.max(mix.strongMagnitude, mix.weakMagnitude, mix.leftTrigger, mix.rightTrigger) > FAINT)
      this.play(actuator, mix);
    else this.still();
  }

  /** Stops shaking at once. The next `update` may start it again. */
  stop(): void {
    this.fade(Infinity);
    this.since = INTERVAL;
    this.still();
  }

  dispose(): void {
    this.stop();
    for (const off of this.offs) off();
    this.offs = [];
    this.car = null;
    this.gone = true;
  }

  private listen(car: AnyCar): void {
    const { feel } = this;
    for (const off of this.offs) off();
    this.stop();
    this.car = car;
    this.offs = [
      car.on('collision', ({ speed }) => (feel.hit = Math.max(feel.hit, ramp(speed, 0.5, 12)))),
      car.on('kerb', ({ speed }) => (feel.bump = Math.max(feel.bump, 0.3 + 0.7 * ramp(speed, 2, 25)))),
      car.on('shift', ({ to }) => (feel.shift = Math.max(feel.shift, to === 0 ? 0 : 1))),
    ];
  }

  /** Reads what goes on for longer than a moment. */
  private sense({ simulation }: AnyCar): void {
    const { feel } = this,
      { wheels, drivetrain, body, brakePedal } = simulation,
      speed = body.velocity.length(),
      moving = ramp(speed, 1, 8);
    const raise = (what: keyof RumbleFeel, value: number): void => {
      feel[what] = Math.max(feel[what], value);
    };
    for (const w of wheels) {
      if (!w.grounded) continue;
      const { tire, tireConfig } = w,
        slide = slideOf(w);
      if (tire.slipRatio > tireConfig.peakSlipRatio && drivetrain.isDriven(w)) raise('spin', slide);
      else if (tire.slipRatio < -tireConfig.peakSlipRatio) raise('lock', slide);
      else raise('slide', slide);
      if (brakePedal > 0.05 && speed > 2) raise('abs', ramp(1 - w.absRelease, 0.1, 0.5));
      raise('rough', ramp(w.surface.roughness, 0.003, 0.018) * ramp(speed, 1, 25));
      raise('bump', ramp(w.load / w.staticLoad, 2.4, 5) * moving);
      raise('flat', Math.max(ramp(tire.flatSpots.beat(w.rotation), 0, 0.004), 0.6 * (1 - tire.pressure)) * moving);
    }
    feel.floating = Math.min(wheels[0].wet.floating, wheels[1].wet.floating);
  }

  /** What was felt dies away: hits slowly, everything that is measured again in the next frame at once. */
  private fade(dt: number): void {
    const { feel } = this;
    feel.hit *= Math.exp(-dt / 0.11);
    feel.bump *= Math.exp(-dt / 0.05);
    // A short kick of two effects, about a tenth of a second. Anything longer feels like a slow gearbox.
    feel.shift = feel.shift > 0.5 && dt < 3 * INTERVAL ? 0.5 : 0;
    feel.rough = feel.flat = feel.slide = feel.spin = feel.lock = feel.abs = feel.floating = 0;
  }

  private play(actuator: GamepadHapticActuator, mix: RumbleMix): void {
    // Chrome lists what a controller can do. Firefox knows only the two motors, and has no list.
    const { effects = ['dual-rumble'] } = actuator as { readonly effects?: readonly string[] },
      type = (['trigger-rumble', 'dual-rumble'] as const).find((each) => effects.includes(each));
    if (!type) return;
    this.playing = actuator;
    attempt(
      () => actuator.playEffect(type, { ...mix, startDelay: 0, duration: DURATION * 1000 }),
      (error) => {
        // Anything else is for a moment only, such as a page in the background.
        if (/^(NotSupportedError|TypeError)$/.test((error as Error | undefined)?.name ?? '')) this.mute.add(actuator);
      },
    );
  }

  private still(): void {
    const { playing } = this;
    this.playing = null;
    if (playing) attempt(() => playing.reset());
  }
}

/** A controller that fails must not take the game down with it. */
function attempt(act: () => Promise<unknown>, failed: (error: unknown) => void = () => {}): void {
  try {
    // Older browsers answer with nothing instead of a promise.
    (act() as Promise<unknown> | undefined)?.catch(failed);
  } catch (error) {
    failed(error);
  }
}
