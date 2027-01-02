import { asFields, misfit, type Saved, type SavedFields } from '../physics/snapshot.js';
import {
  attitudeMachine,
  bodyPartMachine,
  type CarCommand,
  type CarState,
  clutchMachine,
  differentialNames,
  engineMachine,
  fuelMachine,
  gearboxMachine,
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
import { callEach, createStore, type Store } from './store.js';

type Tires = CarState['tires'];

/** Whether a value has the same shape as the one it replaces. Lists may have any length, except the one for the tires. */
function alike(value: unknown, like: unknown): boolean {
  if (Array.isArray(like)) return Array.isArray(value) && (typeof like[0] !== 'string' || value.length === like.length);
  if (typeof like === 'object' && like !== null)
    return (
      typeof value === 'object' &&
      value !== null &&
      Object.entries(like).every(([key, each]) => alike((value as Record<string, unknown>)[key], each))
    );
  return typeof value === typeof like && !Number.isNaN(value);
}

const isOneOf =
  (names: readonly unknown[]) =>
  (value: unknown): boolean =>
    names.includes(value);
const all =
  (check: (value: unknown) => boolean) =>
  (values: unknown): boolean =>
    Object.values(values as object).every(check);
const anything = (): boolean => true;
/** What each part of the state may be, for states that come from outside. */
const KNOWN: Readonly<Record<Exclude<keyof CarState, 'parts'>, (value: unknown) => boolean>> = {
  engine: isOneOf(['running', 'stalled']),
  engineCondition: isOneOf(engineMachine.states),
  gearboxCondition: isOneOf(gearboxMachine.states),
  clutchCondition: isOneOf(clutchMachine.states),
  fuelLevel: isOneOf(fuelMachine.states),
  attitude: isOneOf(attitudeMachine.states),
  tires: all(isOneOf(tireMachine.states)),
  body: all(isOneOf(bodyPartMachine.states)),
  brokenDifferentials: all(isOneOf(differentialNames)),
  brokenGears: all(Number.isInteger),
  baldTires: all(isOneOf([0, 1, 2, 3])),
  gear: Number.isInteger,
  lights: (value) =>
    Object.entries(lightMachines).every(([name, machine]) =>
      isOneOf(machine.states)((value as Record<string, unknown>)[name]),
    ),
  lamps: anything,
  leaks: anything,
  draft: anything,
  wind: anything,
  rain: anything,
};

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
    case 'leak':
    case 'refill':
      return { leaks: { ...state.leaks, [event.fluid]: name === 'leak' } };
    case 'engineDamage':
      return {
        engineCondition: engineMachine.next(state.engineCondition, event.condition === 'seized' ? 'seize' : 'damage'),
        ...(event.condition === 'seized' && { engine: 'stalled' }),
      };
    case 'gearBreak':
      return { brokenGears: [...new Set([...state.brokenGears, event.gear])].sort((a, b) => a - b) };
    case 'bodyPart':
      return { body: { ...state.body, [event.part]: event.to } };
    case 'fuelLevel':
      return { fuelLevel: fuelMachine.next(state.fuelLevel, event.to) };
    case 'gearboxDamage':
      return {
        gearboxCondition: gearboxMachine.next(
          state.gearboxCondition,
          event.condition === 'broken' ? 'break' : 'damage',
        ),
      };
    case 'clutchDamage':
      return {
        clutchCondition: clutchMachine.next(state.clutchCondition, event.condition === 'burnt' ? 'burn' : 'wear'),
      };
    case 'differentialBreak':
      return {
        brokenDifferentials: differentialNames.filter(
          (d) => d === event.differential || state.brokenDifferentials.includes(d),
        ),
      };
    case 'lights':
      return { lights: { ...state.lights, [event.switch]: event.to } };
    case 'bald':
      return { baldTires: [...new Set([...state.baldTires, event.wheel])].sort((a, b) => a - b) };
    case 'flatSpot':
    case 'blowout':
      return tires((t, wheel) => (wheel === event.wheel ? tireMachine.next(t, name) : t));
    case 'tireLost':
      return tires((t, wheel) => (wheel === event.wheel ? tireMachine.next(t, 'lose') : t));
    case 'tireRepair':
      return {
        ...tires((t, wheel) => (wheel === event.wheel ? tireMachine.next(t, 'repair') : t)),
        ...(state.baldTires.includes(event.wheel) && { baldTires: state.baldTires.filter((w) => w !== event.wheel) }),
      };
    case 'repair':
      return {
        ...tires((t) => tireMachine.next(t, 'repair')),
        ...(state.engineCondition !== 'healthy' && {
          engineCondition: engineMachine.next(state.engineCondition, 'repair'),
        }),
        ...(Object.values(state.leaks).includes(true) && { leaks: initialCarState().leaks }),
        ...(state.brokenGears.length > 0 && { brokenGears: [] }),
        ...(Object.values(state.body).some((c) => c !== 'intact') && { body: initialCarState().body }),
        ...(state.gearboxCondition !== 'healthy' && {
          gearboxCondition: gearboxMachine.next(state.gearboxCondition, 'repair'),
        }),
        ...(state.clutchCondition !== 'healthy' && {
          clutchCondition: clutchMachine.next(state.clutchCondition, 'repair'),
        }),
        ...(state.brokenDifferentials.length > 0 && { brokenDifferentials: [] }),
        ...(state.baldTires.length > 0 && { baldTires: [] }),
      };
    case 'part':
      return { parts: { ...state.parts, [event.part]: event.to } };
    case 'draft':
      return { draft: event.strength };
    case 'wind':
      return { wind: event };
    case 'rain':
      return { rain: event };
    case 'attitude':
      return { attitude: event.to };
    case 'blowover':
    case 'rollover':
    case 'kerb':
    case 'aquaplaning':
    case 'load':
    case 'collision':
      return {};
  }
}

