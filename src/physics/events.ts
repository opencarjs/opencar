import type { Vector3 } from 'three';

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

export interface CarEventMap {
  /** A gear engaged. `0` is neutral, `-1` reverse. */
  shift: { readonly from: number; readonly to: number };
  /** Bodywork touched something. Fired at most once per physics step, for the object hit hardest. */
  collision: CollisionEvent;
  /** The engine died from being dragged below `engine.stallRpm`. */
  stall: Record<string, never>;
  /** Body damage was repaired. */
  repair: Record<string, never>;
}

export type CarEventName = keyof CarEventMap;
export type CarEventListener<K extends CarEventName> = (event: CarEventMap[K]) => void;

export class Emitter {
  private readonly listeners: { [K in CarEventName]?: Set<CarEventListener<K>> } = {};

  /** Subscribes and returns the function that unsubscribes. */
  on<K extends CarEventName>(name: K, listener: CarEventListener<K>): () => void {
    const set = (this.listeners[name] ??= new Set() as never) as Set<CarEventListener<K>>;
    set.add(listener);
    return () => void set.delete(listener);
  }

  emit<K extends CarEventName>(name: K, event: CarEventMap[K]): void {
    const listeners = this.listeners[name];
    if (!listeners) return;
    // Visit a copy, so listeners added by a listener wait for the next event.
    for (const listener of Array.from(listeners)) if (listeners.has(listener)) listener(event);
  }
}
