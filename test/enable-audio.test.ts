import { afterEach, beforeEach, expect, it } from 'bun:test';

import type { AudioListener } from 'three';

import type { SoundMessage } from '../src/audio/protocol.js';
import { Car } from '../src/Car.js';

/** Just enough of the Web Audio API to start a car's sound without a browser. */
class FakeNode {
  static created: FakeNode[] = [];
  static refuseModules = false;
  readonly sent: SoundMessage[] = [];
  readonly port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (message: SoundMessage): void => {
      if (FakeNode.refuseModules && message.type === 'engine' && message.program instanceof WebAssembly.Module)
        throw new DOMException('A module cannot be cloned', 'DataCloneError');
      this.sent.push(message);
    },
  };
  readonly gain = { value: 1, setTargetAtTime: (): void => undefined };
  connect(): void {}
  disconnect(): void {}
}
class FakeWorkletNode extends FakeNode {
  constructor() {
    super();
    FakeNode.created.push(this);
  }
}
const listener = (): AudioListener => {
  const context = {
    state: 'running',
    currentTime: 0,
    audioWorklet: { addModule: () => Promise.resolve() },
    createGain: () => new FakeNode(),
    createPanner: () => Object.assign(new FakeNode(), { refDistance: 1, panningModel: '' }),
  };
  return { context, getInput: () => new FakeNode() } as unknown as AudioListener;
};
const programs = (): unknown[] =>
  FakeNode.created[0]!.sent.flatMap((message) => (message.type === 'engine' ? [message.program] : []));

const original = globalThis.AudioWorkletNode;
beforeEach(() => {
  FakeNode.created = [];
  FakeNode.refuseModules = false;
  globalThis.AudioWorkletNode = FakeWorkletNode as unknown as typeof AudioWorkletNode;
});
afterEach(() => {
  globalThis.AudioWorkletNode = original;
});

it('sends the engine compiled, and as bytes once the worklet asks for them', async () => {
  await new Car().enableAudio(listener());
  expect(programs()).toEqual([expect.any(WebAssembly.Module)]);
  const { port } = FakeNode.created[0]!;
  port.onmessage!({ data: 'needs-bytes' });
  port.onmessage!({ data: 'needs-bytes' });
  expect(programs().slice(1)).toEqual([expect.any(ArrayBuffer)]);
});

it('falls back to bytes where a module cannot be sent at all', async () => {
  FakeNode.refuseModules = true;
  const car = new Car();
  await car.enableAudio(listener());
  car.configure({ audio: { engine: { model: 'muscle-v8' } } });
  expect(programs()).toEqual([expect.any(ArrayBuffer), expect.any(ArrayBuffer)]);
});

it('builds no engine for a car that is disposed while loading', async () => {
  const car = new Car(),
    sound = car.enableAudio(listener());
  car.dispose();
  const error: unknown = await sound.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toMatchObject({ name: 'AbortError' });
  expect(FakeNode.created).toEqual([]);
  expect(car.audio).toBeNull();
});

it('gives up when the caller aborts, and can be asked again', async () => {
  const car = new Car(),
    controller = new AbortController();
  const sound = car.enableAudio(listener(), { signal: controller.signal });
  controller.abort();
  await sound.then(
    () => expect.unreachable(),
    () => undefined,
  );
  expect(await car.enableAudio(listener())).toBe(car.audio!);
});

it('works, and can be cancelled, in browsers without the newer AbortSignal methods', async () => {
  const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!,
    prototype = AbortSignal.prototype as Partial<AbortSignal>,
    throwing = Object.getOwnPropertyDescriptor(prototype, 'throwIfAborted')!;
  delete (AbortSignal as Partial<typeof AbortSignal>).any;
  delete prototype.throwIfAborted;
  try {
    const controller = new AbortController();
    const car = new Car();
    expect(await car.enableAudio(listener(), { signal: controller.signal })).toBe(car.audio!);
    const other = new Car(),
      sound = other.enableAudio(listener(), { signal: controller.signal });
    controller.abort();
    const error: unknown = await sound.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({ name: 'AbortError' });
  } finally {
    Object.defineProperty(AbortSignal, 'any', any);
    Object.defineProperty(prototype, 'throwIfAborted', throwing);
  }
});

it('can be turned off and on again', async () => {
  const car = new Car(),
    first = await car.enableAudio(listener());
  car.disableAudio();
  expect(car.audio).toBeNull();
  expect(first.disposed).toBe(true);
  const second = await car.enableAudio(listener());
  expect(second).not.toBe(first);
  // Somebody may dispose the sound itself.
  second.dispose();
  car.update(1 / 60);
  expect(await car.enableAudio(listener())).not.toBe(second);
  car.dispose();
  await expect(car.enableAudio(listener())).rejects.toThrow('disposed');
});

it('can be asked for again right after it was cancelled', async () => {
  const car = new Car(),
    cancel = new AbortController(),
    first = car.enableAudio(listener(), { signal: cancel.signal });
  cancel.abort();
  const second = car.enableAudio(listener());
  await expect(first).rejects.toThrow();
  expect(await second).toBe(car.audio!);
  const third = new Car(),
    loading = third.enableAudio(listener());
  third.disableAudio();
  await expect(loading).rejects.toThrow();
  expect(third.audio).toBeNull();
  for (const each of [car, third]) each.dispose();
});

it('is not harmed by a signal that fires after loading', async () => {
  const car = new Car(),
    late = new AbortController(),
    sound = await car.enableAudio(listener(), { signal: late.signal });
  late.abort();
  expect(car.audio).toBe(sound);
  expect(await car.enableAudio(listener())).toBe(sound);
  car.dispose();
  expect(sound.disposed).toBe(true);
});
