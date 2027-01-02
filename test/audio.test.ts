import { describe, expect, it } from 'bun:test';

import { describeSound } from '../src/audio/CarAudio.js';
import { ENGINE_RATE, FiringOrder } from '../src/audio/FiringOrder.js';
import { wasmBase64 } from '../src/audio/worklet.generated.js';
import { CarSynth } from '../src/audio/worklet/CarSynth.js';
import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { run, simulate } from './helpers.js';

const wasm = Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0)).buffer,
  module = new WebAssembly.Module(wasm);
const build = (config: CarConfigInput = {}): FiringOrder => {
  const engine = new FiringOrder(module);
  engine.build(resolveCarConfig(config));
  return engine;
};
const record = (engine: FiringOrder, seconds: number): Float32Array => {
  const out = new Float32Array(Math.round(ENGINE_RATE * seconds));
  for (let i = 0; i < out.length; i += 512) {
    const n = Math.min(512, out.length - i),
      samples = engine.render(n);
    for (let j = 0; j < n; j++) out[i + j] = (samples[j * 2]! + samples[j * 2 + 1]!) / 2;
  }
  return out;
};
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
/** Strength of one frequency. */
const tone = (x: Float32Array, hz: number, rate = ENGINE_RATE): number => {
  let re = 0,
    im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length),
      a = (2 * Math.PI * hz * i) / rate;
    re += x[i]! * w * Math.cos(a);
    im += x[i]! * w * Math.sin(a);
  }
  return Math.hypot(re, im) / x.length;
};

describe('engine', () => {
  it('sounds at its firing frequency', () => {
    const engine = build();
    engine.hold(4000, 1, false, true, 0);
    record(engine, 1);
    const sound = record(engine, 1),
      firing = (4000 / 60) * 3;
    expect(tone(sound, firing)).toBeGreaterThan(5 * tone(sound, firing * 1.13));
  });

  it('obeys overrides', () => {
    type Overrides = NonNullable<NonNullable<NonNullable<CarConfigInput['audio']>['engine']>['overrides']>;
    const fingerprint = (overrides: Overrides): number | bigint => {
      const engine = build({ audio: { engine: { model: 'muscle-v8', overrides } } });
      engine.hold(3000, 1, false, true, 0);
      return Bun.hash(record(engine, 0.1));
    };
    const stock = fingerprint({});
    expect(fingerprint({})).toBe(stock);
    expect(fingerprint({ rasp: 2.5 })).not.toBe(stock);
    expect(fingerprint({ exhaust: [{ length: 0.4, diameter: 0.09 }] })).not.toBe(stock);
  });

  it('takes its rhythm from the configured cylinders', () => {
    const single = build({
      audio: { engine: { overrides: { cylinders: [{ fireAngle: 0, bank: 0, headerLength: 0.5 }] } } },
    });
    single.hold(3000, 1, false, true, 0);
    record(single, 0.5);
    // One cylinder fires every second turn: 25 Hz at 3000 rpm.
    const x = record(single, 1);
    expect(tone(x, 25) + tone(x, 75)).toBeGreaterThan(4 * (tone(x, 33) + tone(x, 85)));
  });

  it('continues identically after moving to another instance', () => {
    const a = build(),
      b = new FiringOrder(module);
    a.hold(3000, 0.7, false, true, 0);
    record(a, 0.3);
    b.restore(a.snapshot());
    expect(record(b, 0.3)).toEqual(record(a, 0.3));
  });
});

