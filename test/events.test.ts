import { expect, it } from 'bun:test';

import { EventSpine } from '../src/state/EventSpine.js';

it('keeps listeners added during an event for the next one', () => {
  const emitter = new EventSpine(),
    calls: string[] = [];
  const chain = (): void => {
    calls.push('chain');
    emitter.on('stall', chain);
    emitter.on('stall', () => calls.push('late'));
  };
  emitter.on('stall', chain);
  emitter.emit('stall', {});
  expect(calls).toEqual(['chain']);
  emitter.emit('stall', {});
  expect(calls).toEqual(['chain', 'chain', 'late']);
});

it('stops calling listeners once they are removed, even halfway through an event', () => {
  const emitter = new EventSpine(),
    calls: string[] = [];
  const off: (() => void)[] = [];
  emitter.on('stall', () => off.forEach((stop) => stop()));
  off.push(emitter.on('stall', () => calls.push('removed')));
  emitter.emit('stall', {});
  expect(calls).toEqual([]);
});
