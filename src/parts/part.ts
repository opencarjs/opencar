import type { Object3D, Vector3 } from 'three';

import type { CarConfig, Vec3 } from '../config/index.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import type { Saved } from '../physics/snapshot.js';
import type { LampName } from '../state/carState.js';
import type { Machine } from '../state/machine.js';
import type { LampMeshes } from '../view/lamps.js';

/** When a hit breaks a part. It then gets the event `'break'`. */
export interface Breakage {
  /** Where the part sits, in the car's frame: +X left, +Y up, +Z forward, in metres. May depend on the config. */
  readonly position: Vec3 | ((config: CarConfig) => Vec3);
  /** How near a hit must be. */
  readonly radius: number;
  /** Closing speed it takes, in m/s. */
  readonly speed: number;
}

export const breakagePoint = ({ position }: Breakage, config: CarConfig): Vec3 =>
  typeof position === 'function' ? position(config) : position;

/** What a part can see and do. */
export interface PartContext<S extends string = string, E extends string = string> {
  readonly simulation: CarSimulation;
  /** The state of this part's own machine. */
  readonly state: S;
  /** Sends an event to this part's own machine. Returns whether its state changed. */
  send(event: E): boolean;
  /** Pushes the car for one physics step. Force in N and point in m, both in the car's frame. */
  applyForce(force: Vector3, point: Vector3): void;
}

export interface PartView {
  /** Drawn on the car, in the car's frame. Moves along when the body under it is dented. */
  readonly object: Object3D;
  /** Meshes of this part that light up. */
  readonly lamps?: LampMeshes;
  /** Set if they are the left (0) or right (1) headlamp. They then dim with `simulation.headlamps`. */
  readonly headlamp?: 0 | 1;
  /** Called once per rendered frame. */
  update?(): void;
  /** Called when the car is disposed or drawn anew. Free your geometries and materials here. */
  dispose?(): void;
}

/** What `create` returns: one car's own copy of the part. */
export interface PartInstance {
  /** Called on every physics step, before forces act. */
  step?(dt: number): void;
  /** Plain data for `car.save()`, if the part has something that its state does not say. */
  save?(): Saved;
  /** Takes back what `save` gave. Not called for saves from before the part was fitted. */
  load?(saved: Saved): void;
  /** Called only if the car is drawn, and again whenever its looks change. */
  view?(): PartView;
}

/**
 * Something added to a car: a script, a moving part, or both. The same definition can serve many cars,
 * because each car calls `create` for itself.
 */
export interface CarPart<N extends string = string, S extends string = string, E extends string = string> {
  /** Names it in `car.state.parts` and in commands such as `'wing.raise'`. */
  readonly name: N;
  /** States of the part. `break` and `repair` are sent by crashes and by `car.repair()`. Leave out for a plain script. */
  readonly machine?: Machine<S, E>;
  /** Needs a machine that knows the event `'break'`. */
  readonly breakage?: Breakage;
  /** Lamps of the built-in car that this part takes over. */
  readonly replaces?: readonly LampName[];
  create?(context: PartContext<S, E>): PartInstance | void;
}

/** Keeps the exact names, states and events of a part, so that commands and states are checked. */
export function definePart<const N extends string>(
  part: CarPart<N, never, never> & { readonly machine?: never },
): CarPart<N, never, never>;
export function definePart<const N extends string, S extends string, E extends string>(
  part: CarPart<N, S, E> & { readonly machine: Machine<S, E> },
): CarPart<N, S, E>;
export function definePart(part: CarPart): CarPart {
  return part;
}

/** Works something out from the config, and again only when the config changes. */
export function perConfig<T>(simulation: CarSimulation, compute: () => T): () => T {
  let config: unknown = null,
    value: T;
  return () => {
    if (config !== simulation.config) {
      value = compute();
      config = simulation.config;
    }
    return value;
  };
}

type MachineOf<T extends CarPart> = NonNullable<T['machine']>;
/** Commands for the parts in a list, such as `'wing.raise'`. */
export type PartCommand<P extends readonly CarPart[]> = {
  [T in P[number] as T['name']]: `${T['name']}.${MachineOf<T>['events'][number]}`;
}[P[number]['name']];
/** The states of the parts in a list, by name. */
export type PartStates<P extends readonly CarPart[]> = {
  readonly [T in P[number] as [MachineOf<T>['initial']] extends [never] ? never : T['name']]: MachineOf<T>['initial'];
};
