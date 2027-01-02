type Table<T> = { readonly [S in keyof T]: { readonly [event: string]: keyof T } };
type KeysOfEach<T> = T extends unknown ? keyof T : never;

/** A finite state machine: plain data plus a pure function. It keeps no state of its own. */
export interface Machine<S extends string, E extends string> {
  readonly initial: S;
  readonly states: readonly S[];
  readonly events: readonly E[];
  /** The state an event leads to. Events that mean nothing in a state leave it as it is. */
  next(state: S, event: E): S;
}
export type StateOf<M> = M extends Machine<infer S, string> ? S : never;
export type EventOf<M> = M extends Machine<string, infer E> ? E : never;

/**
 * Builds a machine from a table of states, each listing the events it reacts to and where they lead.
 *
 * ```ts
 * const door = createMachine('closed', { closed: { open: 'opened' }, opened: { close: 'closed' } });
 * door.next('closed', 'open'); // 'opened'
 * ```
 */
export function createMachine<const T extends Table<T>>(
  initial: keyof T & string,
  table: T,
): Machine<keyof T & string, KeysOfEach<T[keyof T]> & string> {
  type S = keyof T & string;
  type E = KeysOfEach<T[keyof T]> & string;
  const rows = table as Readonly<Record<S, Readonly<Partial<Record<E, S>>>>>;
  return {
    initial,
    states: Object.keys(rows) as S[],
    events: [...new Set(Object.values<object>(rows).flatMap((row) => Object.keys(row)))] as E[],
    next: (state, event) => (Object.hasOwn(rows[state], event) ? rows[state][event]! : state),
  };
}
