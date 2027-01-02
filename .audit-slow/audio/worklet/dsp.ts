import type { FiringOrder } from '../FiringOrder.js';

export class Noise {
  constructor(private seed: number) {}
  /** -1..1 */
  next(): number {
    return this.unit() * 2 - 1;
  }
  /** 0..1 */
  unit(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s;
    return (s >>> 0) / 4294967296;
  }
}

/** Glides to a target, which hides the steps between game updates. */
export class Smooth {
  value = 0;
  target = 0;
  private readonly k: number;
  constructor(seconds: number, rate: number) {
    this.k = 1 - Math.exp(-1 / (seconds * rate));
  }
  next(): number {
    return (this.value += (this.target - this.value) * this.k);
  }
}

export class OnePole {
  private k = 0;
  private z = 0;
  constructor(frequency: number, rate: number) {
    this.tune(frequency, rate);
  }
  tune(frequency: number, rate: number): void {
    this.k = 1 - Math.exp((-2 * Math.PI * frequency) / rate);
  }
  low(x: number): number {
    return (this.z += (x - this.z) * this.k);
  }
}

/** Two-pole band-pass with unity gain at its centre. Stays below Nyquist, where it would become unstable. */
export class Resonator {
  private readonly b: number;
  private readonly a1: number;
  private readonly a2: number;
  private z1 = 0;
  private z2 = 0;
  constructor(frequency: number, q: number, rate: number) {
    const w = 2 * Math.PI * Math.min(frequency / rate, 0.45),
      alpha = Math.sin(w) / (2 * q),
      a0 = 1 + alpha;
    this.b = alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b * x + this.z1;
    this.z1 = -this.a1 * y + this.z2;
    this.z2 = -this.b * x - this.a2 * y;
    return y;
  }
}

/** An exponentially decaying hit. */
export class Burst {
  private level = 0;
  private readonly k: number;
  constructor(seconds: number, rate: number) {
    this.k = Math.exp(-1 / (seconds * rate));
  }
  hit(strength: number): void {
    this.level = Math.max(this.level, strength);
  }
  next(): number {
    return (this.level *= this.k) < 1e-6 ? (this.level = 0) : this.level;
  }
}

/** Resamples the engine's fixed 48 kHz to the rate of the audio context. */
export class Ear {
  private readonly l = [0, 0, 0, 0];
  private readonly r = [0, 0, 0, 0];
  private position = 1;
  constructor(private readonly step: number) {}

  read(engine: FiringOrder, left: Float32Array, right: Float32Array): void {
    const frames = left.length;
    if (this.step === 1) {
      for (let done = 0; done < frames;) {
        const n = Math.min(512, frames - done),
          samples = engine.render(n);
        for (let i = 0; i < n; i++) {
          left[done + i] = samples[2 * i]!;
          right[done + i] = samples[2 * i + 1]!;
        }
        done += n;
      }
      return;
    }
    // Render exactly what this block consumes; the fraction carries over.
    let needed = Math.floor(this.position + this.step * (frames - 1)),
      chunk = needed > 0 ? engine.render(Math.min(1024, needed)) : null,
      used = 0;
    const { l, r } = this;
    for (let i = 0; i < frames; i++) {
      while (this.position >= 1) {
        if (chunk && used * 2 >= chunk.length) {
          needed -= used;
          used = 0;
          chunk = engine.render(Math.max(1, Math.min(1024, needed)));
        }
        l.shift();
        r.shift();
        l.push(chunk ? chunk[used * 2]! : 0);
        r.push(chunk ? chunk[used * 2 + 1]! : 0);
        used++;
        this.position--;
      }
      left[i] = cubic(l, this.position);
      right[i] = cubic(r, this.position);
      this.position += this.step;
    }
  }
}

function cubic(h: readonly number[], t: number): number {
  const a = h[0]!,
    b = h[1]!,
    c = h[2]!,
    d = h[3]!;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
