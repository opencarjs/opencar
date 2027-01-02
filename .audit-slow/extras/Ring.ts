import { DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBuffer } from 'three';

interface Part {
  start: number;
  count: number;
}

/**
 * A fixed number of equal records in one buffer on the graphics card. New ones take the place of the oldest, and only
 * what changed is sent.
 */
export class Ring {
  readonly data: Float32Array;
  readonly buffer: InterleavedBuffer;
  /** How many were ever written. The record with number `n` sits at place `n % most`. */
  count = 0;
  /** First record that changed since the last `send`, and since the last time the graphics card took any. */
  private changed = Infinity;
  private waiting = Infinity;
  /** Used again and again, so that sending makes no garbage. */
  private readonly end: Part = { start: 0, count: 0 };
  private readonly start: Part = { start: 0, count: 0 };

  /**
   * @param most records that fit in
   * @param size of a record, in numbers
   * @param vertices that share a record. 0 if it belongs to a whole instance
   */
  constructor(
    readonly most: number,
    readonly size: number,
    vertices: number,
  ) {
    this.data = new Float32Array(most * size);
    this.buffer =
      vertices > 0
        ? new InterleavedBuffer(this.data, size / vertices)
        : new InstancedInterleavedBuffer(this.data, size);
    this.buffer.setUsage(DynamicDrawUsage);
  }

  /** Makes room for a new record and returns its number. */
  take(): number {
    this.touch(this.count);
    return this.count++;
  }

  /** Whether a record is still there, and not written over yet. */
  holds(record: number): boolean {
    return record >= 0 && this.count - record <= this.most;
  }

  /** Where in `data` a record begins. */
  at(record: number): number {
    return (record % this.most) * this.size;
  }

  touch(record: number): void {
    this.changed = Math.min(this.changed, record);
  }

  /** Hands over what changed. Call it once per frame. */
  send(): void {
    if (this.changed >= this.count) return;
    const { buffer, end, start, most, size } = this;
    // three empties the list once it has sent it. While nothing is drawn, changes pile up.
    this.waiting = buffer.updateRanges.length > 0 ? Math.min(this.waiting, this.changed) : this.changed;
    this.changed = Infinity;
    const length = Math.min(this.count - this.waiting, most),
      first = (this.count - length) % most,
      straight = Math.min(length, most - first);
    end.start = first * size;
    end.count = straight * size;
    start.count = (length - straight) * size;
    start.start = 0;
    buffer.updateRanges.length = 0;
    buffer.updateRanges.push(end);
    if (start.count > 0) buffer.updateRanges.push(start);
    buffer.needsUpdate = true;
  }
}
