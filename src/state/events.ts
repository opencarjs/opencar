import type { Vector3 } from 'three';

import type { EngineCondition, Fluid, LightSwitch, LightSwitches } from './carState.js';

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

export type LeakCause = 'impact' | 'command';
/** What harmed the engine: its own heat, missing oil, too many revs, a crash, or your own call. */
export type EngineDamageCause = 'heat' | 'oil' | 'overRev' | 'impact' | 'command';
/** What broke a gear: a gearbox that ran too hot or without fluid, or your own call. */
export type GearBreakCause = 'heat' | 'fluid' | 'command';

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
  /** Everything was repaired: body, tires, engine, gearbox and fluids. */
  repair: Record<string, never>;
  /** A light switch moved. For what is lit at any moment, watch `state.lamps`. */
  lights: LightsEvent;
  /** A new tire was fitted with `repairTires`. */
  tireRepair: { readonly wheel: WheelIndex };
  /** A locked wheel ground a flat spot into its tire. Fired once per tire until it is repaired. */
  flatSpot: { readonly wheel: WheelIndex; readonly depth: number };
  /** A part changed its state, by command, by itself or in a crash. */
  part: { readonly part: string; readonly from: string; readonly to: string };
  /** A fluid started to leak. */
  leak: { readonly fluid: Fluid; readonly cause: LeakCause };
  /** A leak was sealed and the fluid filled up with `refill`. */
  refill: { readonly fluid: Fluid };
  /** The engine got worse. */
  engineDamage: { readonly condition: Exclude<EngineCondition, 'healthy'>; readonly cause: EngineDamageCause };
  /** A gear broke. Selecting it now gives no drive. */
  gearBreak: { readonly gear: number; readonly cause: GearBreakCause };
  /** A tire burst. */
  blowout: { readonly wheel: WheelIndex; readonly cause: BlowoutCause };
}

export type CarEventName = keyof CarEventMap;
export type CarEventListener<K extends CarEventName> = (event: CarEventMap[K]) => void;
/** Any event, together with its name. Checking `name` also narrows `event`. */
export type CarEvent = {
  readonly [K in CarEventName]: { readonly name: K; readonly event: CarEventMap[K] };
}[CarEventName];
export type AnyCarEventListener = (event: CarEvent) => void;
