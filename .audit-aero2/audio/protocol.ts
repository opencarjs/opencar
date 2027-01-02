/** What the car tells the audio thread every frame. Plain numbers, so it clones cheaply. */
export interface SoundState {
  rpm: number;
  /** Throttle after all electronics, 0..1. */
  throttle: number;
  cut: boolean;
  ignition: boolean;
  /** Seconds until the next update, roughly. */
  interval: number;
  /** Tooth-mesh frequency of the gear in use, in Hz. */
  gearMesh: number;
  /** Tooth-mesh frequency of the final drive, in Hz. */
  finalMesh: number;
  /** Turns per second of the output shaft. */
  shaftRate: number;
  /** Transmitted torque, 0..1 of engine peak. Negative on the overrun. */
  driveLoad: number;
  /** 0 is helical, 1 straight-cut. */
  straightCut: number;
  /** How badly the engine runs, 0..1: it knocks and misses beats. */
  roughness: number;
  /** Gears grinding against each other, 0..1. */
  grind: number;
  /** Loose gears rattling, 0..1. */
  rattle: number;
  /** Road speed in m/s. */
  speed: number;
  /** Speed of the air past the car in m/s. */
  airSpeed: number;
  /** Per wheel: how hard it squeals, 0..1. */
  squeal: readonly number[];
  /** Per wheel: load relative to rest. */
  load: readonly number[];
  /** Per wheel: how hard it thumps once per turn, 0..1, from a flat spot or a burst tire. */
  thump: readonly number[];
  /** Per wheel: turns per second. */
  wheelRate: readonly number[];
  /** Share of wheels on the ground, 0..1. */
  contact: number;
  /** Average looseness of the ground, 0..1. */
  looseness: number;
  /** How wet the ground is under the tires, 0..1. */
  wetness: number;
}

export interface SoundLevels {
  readonly engine: number;
  readonly whine: number;
  readonly shift: number;
  readonly rattle: number;
  readonly squeal: number;
  readonly squealPitch: number;
  readonly roll: number;
  readonly wind: number;
  readonly impact: number;
  readonly indicator: number;
}

export type SoundMessage =
  | { readonly type: 'state'; readonly state: SoundState }
  | { readonly type: 'levels'; readonly levels: SoundLevels }
  | {
      readonly type: 'engine';
      /** Compiled, so the audio thread does not have to. Raw bytes only where a module cannot be sent. */
      readonly program: WebAssembly.Module | ArrayBuffer;
      readonly snapshot: ArrayBuffer;
    }
  | { readonly type: 'shift'; readonly strength: number }
  | { readonly type: 'impact'; readonly strength: number }
  | { readonly type: 'blowout' }
  /** A window cracking or breaking out. */
  | { readonly type: 'glass'; readonly strength: number }
  | { readonly type: 'kerb'; readonly wheel: number; readonly strength: number }
  /** The indicator relay closing or opening. */
  | { readonly type: 'tick'; readonly on: boolean }
  | { readonly type: 'stop' };

/** The audio thread's answer when a compiled module did not survive the trip. */
export const NEEDS_BYTES = 'needs-bytes';
