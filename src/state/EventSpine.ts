import {
  type CarCommand,
  type CarState,
  initialCarState,
  lightMachines,
  type LightSwitch,
  type LightSwitches,
  type TireCondition,
  tireMachine,
} from './carState.js';
import type {
  AnyCarEventListener,
  CarEvent,
  CarEventListener,
  CarEventMap,
  CarEventName,
  LightsEvent,
} from './events.js';
import type { Machine } from './machine.js';
import { createStore, type Store } from './store.js';

type Tires = CarState['tires'];

/** What an event means for the state. Pure, and the only place that knows. */
function reduce(state: CarState, { name, event }: CarEvent): Partial<CarState> {
  const tires = (change: (condition: TireCondition, wheel: number) => TireCondition): Partial<CarState> => {
    const next = state.tires.map(change);
    return next.every((t, i) => t === state.tires[i]) ? {} : { tires: next as readonly TireCondition[] as Tires };
  };
  switch (name) {
    case 'shift':
      return { gear: event.to };
    case 'stall':
      return { engine: 'stalled' };
    case 'start':
      return { engine: 'running' };
    case 'lights':
      return { lights: { ...state.lights, [event.switch]: event.to } };
    case 'flatSpot':
    case 'blowout':
      return tires((t, wheel) => (wheel === event.wheel ? tireMachine.next(t, name) : t));
    case 'repair':
      return tires((t) => tireMachine.next(t, 'repair'));
    case 'part':
      return { parts: { ...state.parts, [event.part]: event.to } };
    case 'collision':
      return {};
  }
}

/**
 * Everything that happens to the car passes through here. An event first changes the state, then reaches
 * the listeners, so they always find a state that includes it. Events caused by a listener wait their turn,
 * so everyone sees them in the same order.
 */
export class EventSpine {
  readonly store: Store<CarState> = createStore(initialCarState());
  private readonly listeners = new Map<CarEventName, Set<CarEventListener<never>>>();
  private readonly everything = new Set<AnyCarEventListener>();
  private readonly waiting: CarEvent[] = [];
  private readonly parts = new Map<string, Machine<string, string>>();
  private delivering = false;

  get state(): CarState {
    return this.store.getState();
  }

  /** Subscribes and returns the function that unsubscribes. */
  on<K extends CarEventName>(name: K, listener: CarEventListener<K>): () => void {
    let set = this.listeners.get(name);
    if (!set) this.listeners.set(name, (set = new Set()));
    set.add(listener);
    return () => void set.delete(listener);
  }

  /** Subscribes to every event, for logs, replays and networking. */
  onAny(listener: AnyCarEventListener): () => void {
    this.everything.add(listener);
    return () => void this.everything.delete(listener);
  }

  emit<K extends CarEventName>(name: K, event: CarEventMap[K]): void {
    const happened = { name, event } as CarEvent;
    this.store.setState(reduce(this.state, happened));
    this.waiting.push(happened);
    if (this.delivering) return;
    this.delivering = true;
    const errors: unknown[] = [];
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) this.deliver(next, errors);
    this.delivering = false;
    // One broken listener must not silence the others, but its error must not vanish either.
    if (errors.length > 0) throw errors[0];
  }

  private deliver(happened: CarEvent, errors: unknown[]): void {
    const call = <L>(listeners: ReadonlySet<L> | undefined, visit: (listener: L) => void): void => {
      // Visit a copy, so listeners added by a listener wait for the next event.
      for (const listener of Array.from(listeners ?? []))
        if (listeners!.has(listener))
          try {
            visit(listener);
          } catch (error) {
            errors.push(error);
          }
    };
    call(this.listeners.get(happened.name), (listener) => listener(happened.event as never));
    call(this.everything, (listener) => listener(happened));
  }

  /** Gives a part its place in the state. */
  addPart(name: string, machine: Machine<string, string>): void {
    if (name.includes('.') || name in lightMachines || this.parts.has(name))
      throw new Error(`A part cannot be called "${name}": the name is taken or contains a dot`);
    this.parts.set(name, machine);
    this.store.setState({ parts: { ...this.state.parts, [name]: machine.initial } });
  }

  /** Works a light switch or a part. Returns whether that changed anything. */
  send(command: CarCommand | `${string}.${string}`): boolean {
    const dot = command.indexOf('.'),
      target = command.slice(0, dot),
      part = this.parts.get(target);
    if (part) {
      const from = this.state.parts[target]!,
        to = part.next(from, command.slice(dot + 1));
      if (to !== from) this.emit('part', { part: target, from, to });
      return to !== from;
    }
    if (!(target in lightMachines)) throw new Error(`There is nothing called "${target}" to send "${command}" to`);
    const name = target as LightSwitch;
    const machine = lightMachines[name] as Machine<string, string>,
      from = this.state.lights[name];
    const to = machine.next(from, command.slice(dot + 1)) as LightSwitches[LightSwitch];
    if (to === from) return false;
    this.emit('lights', { switch: name, from, to } as LightsEvent);
    return true;
  }
}
