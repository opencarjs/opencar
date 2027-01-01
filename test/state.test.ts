import { describe, expect, it } from 'bun:test';

import { Car } from '../src/Car.js';
import type { CarState } from '../src/state/carState.js';
import { EventSpine } from '../src/state/EventSpine.js';
import { createMachine } from '../src/state/machine.js';
import { createStore } from '../src/state/store.js';
import { run, simulate } from './helpers.js';

describe('store', () => {
  it('merges changes into a new state and tells subscribers once', () => {
    const store = createStore({ a: 1, b: 'x' }),
      before = store.getState(),
      calls: unknown[] = [];
    const stop = store.subscribe((state, previous) => calls.push([state, previous]));
    store.setState({ a: 2 });
    store.setState({ a: 2 });
    store.setState((s) => ({ a: s.a }));
    expect(calls).toEqual([
      [
        { a: 2, b: 'x' },
        { a: 1, b: 'x' },
      ],
    ]);
    expect(before).toEqual({ a: 1, b: 'x' });
    expect(store.getInitialState()).toBe(before);
    stop();
    store.setState({ a: 3 });
    expect(calls).toHaveLength(1);
  });

  it('can watch one part of the state', () => {
    const store = createStore({ a: 1, b: [1, 2] }),
      a: number[][] = [],
      sums: number[] = [];
    const sum = (s: { b: number[] }): number[] => [s.b.reduce((x, y) => x + y, 0)];
    store.subscribe(
      (s) => s.a,
      (value, previous) => a.push([value, previous]),
      { fireImmediately: true },
    );
    store.subscribe(sum, ([value]) => sums.push(value!), { equalityFn: (x, y) => x[0] === y[0] });
    store.setState({ b: [2, 1] });
    store.setState({ a: 5, b: [3, 3] });
    expect(a).toEqual([
      [1, 1],
      [5, 1],
    ]);
    expect(sums).toEqual([6]);
  });
});

it('machines follow their table and ignore what it does not list', () => {
  const door = createMachine('closed', {
    closed: { open: 'opened', lock: 'locked' },
    opened: { close: 'closed' },
    locked: { unlock: 'closed' },
  });
  expect(door.next('closed', 'open')).toBe('opened');
  expect(door.next('locked', 'open')).toBe('locked');
  expect([...door.events].sort()).toEqual(['close', 'lock', 'open', 'unlock']);
});

describe('event spine', () => {
  it('changes the state before anyone hears of the event', () => {
    const spine = new EventSpine(),
      seen: number[] = [];
    spine.on('shift', () => void seen.push(spine.state.gear));
    spine.emit('shift', { from: 0, to: 3 });
    expect(seen).toEqual([3]);
  });

  it('delivers events in the same order to everyone, even those caused by a listener', () => {
    const spine = new EventSpine(),
      log: string[] = [];
    spine.on('stall', () => {
      spine.emit('start', {});
    });
    spine.on('stall', () => log.push('stall'));
    spine.onAny(({ name }) => log.push(`any ${name}`));
    spine.on('start', () => log.push('start'));
    spine.emit('stall', {});
    expect(log).toEqual(['stall', 'any stall', 'start', 'any start']);
    expect(spine.state.engine).toBe('running');
  });

  it('keeps going when a listener throws, and passes the error on', () => {
    const spine = new EventSpine(),
      log: string[] = [];
    spine.on('stall', () => {
      spine.emit('start', {});
      throw new Error('broken listener');
    });
    spine.on('stall', () => log.push('stall'));
    spine.on('start', () => log.push('start'));
    expect(() => spine.emit('stall', {})).toThrow('broken listener');
    spine.emit('repair', {});
    expect(log).toEqual(['stall', 'start']);
  });
});

describe('lights', () => {
  const lit = (state: CarState): string[] => Object.entries(state.lamps).flatMap(([name, on]) => (on ? [name] : []));

  it('follow their switches', () => {
    const car = simulate({ visuals: { headlights: false } }),
      events: unknown[] = [];
    car.on('lights', (e) => events.push(e));
    const after = (...commands: Parameters<typeof car.send>[0][]): string[] => {
      for (const command of commands) car.send(command);
      car.step(1 / 240);
      return lit(car.state.getState());
    };
    expect(after()).toEqual(['drl']);
    expect(after('frontFog.on')).toEqual(['drl']);
    expect(after('headlights.toggle')).toEqual(['lowBeam', 'frontFog', 'tail']);
    expect(after('headlights.highBeam', 'frontFog.toggle')).toEqual(['lowBeam', 'highBeam', 'tail']);
    expect(after('headlights.highBeam', 'rearFog.on')).toEqual(['lowBeam', 'tail', 'rearFog']);
    expect(after('headlights.off', 'indicators.hazard')).toEqual(['drl', 'left', 'right']);
    expect(events[0]).toEqual({ switch: 'frontFog', from: 'off', to: 'on' });
    expect(events).toHaveLength(8);
    expect(car.send('headlights.off')).toBe(false);
  });

  it('start with low beams unless told otherwise, and follow the config when it changes', () => {
    const car = new Car();
    expect(lit(car.state.getState())).toEqual(['lowBeam', 'tail']);
    car.send('headlights.high');
    car.configure({ engine: { limiterRpm: 7000 } });
    expect(car.state.getState().lights.headlights).toBe('high');
    car.configure({ visuals: { headlights: false } });
    expect(car.state.getState().lights.headlights).toBe('off');
  });

  it('show braking and reversing, whichever pedal does it', () => {
    const car = simulate({}, { speed: 10 });
    car.input.brake = 1;
    run(car, 0.1);
    expect(lit(car.state.getState())).toContain('brake');
    run(car, 4);
    // The brake pedal now drives the car backwards.
    expect(car.forwardSpeed).toBeLessThan(-1);
    expect(lit(car.state.getState())).toContain('reverse');
    expect(lit(car.state.getState())).not.toContain('brake');
    car.input.brake = 0;
    car.input.throttle = 1;
    run(car, 0.05);
    expect(lit(car.state.getState())).toContain('brake');
  });

  it('blink at the set rate, starting lit', () => {
    const car = simulate({ lights: { indicators: { rate: 120 } } }),
      changes: [boolean, number][] = [];
    let time = 0;
    car.state.subscribe(
      (s) => s.lamps.right,
      (on) => changes.push([on, time]),
    );
    car.send('indicators.right');
    run(car, 2.01, (t) => void (time = t));
    expect(changes.map(([on]) => on)).toEqual([true, false, true, false, true, false, true, false, true]);
    expect(changes[2]![1] - changes[0]![1]).toBeCloseTo(0.5, 1);
    expect(car.state.getState().lamps.left).toBe(false);
  });

  it('cancel the indicators after the turn, but never the hazard lights', () => {
    const turn = (command: 'indicators.left' | 'indicators.right' | 'indicators.hazard'): string => {
      const car = simulate({}, { speed: 9 });
      car.send(command);
      run(car, 1);
      expect(car.state.getState().lights.indicators).not.toBe('off');
      car.input.steer = -0.8;
      car.input.throttle = 0.25;
      run(car, 2.5);
      expect(car.state.getState().lights.indicators).not.toBe('off');
      car.input.steer = 0;
      run(car, 0.5);
      return car.state.getState().lights.indicators;
    };
    expect(turn('indicators.left')).toBe('off');
    expect(turn('indicators.right')).toBe('right');
    expect(turn('indicators.hazard')).toBe('hazard');
  });
});
