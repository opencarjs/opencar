import type { Vector3 } from 'three';

export interface CollisionEvent {
  /** World position. Reused between events: copy it to keep it. */
  readonly point: Vector3;
  /** Points from the obstacle to the car. Reused between events. */
  readonly normal: Vector3;
  /** Closing speed in m/s. */
  readonly speed: number;
  /** Momentum exchanged in N*s. Apply the opposite to your own dynamic objects. */
  readonly impulse: number;
  readonly surface: string;
  /** Whatever the world attached to the hit, such as a mesh. */
  readonly object: unknown;
}

export interface CarEventMap {
  /** A gear engaged. `0` is neutral, `-1` reverse. */
  shift: { readonly from: number; readonly to: number };
  /** Bodywork touched something. Fired at most once per physics step, for the hardest contact. */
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
    this.listeners[name]?.forEach((listener) => listener(event));
  }
}