/**
 * Everything that happens to the car passes through here. An event first changes the state, then reaches
 * the listeners, so they always find a state that includes it. Events caused by a listener wait their turn,
 * so everyone sees them in the same order. Their effect on the state does not wait, so that two toggles in a
 * row work anywhere. The state can therefore be ahead of the event being delivered.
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
    const happened = { name, event } as CarEvent,
      errors: unknown[] = [];
    try {
      this.store.setState(reduce(this.state, happened));
    } catch (error) {
      // Thrown by someone who watches the state. The event still has to reach everyone.
      errors.push(error);
    }
    this.waiting.push(happened);
    if (!this.delivering) {
      this.delivering = true;
      for (let next = this.waiting.shift(); next; next = this.waiting.shift()) this.deliver(next, errors);
      this.delivering = false;
    }
    // One broken listener must not silence the others, but its error must not vanish either.
    if (errors.length > 0) throw errors[0];
  }

  private deliver(happened: CarEvent, errors: unknown[]): void {
    const own = this.listeners.get(happened.name);
    if (own) callEach(own, (listener) => listener(happened.event as never), errors);
    callEach(this.everything, (listener) => listener(happened), errors);
  }

  save(): SavedFields {
    return structuredClone(this.state) as unknown as SavedFields;
  }

  /** Parts keep their state if the save does not know them, and saved parts that are not fitted are left out. */
  load(saved: Saved | undefined, where: string): void {
    const { parts, ...rest } = asFields(saved, where),
      known = Object.entries(initialCarState()).filter(([key]) => key !== 'parts'),
      next: Record<string, unknown> = {};
    for (const [key, like] of known) {
      const value = rest[key];
      if (!alike(value, like) || !KNOWN[key as keyof typeof KNOWN]?.(value)) throw misfit(`${where}.${key}`);
      next[key] = structuredClone(value);
    }
    const saves = asFields(parts, `${where}.parts`);
    next['parts'] = Object.fromEntries(
      Object.entries(this.state.parts).map(([name, state]) => {
        const value = saves[name] ?? state;
        if (typeof value !== 'string' || !this.parts.get(name)?.states.includes(value))
          throw misfit(`${where}.parts.${name}`);
        return [name, value];
      }),
    );
    this.store.setState(next);
  }

  /** Gives a part its place in the state. */
  addPart(name: string, machine: Machine<string, string>): void {
    if (name.includes('.') || Object.hasOwn(lightMachines, name) || this.parts.has(name))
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
    if (!Object.hasOwn(lightMachines, target))
      throw new Error(`There is nothing called "${target}" to send "${command}" to`);
    const name = target as LightSwitch;
    const machine = lightMachines[name] as Machine<string, string>,
      from = this.state.lights[name];
    const to = machine.next(from, command.slice(dot + 1)) as LightSwitches[LightSwitch];
    if (to === from) return false;
    this.emit('lights', { switch: name, from, to } as LightsEvent);
    return true;
  }
}
