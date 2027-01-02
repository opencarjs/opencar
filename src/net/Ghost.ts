import type { Material, Object3D } from 'three';

import { Car, type CarOptions } from '../Car.js';
import type { CarConfig, CarConfigInput } from '../config/index.js';
import type { CarPart } from '../parts/part.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp01 } from '../physics/math.js';
import type { VehicleWorld } from '../world/VehicleWorld.js';
import { BitReader, BitWriter, ChangeReader, ChangeWriter, checksum } from './bits.js';
import { captureFrame, CarFrame, readFrame, TIME_TURN, writeFrame } from './CarFrame.js';
import { trace, wayBetween } from './motion.js';
import { type Packable, simulationOf } from './packet.js';
import { PuppetSimulation } from './PuppetSimulation.js';
import { materialsIn, Veil } from './Veil.js';

/** First byte of a lap. Its last digit is the version: raise it whenever the layout changes. */
const TAG = 0xd1;
/** The tag, a checksum, and the number of frames in three bytes. */
const HEAD = 5;

/** A drive that was recorded with a {@link GhostRecorder}, for a {@link GhostCar} to drive again. */
export class GhostLap {
  private constructor(
    private readonly bytes: Uint8Array<ArrayBuffer>,
    /** What was recorded, first to last. */
    readonly frames: readonly CarFrame[],
  ) {}

  /** In seconds. */
  get duration(): number {
    return this.frames.at(-1)!.time;
  }

  /**
   * Reads a lap back from what {@link toBytes} or `JSON.stringify` gave.
   * @throws if it is none, or damaged
   */
  static from(data: string | ArrayBuffer | Uint8Array): GhostLap {
    const bytes = typeof data === 'string' ? fromText(data) : Uint8Array.from(new Uint8Array(data));
    if (!bytes || bytes.length <= HEAD || bytes[0] !== TAG || bytes[1] !== checksum(bytes, 2)) throw unreadable();
    const count = bytes[2]! * 2 ** 16 + bytes[3]! * 2 ** 8 + bytes[4]!,
      from = new BitReader(bytes.subarray(HEAD)),
      changes = new ChangeReader(from),
      frames: CarFrame[] = [];
    let time = 0;
    for (let i = 0; i < count && !from.over; i++) {
      changes.next();
      const frame = readFrame(changes);
      // The time in a frame starts over now and then, but laps may be longer.
      time += (((frame.time - time) % TIME_TURN) + TIME_TURN) % TIME_TURN;
      frame.time = time;
      frames.push(frame);
    }
    if (count === 0 || !from.whole) throw unreadable();
    return new GhostLap(bytes, frames);
  }

  /** About 20 KB per minute of driving. */
  toBytes(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice();
  }

