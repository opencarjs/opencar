import type { Vector3 } from 'three';

import type {
  Attitude,
  BodyPart,
  BodyPartCondition,
  ClutchCondition,
  Differential,
  EngineCondition,
  Fluid,
  FuelLevel,
  GearboxCondition,
  LightSwitch,
  LightSwitches,
  Rain,
  Wind,
} from './carState.js';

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
  /**
   * True when the car has not touched this object for a quarter of a second. The event repeats in every physics
   * step for as long as they touch, so count crashes and play sounds with this.
   */
  readonly first: boolean;
}
/** A collision as the bodywork reports it, before anybody knows whether it is a new one. */
export type Impact = Omit<CollisionEvent, 'first'>;

/** Front left, front right, rear left, rear right. */
export type WheelIndex = 0 | 1 | 2 | 3;
/** What burst a tire: too much heat, a hit that reached the rim, tread worn through, or your own call. */
export type BlowoutCause = 'heat' | 'impact' | 'wear' | 'command';

export type LeakCause = 'impact' | 'command';
/** What harmed the engine: its own heat, missing oil, too many revs, a crash, or your own call. */
export type EngineDamageCause = 'heat' | 'oil' | 'overRev' | 'impact' | 'command';
/** What broke a gear: a gearbox that ran too hot or without fluid, or your own call. */
export type GearBreakCause = 'heat' | 'fluid' | 'command';
/** What harmed the gearbox: heat, missing fluid, a gear that broke inside, a crash, a botched shift, or your own call. */
export type GearboxDamageCause = 'heat' | 'fluid' | 'gear' | 'impact' | 'shift' | 'command';
/** What harmed the clutch: slipping while hot, slipping for a long time, or your own call. */
export type ClutchDamageCause = 'heat' | 'wear' | 'command';
/** What broke a differential: a wheel that spun until it overheated, or your own call. */
export type DifferentialBreakCause = 'heat' | 'command';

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
  /** What was left of a burst tire came off the wheel, which now runs on its rim. */
  tireLost: { readonly wheel: WheelIndex };
  /** A tire has lost its tread, at least on one edge. Fired once per tire until it is repaired. */
  bald: { readonly wheel: WheelIndex };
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
  /** The gearbox got worse. */
  gearboxDamage: { readonly condition: Exclude<GearboxCondition, 'healthy'>; readonly cause: GearboxDamageCause };
  /** The clutch is worn, or burnt through. */
  clutchDamage: { readonly condition: Exclude<ClutchCondition, 'healthy'>; readonly cause: ClutchDamageCause };
  /** `car.load` put the car back into an earlier state. What changed shows in `car.state`. */
  load: Record<string, never>;
  /** A window cracked, or a piece of the body came off. */
  bodyPart: { readonly part: BodyPart; readonly from: BodyPartCondition; readonly to: BodyPartCondition };
  /** The tank became low or empty, or has enough again. */
  fuelLevel: { readonly from: FuelLevel; readonly to: FuelLevel };
  /** A differential broke. */
  differentialBreak: { readonly differential: Differential; readonly cause: DifferentialBreakCause };
  /** The car came into or out of another's draft. Your game sends this, see `car.emit`. */
  draft: { readonly strength: number };
  /** The wind changed. Your game sends this, see `car.emit`. */
  wind: Wind;
  /** It started or stopped raining. Your game sends this, see `car.emit`. */
  rain: Rain;
  /** An axle began to float on water. Fired once until both its tires have grip again. */
  aquaplaning: { readonly axle: 'front' | 'rear'; readonly speed: number };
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
export type GameEventName = 'draft' | 'wind' | 'rain';
export interface GameEventMap {
  draft: { readonly strength: number };
  /** Leave out `gusts` for a steady wind. */
  wind: { readonly velocity: Wind['velocity']; readonly gusts?: number };
  /** Depth of the water on the road and, on top of it, in puddles, in mm. */
  rain: { readonly water: number; readonly puddles?: number };
}
export type CarEventName = keyof CarEventMap;
export type CarEventListener<K extends CarEventName> = (event: CarEventMap[K]) => void;
/** Any event, together with its name. Checking `name` also narrows `event`. */
export type CarEvent = {
  readonly [K in CarEventName]: { readonly name: K; readonly event: CarEventMap[K] };
}[CarEventName];
export type AnyCarEventListener = (event: CarEvent) => void;
