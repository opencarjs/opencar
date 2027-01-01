import { expect, it } from 'bun:test';

import { eitherSignal, throwIfAborted } from '../src/abort.js';

const thrown = (signal: AbortSignal): unknown => {
  try {
    throwIfAborted(signal);
  } catch (error) {
    return error;
  }
  return 'nothing';
};

it.each([null, 0, '', 'changed my mind', new Error('stop')])('hands back the reason %p as it came', (reason) => {
  for (const pick of [0, 1]) {
    const controllers = [new AbortController(), new AbortController()] as const;
    const signal = eitherSignal(controllers[0].signal, controllers[1].signal);
    expect(thrown(signal)).toBe('nothing');
    controllers[pick]!.abort(reason);
    expect(thrown(signal)).toBe(reason);
    // The same when it was aborted before anyone listened.
    expect(thrown(eitherSignal(controllers[0].signal, controllers[1].signal))).toBe(reason);
  }
});

it('makes up an AbortError where the browser gives no reason', () => {
  expect(thrown({ aborted: true, reason: undefined } as AbortSignal)).toMatchObject({ name: 'AbortError' });
});
