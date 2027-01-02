import { clamp } from '../physics/math.js';

/** How a number travels: as one of `2 ** bits` steps. Zero always arrives as exactly zero. */
export interface Scale {
  readonly bits: number;
  /** Anything larger is cut off here. */
  readonly most: number;
  /** Goes below zero as well, just as far. */
  readonly signed?: boolean;
  /** Puts the steps closer together near zero, where they matter more. */
  readonly fine?: boolean;
}

const stepsOf = ({ bits, signed }: Scale): number => (signed ? 2 ** (bits - 1) : 2 ** bits) - 1;
/** The code that stands for zero. */
export const zeroOf = (scale: Scale): number => (scale.signed ? stepsOf(scale) : 0);

export function toCode(value: number, scale: Scale): number {
  const { most, signed, fine } = scale,
    // A car whose physics went wrong must not take the cars of others along.
    share = clamp(Number.isNaN(value) ? 0 : value / most, signed ? -1 : 0, 1),
    bent = fine ? Math.sign(share) * Math.sqrt(Math.abs(share)) : share;
  return Math.round(bent * stepsOf(scale)) + zeroOf(scale);
}

export function fromCode(code: number, scale: Scale): number {
  const bent = Math.min(1, (code - zeroOf(scale)) / stepsOf(scale));
  return scale.most * (scale.fine ? bent * Math.abs(bent) : bent);
}

/** Writes numbers one after another, each with just the bits it needs. */
export class BitWriter {
  private bytes = new Uint8Array(64);
  /** Bits written so far. */
  private at = 0;

  put(code: number, bits: number): void {
    if (this.at + bits > this.bytes.length * 8) {
      const more = new Uint8Array(this.bytes.length * 2);
      more.set(this.bytes);
      this.bytes = more;
    }
    for (let left = bits; left > 0;) {
      const room = 8 - (this.at % 8),
        now = Math.min(room, left),
        byte = Math.floor(this.at / 8);
      // No shifts here, because they only work on 32 bits.
      const piece = Math.floor(code / 2 ** (left - now)) % 2 ** now;
      this.bytes[byte] = this.bytes[byte]! | (piece << (room - now));
      this.at += now;
      left -= now;
    }
  }

  /** What was written, in whole bytes. */
  finish(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice(0, Math.ceil(this.at / 8));
  }
}

/** Reads what a {@link BitWriter} wrote. Past the end it finds zeros. */
export class BitReader {
  private at = 0;

  constructor(private readonly bytes: Uint8Array) {}

  take(bits: number): number {
    let code = 0;
    for (let left = bits; left > 0;) {
      const room = 8 - (this.at % 8),
        now = Math.min(room, left),
        byte = this.bytes[Math.floor(this.at / 8)] ?? 0;
      code = code * 2 ** now + ((byte >> (room - now)) & (2 ** now - 1));
      this.at += now;
      left -= now;
    }
    return code;
  }

  /** Whether it was read past the end. */
  get over(): boolean {
    return this.at > this.bytes.length * 8;
  }

  /** Whether exactly everything was read, up to the last byte. */
  get whole(): boolean {
    return Math.ceil(this.at / 8) === this.bytes.length;
  }
}

/** A short sum over some bytes, which tells damaged and foreign ones from ours. */
export function checksum(bytes: Uint8Array, from: number): number {
  let sum = 0x5a;
  for (let i = from; i < bytes.length; i++) {
    sum ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit++) sum = sum & 0x80 ? ((sum << 1) ^ 0x07) & 0xff : sum << 1;
  }
  return sum;
}

/** Ones in front of a difference that is too large to be written as one. */
const ESCAPE = 12;

/**
 * Guesses each number of a frame from the two frames before. In a recording, the differences from that take a third
 * of the room. Only exact arithmetic here: every browser has to come to the same guess.
 */
class Foresight {
  private at = 0;
  private readonly last: number[] = [];
  private readonly change: number[] = [];
  /** How far off the guesses for each number usually are. */
  private readonly usual: number[] = [];

  /** Goes back to the first number, for the next frame. */
  next(): void {
    this.at = 0;
  }

  guess(bits: number): number {
    const last = this.last[this.at] ?? 0;
    // Only the finest numbers go on as they did. Coarse ones mostly stay where they are.
    return bits > ESCAPE ? clamp(last + (this.change[this.at] ?? 0), 0, 2 ** bits - 1) : last;
  }

  /** Bits that are always written of a difference. */
  get room(): number {
    const usual = this.usual[this.at] ?? 0;
    let bits = 0;
    for (let size = 1.5; size < usual; size *= 2) bits++;
    return bits;
  }

  learn(code: number, off: number): void {
    const { at } = this;
    this.change[at] = code - (this.last[at] ?? code);
    this.last[at] = code;
    this.usual[at] = (this.usual[at] ?? off) * 0.75 + off * 0.25;
    this.at++;
  }
}

/** Writes frame after frame in little room. Call {@link next} before each. */
export class ChangeWriter {
  private readonly foresight = new Foresight();

  constructor(private readonly out: BitWriter) {}

  next(): void {
    this.foresight.next();
  }

  put(code: number, bits: number): void {
    const { foresight, out } = this,
      change = code - foresight.guess(bits),
      // Small ones first, whichever way they go: 0, -1, 1, -2, 2 ...
      off = change < 0 ? -2 * change - 1 : 2 * change,
      { room } = foresight,
      ones = Math.floor(off / 2 ** room);
    for (let i = 0; i < Math.min(ones, ESCAPE); i++) out.put(1, 1);
    if (ones < ESCAPE) {
      out.put(0, 1);
      out.put(off % 2 ** room, room);
    } else out.put(code, bits);
    foresight.learn(code, off);
  }
}

/** Reads what a {@link ChangeWriter} wrote. */
export class ChangeReader {
  private readonly foresight = new Foresight();

  constructor(private readonly from: BitReader) {}

  next(): void {
    this.foresight.next();
  }

  take(bits: number): number {
    const { foresight, from } = this,
      guess = foresight.guess(bits),
      { room } = foresight;
    let ones = 0;
    while (ones < ESCAPE && from.take(1) === 1) ones++;
    let off = ones * 2 ** room + (ones < ESCAPE ? from.take(room) : 0),
      code = guess + (off % 2 === 1 ? -(off + 1) / 2 : off / 2);
    if (ones === ESCAPE) {
      code = from.take(bits);
      off = code < guess ? 2 * (guess - code) - 1 : 2 * (code - guess);
    }
    // Only damaged data leads out of its limits.
    code = clamp(code, 0, 2 ** bits - 1);
    foresight.learn(code, off);
    return code;
  }
}