describe('car synth', () => {
  const synth = (rate: number): CarSynth => {
    const s = new CarSynth(rate);
    s.receive({ type: 'engine', program: module, snapshot: build().snapshot() });
    return s;
  };
  const play = (
    s: CarSynth,
    rate: number,
    seconds: number,
  ): readonly [Float32Array, Float32Array, Float32Array, Float32Array] => {
    const n = Math.ceil((rate * seconds) / 128) * 128,
      out = [0, 1, 2, 3].map(() => new Float32Array(n)) as [Float32Array, Float32Array, Float32Array, Float32Array];
    for (let i = 0; i < n; i += 128)
      s.process(
        ...(out.map((c) => c.subarray(i, i + 128)) as [Float32Array, Float32Array, Float32Array, Float32Array]),
      );
    return out;
  };

  it.each([44_100, 48_000, 96_000])('keeps the engine in tune at %i Hz', (rate) => {
    const s = synth(rate),
      state = { ...describeSound(simulate(), 1 / 60), rpm: 4000, throttle: 1 };
    for (let i = 0; i < 4; i++) {
      s.receive({ type: 'state', state });
      play(s, rate, 0.2);
    }
    s.receive({ type: 'state', state });
    const [left] = play(s, rate, 0.3);
    expect(tone(left, 200, rate)).toBeGreaterThan(3 * tone(left, 200 * 1.13, rate));
  });

  it('whines at the tooth-mesh frequency, louder with straight-cut gears', () => {
    const whine = (straightCut: number): { at: number; beside: number } => {
      const car = simulate({ audio: { transmission: { straightCut } } }, { speed: 20 });
      car.input.throttle = 0.8;
      run(car, 1.5, () => car.drivetrain.gear > 0 && !car.drivetrain.shifting && car.drivetrain.clutchEngagement === 1);
      const s = synth(48_000),
        state = describeSound(car, 1 / 60);
      for (let i = 0; i < 4; i++) {
        s.receive({ type: 'state', state });
        play(s, 48_000, 0.1);
      }
      const [, , gears] = play(s, 48_000, 0.3);
      return { at: tone(gears, state.gearMesh), beside: tone(gears, state.gearMesh * 1.07) };
    };
    const quiet = whine(0),
      loud = whine(1);
    expect(quiet.at).toBeGreaterThan(5 * quiet.beside);
    expect(loud.at).toBeGreaterThan(3 * quiet.at);
  });

  it('runs unevenly and knocks once the engine is damaged', () => {
    /** How much the loudness changes from turn to turn, and how strong the knock is next to the engine's own notes. */
    const listen = (health: number): { uneven: number; knock: number } => {
      const car = simulate();
      if (health < 1) car.damageEngine(1 - health);
      const s = synth(48_000),
        state = { ...describeSound(car, 1 / 60), rpm: 1500, throttle: 0.3 };
      const left = new Float32Array(48_000);
      for (let i = 0; i < 90; i++) {
        s.receive({ type: 'state', state });
        // 6 blocks of 128 are about a frame. The first half second is for settling.
        const [heard] = play(s, 48_000, 0.016);
        if (i >= 28) left.set(heard.subarray(0, Math.min(768, left.length - (i - 28) * 768)), (i - 28) * 768);
      }
      const beats: number[] = [];
      // One turn of the crank each.
      for (let i = 0; i + 1920 <= left.length; i += 1920) beats.push(rms(left.subarray(i, i + 1920)));
      const mean = beats.reduce((a, b) => a + b, 0) / beats.length;
      return {
        uneven: Math.sqrt(beats.reduce((sum, b) => sum + (b - mean) ** 2, 0) / beats.length) / mean,
        knock: tone(left, 437, 48_000) + tone(left, 423, 48_000),
      };
    };
    const healthy = listen(1),
      damaged = listen(0.25);
    expect(damaged.uneven).toBeGreaterThan(healthy.uneven * 1.5);
    expect(damaged.knock).toBeGreaterThan(healthy.knock * 1.5);
  });

  it('squeals only when the tires slide', () => {
    const car = simulate({}, { speed: 20 });
    run(car, 0.5);
    expect(Math.max(...describeSound(car, 1 / 60).squeal)).toBe(0);
    car.input.steer = 1;
    car.input.handbrake = 1;
    run(car, 0.8);
    expect(Math.max(...describeSound(car, 1 / 60).squeal)).toBeGreaterThan(0.5);
  });

  it('falls silent when the game stops updating it', () => {
    const s = synth(48_000);
    s.receive({ type: 'state', state: { ...describeSound(simulate(), 1 / 60), rpm: 3000, throttle: 1 } });
    expect(rms(play(s, 48_000, 0.2)[0])).toBeGreaterThan(0.01);
    play(s, 48_000, 2);
    expect(rms(play(s, 48_000, 0.2)[0])).toBe(0);
  });

  it('accepts raw bytes where a compiled module cannot be sent', () => {
    const s = new CarSynth(48_000);
    s.receive({ type: 'engine', program: wasm, snapshot: build().snapshot() });
    s.receive({ type: 'state', state: { ...describeSound(simulate(), 1 / 60), rpm: 3000, throttle: 1 } });
    expect(rms(play(s, 48_000, 0.2)[0])).toBeGreaterThan(0.01);
  });

  it.each([8_000, 48_000, 192_000])('stays stable through a crash at %i Hz', (rate) => {
    const s = new CarSynth(rate);
    s.receive({ type: 'state', state: describeSound(simulate(), 1 / 60) });
    s.receive({ type: 'impact', strength: 1.5 });
    const loud = play(s, rate, 0.1)[3];
    for (let i = 0; i < 10; i++) {
      s.receive({ type: 'state', state: describeSound(simulate(), 1 / 60) });
      play(s, rate, 0.2);
    }
    expect(loud.every(Number.isFinite)).toBe(true);
    expect(rms(play(s, rate, 0.1)[3])).toBeLessThan(rms(loud) / 50);
  });

  it('survives an engine without any torque', () => {
    const car = simulate({ engine: { torqueCurve: [[0, 0]], turbo: { enabled: false } } });
    expect(describeSound(car, 1 / 60).driveLoad).toBe(0);
  });
});

