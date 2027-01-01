import type { CarConfig, EngineSoundOverrides } from '../config/index.js';

/** Sample rate of the simulation's output. */
export const ENGINE_RATE = 48_000;

interface Exports {
  readonly memory: WebAssembly.Memory;
  _initialize(): void;
  fo_scratch(): number;
  fo_begin(): number;
  fo_set(value: number): number;
  fo_set_induction(blown: number, valve: number): void;
  fo_set_cross(after: number): void;
  fo_clear_cylinders(): void;
  fo_add_cylinder(angle: number, bank: number, header: number): void;
  fo_clear_exhaust(): void;
  fo_add_exhaust(length: number, diameter: number, loss: number, gain: number): void;
  fo_build(seed: number): number;
  fo_mix(microphone: number, volume: number, levelControl: number): void;
  fo_hold(rpm: number, gas: number, cut: number, ignition: number, glide: number): void;
  fo_click(strength: number): void;
  fo_misfire(cylinder: number, on: number): void;
  fo_render(frames: number): number;
}

/** Our option names against firing-order's field names. */
const NUMBER_FIELDS = {
  crossoverMix: 'crossMix',
  headerDiameter: 'headerDia',
  displacement: 'litres',
  boreStrokeRatio: 'boreStroke',
  compressionRatio: 'compression',
  breathing: 'breath',
  combustionVariation: 'burnVar',
  intakeRunnerLength: 'runnerLen',
  intakeDuctLength: 'ductLen',
  plenumVolume: 'plenum',
  boostPressure: 'boostBar',
  spoolTime: 'spool',
  whistle: 'whistle',
  rasp: 'steep',
  crackle: 'crackle',
  catalyst: 'catalyst',
  exhaustHiss: 'exNoise',
  intakeHiss: 'intakeHiss',
  exhaustLevel: 'exLevel',
  intakeLevel: 'inLevel',
  mechanicalLevel: 'mechLevel',
} as const satisfies { readonly [K in keyof EngineSoundOverrides]?: string };

const INDUCTION = { natural: 0, turbo: 1, supercharger: 2 } as const;
const RELIEF = { none: 0, blowOff: 1, flutter: 2 } as const;
const MICROPHONE = { outside: 0, engineBay: 1, cabin: 2 } as const;

/** The firing-order engine simulation, compiled to WebAssembly. */
export class FiringOrder {
  private readonly exports: Exports;

  constructor(module: WebAssembly.Module) {
    const nothing = (): number => 0;
    const instance = new WebAssembly.Instance(module, {
      wasi_snapshot_preview1: { fd_close: nothing, fd_seek: nothing, fd_write: nothing },
    });
    this.exports = instance.exports as unknown as Exports;
    this.exports._initialize();
  }

  /** Builds and calibrates the configured engine. Takes 50 to 250 ms, so never call it on the audio thread. */
  build(config: CarConfig, seed = 0): void {
    const x = this.exports,
      { model, overrides: o } = config.audio.engine;
    this.text(model);
    if (!x.fo_begin()) throw new Error(`Unknown engine model "${model}"`);
    this.number('idle', config.engine.idleRpm);
    this.number('redline', config.engine.limiterRpm);
    for (const key of Object.keys(NUMBER_FIELDS) as (keyof typeof NUMBER_FIELDS)[]) {
      const value = o[key];
      if (value !== undefined) this.number(NUMBER_FIELDS[key], value);
    }
    x.fo_set_induction(o.induction ? INDUCTION[o.induction] : -1, o.reliefValve ? RELIEF[o.reliefValve] : -1);
    if (o.crossoverAfter !== undefined) x.fo_set_cross(o.crossoverAfter);
    if (o.cylinders) {
      x.fo_clear_cylinders();
      for (const c of o.cylinders) x.fo_add_cylinder(c.fireAngle, c.bank, c.headerLength);
    }
    if (o.exhaust) {
      x.fo_clear_exhaust();
      for (const e of o.exhaust) x.fo_add_exhaust(e.length, e.diameter, e.lossFrequency, e.gain);
    }
    if (!x.fo_build(seed)) throw new Error(`Engine model "${model}" cannot run with these overrides`);
    this.mix(config);
    this.hold(config.engine.idleRpm, 0, false, true, 0);
  }

  mix(config: CarConfig): void {
    const { microphone, levelControl } = config.audio.engine;
    this.exports.fo_mix(MICROPHONE[microphone], 0.8, levelControl);
  }

  /** Follows a speed and throttle set from outside. `glide` is the time in seconds to reach them. */
  hold(rpm: number, gas: number, cut: boolean, ignition: boolean, glide: number): void {
    this.exports.fo_hold(rpm, gas, +cut, +ignition, glide);
  }

  /** The block ringing as a gear goes in. */
  click(strength: number): void {
    this.exports.fo_click(strength);
  }

  /** Renders up to 1024 interleaved stereo frames. The view is only valid until the next call. */
  render(frames: number): Float32Array {
    const pointer = this.exports.fo_render(frames);
    return new Float32Array(this.exports.memory.buffer, pointer, frames * 2);
  }

  /** Copies the whole machine state, so a built engine can be moved to another thread. */
  snapshot(): ArrayBuffer {
    return this.exports.memory.buffer.slice(0) as ArrayBuffer;
  }

  restore(snapshot: ArrayBuffer): void {
    const { memory } = this.exports,
      missing = snapshot.byteLength - memory.buffer.byteLength;
    if (missing > 0) memory.grow(missing / 65_536);
    new Uint8Array(memory.buffer).set(new Uint8Array(snapshot));
  }

  private number(field: string, value: number): void {
    this.text(field);
    if (!this.exports.fo_set(value)) throw new Error(`firing-order has no field "${field}"`);
  }

  private text(value: string): void {
    const start = this.exports.fo_scratch(),
      memory = new Uint8Array(this.exports.memory.buffer);
    for (let i = 0; i < value.length; i++) memory[start + i] = value.charCodeAt(i);
    memory[start + value.length] = 0;
  }
}
