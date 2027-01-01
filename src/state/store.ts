export type Listener<T> = (state: T, previous: T) => void;

export interface SubscribeOptions<U> {
  /** When two selected values count as the same. Defaults to `Object.is`. */
  readonly equalityFn?: (a: U, b: U) => boolean;
  /** Also calls the listener right away with the current value. */
  readonly fireImmediately?: boolean;
}

/**
 * The reading half of a store. Has the shape of a vanilla zustand store, so zustand's
 * `useStore(car.state, selector)` and anything else made for those takes it as it is.
 */
export interface ReadonlyStore<T> {
  getState(): T;
  getInitialState(): T;
  /** Calls back after every change. Returns the function that unsubscribes. */
  subscribe(listener: Listener<T>): () => void;
  /** Calls back only when the selected part changes. */
  subscribe<U>(selector: (state: T) => U, listener: Listener<U>, options?: SubscribeOptions<U>): () => void;
}

export interface Store<T> extends ReadonlyStore<T> {
  /** Merges a change into the state. States are never modified in place. */
  setState(change: Partial<T> | ((state: T) => Partial<T>)): void;
  /** Makes the current state the initial one, once everything is set up. */
  settle(): void;
}

/**
 * Calls every listener, even if one of them throws, and collects what they threw. Visits a copy,
 * so that subscribing or unsubscribing in a listener is safe.
 */
export function callEach<L>(listeners: ReadonlySet<L>, call: (listener: L) => void, errors: unknown[]): void {
  for (const listener of Array.from(listeners))
    if (listeners.has(listener))
      try {
        call(listener);
      } catch (error) {
        errors.push(error);
      }
}

/** A tiny state container in the style of zustand. */
export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial,
    first = initial;
  const listeners = new Set<Listener<T>>(),
    waiting: [state: T, previous: T][] = [];
  let notifying = false;
  const add = (listener: Listener<T>): (() => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return {
    getState: () => state,
    getInitialState: () => first,
    settle() {
      first = state;
    },
    setState(change) {
      const part = typeof change === 'function' ? change(state) : change;
      if ((Reflect.ownKeys(part) as (keyof T)[]).every((key) => Object.is(part[key], state[key]))) return;
      const previous = state;
      state = { ...state, ...part };
      // A listener may change the state again. Everyone still hears of the changes in order.
      waiting.push([state, previous]);
      if (notifying) return;
      notifying = true;
      const errors: unknown[] = [];
      for (let next = waiting.shift(); next; next = waiting.shift())
        callEach(listeners, (listener) => listener(...next), errors);
      notifying = false;
      if (errors.length > 0) throw errors[0];
    },
    subscribe<U>(
      selectorOrListener: Listener<T> | ((state: T) => U),
      listener?: Listener<U>,
      { equalityFn = Object.is, fireImmediately = false }: SubscribeOptions<U> = {},
    ) {
      if (!listener) return add(selectorOrListener);
      const selector = selectorOrListener as (state: T) => U;
      let selected = selector(state);
      const stop = add((next) => {
        const value = selector(next);
        if (equalityFn(selected, value)) return;
        const before = selected;
        selected = value;
        listener(value, before);
      });
      if (fireImmediately) listener(selected, selected);
      return stop;
    },
  };
}