describe('tires and indicators', () => {
  const rate = 48_000;
  /** Loudness of the road channel over a second, with nothing else to hear. */
  const listen = (
    prepare: (synth: CarSynth) => void,
    change: Partial<ReturnType<typeof describeSound>> = {},
  ): number => {
    const synth = new CarSynth(rate),
      state = { ...describeSound(simulate(), 1 / 60), ...change },
      heard: number[] = [];
    for (let i = 0; i < 75; i++) {
      // The sound fades in first.
      if (i === 15) prepare(synth);
      synth.receive({ type: 'state', state });
      const [left, right, gears, road] = Array.from({ length: 4 }, () => new Float32Array(rate / 60));
      synth.process(left!, right!, gears!, road!);
      if (i >= 15) heard.push(...road!);
    }
    return rms(Float32Array.from(heard));
  };
  const nothing = (): void => undefined;

  it('hiss on a wet road, the more the faster, and hardly squeal there', () => {
    const rolling = { speed: 30, airSpeed: 0, wheelRate: [0, 0, 0, 0], contact: 1 },
      dry = listen(nothing, rolling);
    expect(listen(nothing, { ...rolling, wetness: 1 })).toBeGreaterThan(dry * 1.3);
    expect(listen(nothing, { ...rolling, speed: 8, wetness: 1 })).toBeLessThan(
      listen(nothing, { ...rolling, wetness: 1 }) / 2,
    );

    const slide = (water: number): ReturnType<typeof describeSound> => {
      const car = simulate({ assists: { abs: false } }, { speed: 25 });
      car.emit('rain', { water });
      car.input.brake = 1;
      run(car, 0.5);
      return describeSound(car, 1 / 60);
    };
    expect(slide(0).wetness).toBe(0);
    expect(slide(0.6).wetness).toBe(1);
    expect(Math.max(...slide(0.6).squeal)).toBeLessThan(Math.max(...slide(0).squeal) * 0.4);
  });

  it('bang when a tire bursts and tick when an indicator blinks', () => {
    const silence = listen(nothing),
      bang = listen((s) => s.receive({ type: 'blowout' })),
      tick = listen((s) => s.receive({ type: 'tick', on: true }));
    expect(bang).toBeGreaterThan(20 * tick);
    expect(tick).toBeGreaterThan(silence + 1e-4);
  });

  it('thump with a flat spot, but only while the wheel turns', () => {
    const car = simulate({}, { speed: 20 });
    expect(describeSound(car, 1 / 60).thump).toEqual([0, 0, 0, 0]);
    run(car, 0.5);
    car.wheels[2].tire.flatSpots.grind(0, 0.002);
    const { thump, wheelRate } = describeSound(car, 1 / 60);
    expect(thump.map((t) => t > 0)).toEqual([false, false, true, false]);
    expect(listen(nothing, { thump, wheelRate })).toBeGreaterThan(
      5 * listen(nothing, { thump, wheelRate: [0, 0, 0, 0] }) + 1e-4,
    );
  });
});
