import type { Vector3 } from 'three';

import type { Attitude, LightSwitch, LightSwitches, Wind } from './carState.js';

export interface CollisionEvent {
  /** Centre of the impact in world space. Reused between events: copy it to keep it. */
  readonly point: Vector3;
  /** Direction of the push on the car, away from the obstacle. Reused between events. */
  readonly normal: Vector3;
  /** Closing speed in m/s. */
  readonly speed: number;
  /**
   * Momentum the obstacle gave the car along `normal` in this step, in N*s, without friction.
   * Push your own dynamic objects with `-normal * impulse` at `point`.
   */
  readonly impulse: number;
  readonly surface: string;
  /** Whatever the world attached to the hit, such as a mesh. */
  readonly object: unknown;
}

/** Front left, front right, rear left, rear right. */
export type WheelIndex = 0 | 1 | 2 | 3;
/** What burst a tire: too much heat, a hit that reached the rim, tread worn through, or your own call. */
export type BlowoutCause = 'heat' | 'impact' | 'wear' | 'command';

/** A light switch that moved. */
export type LightsEvent = {
  readonly [K in LightSwitch]: {
    readonly switch: K;
    readonly from: LightSwitches[K];
    readonly to: LightSwitches[K];
  };
}[LightSwitch];

export interface CarEventMap {
  /** A gear engaged. `0` is neutral, `-1` reverse. */
  shift: { readonly from: number; readonly to: number };
  /** Bodywork touched something. Fired at most once per physics step, for the object hit hardest. */
  collision: CollisionEvent;
  /** The engine died from being dragged below `engine.stallRpm`. */
  stall: Record<string, never>;
  /** The starter brought a dead engine back. */
  start: Record<string, never>;
  /** Body damage and tires were repaired. */
  repair: Record<string, never>;
  /** A light switch moved. For what is lit at any moment, watch `state.lamps`. */
  lights: LightsEvent;
  /** A new tire was fitted with `repairTires`. */
  tireRepair: { readonly wheel: WheelIndex };
  /** A locked wheel ground a flat spot into its tire. Fired once per tire until it is repaired. */
  flatSpot: { readonly wheel: WheelIndex; readonly depth: number };
  /** A part changed its state, by command, by itself or in a crash. */
  part: { readonly part: string; readonly from: string; readonly to: string };
  /** The car came into or out of another's draft. Your game sends this, see `car.emit`. */
  draft: { readonly strength: number };
  /** The wind changed. Your game sends this, see `car.emit`. */
  wind: Wind;
  /** Air got under the nose and is throwing the car over. Fired once until it is upright again. */
  blowover: { readonly speed: number };
  /** The car is rolling over. Fired once until it is upright again. */
  rollover: { readonly towards: 'left' | 'right' | 'front' | 'rear'; readonly speed: number };
  /** The car came to lie another way up. */
  attitude: { readonly from: Attitude; readonly to: Attitude };
  /** A wheel hit a kerb: rolling onto it, or sliding into it sideways. */
  kerb: { readonly wheel: WheelIndex; readonly speed: number; readonly from: 'front' | 'side' };
  /** A tire burst. */
  blowout: { readonly wheel: WheelIndex; readonly cause: BlowoutCause };
}

/** Events that come from your game rather than from the car. */
export type GameEventName = 'draft' | 'wind';
export interface GameEventMap {
  draft: { readonly strength: number };
  /** Leave out `gusts` for a steady wind. */
  wind: { readonly velocity: Wind['velocity']; readonly gusts?: number };
}
export type CarEventName = keyof CarEventMap;
export type CarEventListener<K extends CarEventName> = (event: CarEventMap[K]) => void;
/** Any event, together with its name. Checking `name` also narrows `event`. */
export type CarEvent = {
  readonly [K in CarEventName]: { readonly name: K; readonly event: CarEventMap[K] };
}[CarEventName];
export type AnyCarEventListener = (event: CarEvent) => void;
