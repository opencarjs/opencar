import { Vector3 } from 'three';

import { clamp, ease } from '../physics/math.js';
import { CarFrame, TIME_TURN } from './CarFrame.js';
import { trace, turnBetween, turnBy, wayBetween } from './motion.js';

/** Frames that wait to be shown, and delays that are remembered, at most. */
const MOST = 64,
  REMEMBERED = 40;
/** Of the packets, this share should be there when they are needed. For the others, the car coasts a moment. */
const IN_TIME = 0.9;
/** Seconds behind the first packet, before anything is known about the connection. */
const FIRST_DELAY = 0.1;
/** Pictures that take longer than this, in s, were held up by something else, such as shaders that compile. */
const STUCK = 0.2;
/** The picture does not catch up with more than this, in s, by playing faster. It skips it. */
const SKIP = 0.5;
/** A packet whose time is off by more than this, in s, is from another time: a forgery, or a sender that started over. */
const STRAY = 2;
/** Further off than this, in metres and radians, a car jumps to where it should be instead of gliding there. */
const FAR = 5,
  ASKEW = 1.5;

/** Acceleration that a correction may cost, in m/s^2, unless it would take too long. */
const GENTLE = 12;

/**
 * Turns packets that come late, twice, in the wrong order or never into a smooth drive. It plays a little in the
 * past, so that there is usually a frame on either side to draw the line between. The clocks of sender and receiver
 * may say anything: only how evenly they run matters.
 */
export class Playback {
  /** The car as it is to be shown. */
  readonly frame = new CarFrame();
  /** In the order they were sent. */
  private frames: CarFrame[] = [];
  /** The receiver's clock: the time that `update` was told about. */
  private clock = 0;
  /** Length of the last picture, in s. */
  private beat = 0;
  /** When the last good packet came. */
  private heard = 0;
  /** How far behind this clock the picture should be, in s. Negative if the other clock is ahead. */
  private wanted = 0;
  /** For each of the last packets, how far behind this clock the picture had to be for it to be in time. */
  private needed: number[] = [];
  /** For each of the last packets, how far its own time was behind this clock. */
  private behind: number[] = [];
  /** Packets in a row that came from another time, with the clock when they did. */
  private strays: { readonly frame: CarFrame; readonly at: number }[] = [];
  /** Moment on the sender's clock that is shown, or null before the first packet. */
  private now: number | null = null;
  /** How much faster than real time it plays, to catch up. */
  private haste = 0;
  /** The last frame that was passed, the one before it, and the one that comes next, if it is there. */
  private from: CarFrame | null = null;
  private before: CarFrame | null = null;
  private to: CarFrame | null = null;
  /** What the picture is still off by after a surprise, and how fast that changes. */
  private readonly off = new Vector3();
  private readonly offSpeed = new Vector3();
  private readonly askew = new Vector3();
  private readonly askewSpeed = new Vector3();
  private readonly stale: Float64Array;
  /** How firmly that is pulled to zero, in 1/s. */
  private pull = 0;
  private readonly expected = new CarFrame();
  private readonly tmp = new Vector3();

  /** @param delay in s behind the quickest packets. Without one it follows the connection. */
  constructor(private readonly delay?: number) {
    this.stale = new Float64Array(this.frame.numbers.length);
  }

  /** Seconds since the last good packet. */
  get silence(): number {
    return this.clock - this.heard;
  }

  /** How far the picture is behind the newest packet, in s. */
  get lag(): number {
    return this.now === null ? 0 : this.frames.at(-1)!.time - this.now;
  }

  /** Takes a frame that just arrived. Returns whether it was of any use. */
  receive(frame: CarFrame): boolean {
    const newest = this.frames.at(-1);
    if (newest) {
      const expected = newest.time + this.clock - this.heard;
      // The time in a packet starts over now and then. What counts is the nearest one that fits.
      frame.time += Math.round((expected - frame.time) / TIME_TURN) * TIME_TURN;
      if (Math.abs(frame.time - expected) > STRAY) return this.stray(frame);
    }
    this.strays = [];
    return this.take(frame);
  }

  /** One stray packet means nothing. Three that fit together mean that the sender started over. */
  private stray(frame: CarFrame): boolean {
    const first = this.strays[0];
    if (first && Math.abs(frame.time - first.frame.time - (this.clock - first.at)) > STRAY) this.strays = [];
    this.strays.push({ frame, at: this.clock });
    if (this.strays.length < 3) return false;
    const { strays } = this;
    this.clear();
    strays.sort((a, b) => a.frame.time - b.frame.time);
    for (const { frame: each } of strays) this.take(each);
    return true;
  }

  /** Forgets everything, as if nothing had arrived yet. */
  clear(): void {
    this.frames = [];
    this.needed = [];
    this.behind = [];
    this.strays = [];
    this.now = this.from = this.before = this.to = null;
    this.haste = 0;
  }