  /** The same as text, a third longer, so that `JSON.stringify` works. */
  toJSON(): string {
    let text = '';
    for (const byte of this.bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }
}

const unreadable = (): Error => new Error('This is no ghost lap, or it is damaged');

function fromText(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export interface GhostRecorderOptions {
  /** Time between two frames in seconds. In between, the ghost drives a smooth line. */
  readonly interval?: number;
}

/**
 * Records a car, to race against it later.
 *
 * ```ts
 * const recorder = new GhostRecorder(car);
 * recorder.record(deltaSeconds); // every frame, after the update
 * const lap = recorder.finish(); // on the line. The next lap starts right there
 * localStorage.setItem('best', JSON.stringify(lap));
 * ```
 */
export class GhostRecorder {
  private readonly car: CarSimulation;
  private readonly interval: number;
  /** Each with the numbers it is written as, and how many bits they take. Packed up at the end, so that `back` can drop some. */
  private frames: { readonly time: number; readonly placed: number; readonly codes: Uint32Array }[] = [];
  private clock = 0;
  /** What to add to the jumps the car counts, because those that were taken back do not count. */
  private undone = 0;

  constructor(car: Packable, { interval = 1 / 20 }: GhostRecorderOptions = {}) {
    if (!(interval > 0)) throw new RangeError('`interval` must be above 0');
    this.car = simulationOf(car);
    this.interval = interval;
  }

  /** Seconds since the recording began, without what was taken back. */
  get time(): number {
    return this.clock;
  }

  /** Call after each update while driving. */
  record(dt: number): void {
    if (!(dt > 0 && dt < Infinity)) return;
    this.clock += dt;
    const last = this.frames.at(-1);
    // A little early rather than a whole frame late.
    if (!last || this.clock - last.time >= this.interval - dt / 2) this.remember();
  }

  private remember(): void {
    const frame = captureFrame(this.car, this.clock),
      codes: number[] = [];
    frame.placed = (frame.placed + this.undone) % 8;
    // No number takes more than 27 bits, which leaves five to say how many.
    writeFrame(frame, { put: (code, bits) => void codes.push(code * 32 + bits) });
    this.frames.push({ time: this.clock, placed: frame.placed, codes: Uint32Array.from(codes) });
  }

  /**
   * Takes back the last seconds, such as those that a `Rewind` took back from the car. Recording then goes on from
   * there, as if they had never been. Past the beginning, it starts anew with the next frame.
   */
  back(seconds: number): void {
    if (!(seconds > 0)) return;
    if (seconds > this.clock) return this.clear();
    this.clock -= seconds;
    while (this.frames.length > 0 && this.frames.at(-1)!.time > this.clock) this.frames.pop();
    const last = this.frames.at(-1);
    // A reset in that time is undone as well. The car still counts it, and the ghost would jump.
    if (last) this.undone = (last.placed - (this.car.placed % 8) + 8) % 8;
  }

  /** Ends the lap here and returns it. The next one begins at once. */
  finish(): GhostLap {
    const last = this.frames.at(-1);
    if (!last || last.time < this.clock) this.remember();
    const out = new BitWriter(),
      changes = new ChangeWriter(out);
    for (const head of [TAG, 0]) out.put(head, 8);
    out.put(this.frames.length, 24);
    for (const { codes } of this.frames) {
      changes.next();
      for (const code of codes) changes.put(Math.floor(code / 32), code % 32);
    }
    const bytes = out.finish();
    bytes[1] = checksum(bytes, 2);
    this.clear();
    this.remember();
    return GhostLap.from(bytes);
  }

  /** Forgets the lap so far, such as after a reset. */
  clear(): void {
    this.frames = [];
    this.clock = this.undone = 0;
  }
}

export interface GhostCarOptions<P extends readonly CarPart[] = readonly CarPart[]> extends Omit<
  CarOptions<P>,
  'world'
> {
  /** How much of it shows, from 0 to 1. */
  readonly opacity?: number;
}

/** A ghost has no body to dent, and lights no road. */
const LIGHT: CarConfigInput = { softBody: { enabled: false }, lights: { beams: { enabled: false } } };

/**
 * Drives a recorded lap again: see-through, without a shadow, and nothing can touch it.
 *
 * ```ts
 * const ghost = new GhostCar(GhostLap.from(JSON.parse(text)), config, { opacity: 0.35 });
 * scene.add(ghost);
 * ghost.update(deltaSeconds); // every frame, or set ghost.time
 * ```
 */
export class GhostCar<const P extends readonly CarPart[] = readonly []> extends Car<P> {
  declare readonly simulation: PuppetSimulation;
  private readonly opacity: number;
  /** Materials of your own model, which other cars may wear as well. */
  private readonly shared: ReadonlySet<Material>;
  private veil: Veil;
  private readonly frame = new CarFrame();
  private from: CarFrame | null = null;
  /** Number of the frame that was passed last. */
  private place = 0;
  private now = 0;

  /** @throws {CarConfigError} if the config is invalid. */
  constructor(
    readonly lap: GhostLap,
    config: CarConfigInput | readonly CarConfigInput[] = {},
    options: GhostCarOptions<P> = {},
  ) {
    const { model } = options,
      shared = materialsIn(model ? [model.body, ...((model.wheels ?? []) as readonly Object3D[])] : []);
    super([...[config].flat(), LIGHT], options);
    this.shared = shared;
    this.opacity = clamp01(options.opacity ?? 0.35);
    this.veil = new Veil(this.view, this.opacity, shared);
    this.show(0);
  }

  protected override createSimulation(config: CarConfig, world: VehicleWorld, parts?: readonly CarPart[]) {
    return new PuppetSimulation(config, world, parts);
  }

  /** Seconds since the start of the lap. Set it to show the car as it was then. After the end it rolls to a stop. */
  get time(): number {
    return this.now;
  }
  set time(seconds: number) {
    if (Number.isFinite(seconds)) this.show(Math.max(0, seconds));
  }

  /** Drives on by this many seconds. */
  override update(dt: number): void {
    this.time += dt;
  }

  override configure(...changes: readonly CarConfigInput[]): void {
    this.veil.dispose();
    super.configure(...changes);
    this.veil = new Veil(this.view, this.opacity, this.shared);
    this.render(0);
  }

  override render(dt: number): void {
    super.render(dt);
    if (!this.disposed) this.veil.update();
  }

  private show(time: number): void {
    if (this.disposed) return;
    const { frames } = this.lap,
      passed = time - this.now;
    while (this.place > 0 && frames[this.place]!.time > time) this.place--;
    while (this.place + 1 < frames.length && frames[this.place + 1]!.time <= time) this.place++;
    const from = frames[this.place]!,
      last = this.from,
      jumped = !last || Math.abs(passed) > 0.5 || (from !== last && wayBetween(last, from) === 'jumped');
    trace(from, frames[this.place - 1] ?? null, frames[this.place + 1] ?? null, time, this.frame);
    this.now = time;
    this.from = from;
    if (jumped) this.view.jump();
    try {
      this.simulation.show(this.frame, passed, jumped);
    } finally {
      this.render(Math.abs(passed));
    }
  }

  override dispose(): void {
    if (!this.disposed) this.veil.dispose();
    super.dispose();
  }
}