  private take(frame: CarFrame): boolean {
    const { frames } = this;
    let place = frames.length;
    while (place > 0 && frames[place - 1]!.time > frame.time) place--;
    const last = frames[place - 1];
    if (last?.time === frame.time) return false;
    if (place === frames.length) this.heard = this.clock;
    remember(this.behind, this.clock - frame.time);
    // The line to this frame starts at the one before, and the next picture is the first that can use it.
    if (last) remember(this.needed, this.clock + this.beat - last.time);
    this.plan();
    // Too late: this moment was shown already.
    if (this.from && frame.time < this.from.time) return false;
    frames.splice(place, 0, frame);
    if (frames.length > MOST) frames.shift();
    return true;
  }

  /** Works out how far behind this clock the picture should be. */
  private plan(): void {
    const { needed, behind, delay } = this;
    if (delay !== undefined) this.wanted = Math.min(...behind) + delay;
    else if (needed.length === 0) this.wanted = behind[0]! + FIRST_DELAY;
    else {
      const sorted = [...needed].sort((a, b) => a - b);
      this.wanted = sorted[Math.floor((sorted.length - 1) * IN_TIME)]!;
    }
  }

  /**
   * Works out {@link frame} for the next picture. Returns null as long as nothing has arrived, and otherwise whether
   * the car got there by driving or by a jump.
   */
  update(dt: number): 'drove' | 'jumped' | null {
    const passed = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    this.clock += passed;
    this.beat = passed;
    // Packets that came while the page was stuck say nothing about the line. Nobody knows when they really came.
    if (passed > STUCK) this.needed = this.behind = [];
    if (this.frames.length === 0) return null;
    const goal = this.clock - this.wanted,
      now = this.now ?? goal,
      late = goal - now - passed,
      // Changes its pace so gently that nobody notices.
      haste = this.haste + (clamp(late, -0.1, 0.25) - this.haste) * ease(passed, 0.25),
      next = now + passed * (1 + haste),
      skips = Math.abs(late) > SKIP;
    this.haste = skips ? 0 : haste;
    this.now = skips ? goal : next;
    const how = this.show(this.now, next);
    if (how === 'jumped') {
      for (const each of [this.off, this.offSpeed, this.askew, this.askewSpeed]) each.set(0, 0, 0);
      this.stale.fill(0);
    }
    this.settle(passed);
    return how;
  }

  /** @param next the same as `now`, unless it skipped some time to catch up. Then the time it would be without that */
  private show(now: number, next: number): 'drove' | 'jumped' {
    const { frames, frame, from: last, before: lastBefore, to: lastTo } = this;
    let i = frames.length - 1;
    while (i > 0 && frames[i]!.time > now) i--;
    const from = frames[i]!,
      to = frames[i + 1] ?? null;
    if (from !== last) this.before = frames[i - 1] ?? (last && last.time < from.time ? last : null);
    this.from = from;
    this.to = to;
    frames.splice(0, Math.max(0, i - 1));
    trace(from, this.before, to, now, frame);
    if (!last || (from !== last && wayBetween(last, from) === 'jumped')) return 'jumped';

    // Passing the frame that was to come next is no surprise. Anything else may not fit what was shown so far.
    const planned = (lastTo !== null && from.time >= lastTo.time) || (from === last && to === lastTo);
    if (!planned || now !== next) {
      const { expected } = this;
      trace(last, lastBefore, lastTo, next, expected);
      this.off.add(expected.position).sub(frame.position);
      this.offSpeed.add(expected.velocity).sub(frame.velocity);
      turnBetween(frame.quaternion, turnBy(expected.quaternion, this.askew), this.askew);
      this.askewSpeed.add(expected.angularVelocity).sub(frame.angularVelocity);
      for (let n = 0; n < this.stale.length; n++)
        this.stale[n] = this.stale[n]! + expected.numbers[n]! - frame.numbers[n]!;
      if (this.off.length() > FAR || this.askew.length() > ASKEW) return 'jumped';
      // Small ones may go quickly. Large ones take their time, or the car would be thrown about.
      const far = this.off.length(),
        fast = this.offSpeed.length();
      this.pull = clamp(GENTLE / (fast + Math.sqrt(fast * fast + GENTLE * far) + 1e-9), 4, 12);
    }
    frame.position.add(this.off);
    frame.velocity.add(this.offSpeed);
    turnBy(frame.quaternion, this.askew);
    frame.angularVelocity.add(this.askewSpeed);
    for (let n = 0; n < this.stale.length; n++) frame.numbers[n] = frame.numbers[n]! + this.stale[n]!;
    return 'drove';
  }

  /** Lets what is off go to zero, like a spring with just enough damping not to swing. */
  private settle(dt: number): void {
    const { pull, tmp } = this,
      left = Math.exp(-pull * dt);
    for (const [off, speed] of [
      [this.off, this.offSpeed],
      [this.askew, this.askewSpeed],
    ] as const) {
      tmp.copy(speed).addScaledVector(off, pull);
      off.addScaledVector(tmp, dt).multiplyScalar(left);
      speed.addScaledVector(tmp, -pull * dt).multiplyScalar(left);
    }
    const fading = Math.exp(-dt / 0.06);
    for (let n = 0; n < this.stale.length; n++) this.stale[n]! *= fading;
  }
}

function remember(list: number[], value: number): void {
  list.push(value);
  if (list.length > REMEMBERED) list.shift();
}
