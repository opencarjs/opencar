import { type CarConfig, type CarConfigInput, defineCarConfig } from '../src/config/index.js';
// Compile-time checks: this file is type-checked, never run.
import { activeAero, Car, definePart, popUpLights } from '../src/index.js';

/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- comparing signatures is how types are tested for equality */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(): T | void => undefined;

assert<Equal<CarConfig['engine']['idleRpm'], number>>();
assert<Equal<CarConfig['drivetrain']['layout'], 'rwd' | 'fwd' | 'awd'>>();
assert<Equal<CarConfig['audio']['engine']['microphone'], 'outside' | 'engineBay' | 'cabin'>>();
assert<Equal<CarConfig['audio']['engine']['overrides']['crackle'], number | undefined>>();

defineCarConfig({ brakes: { front: { maxTorque: 3000 } }, audio: { engine: { model: 'lexus-lfa' } } });
// @ts-expect-error unknown key
defineCarConfig({ brakes: { front: { maxTorqe: 3000 } } });
// @ts-expect-error wrong type
export const a: CarConfigInput = { engine: { idleRpm: '900' } };
// @ts-expect-error unknown engine model
export const b: CarConfigInput = { audio: { engine: { model: 'warp-drive' } } };

export const c: CarConfigInput = {
  audio: { engine: { overrides: { exhaust: [{ length: 1.2 }, { diameter: 0.15 }] } } },
};
const plain = new Car();
const fitted = new Car(
  {},
  { parts: [activeAero(), ...popUpLights(), definePart({ name: 'logger', create: () => undefined })] },
);
plain.send('indicators.left');
plain.leak('coolant');
// @ts-expect-error no such fluid
plain.leak('petrol');
fitted.send('headlights.high');
fitted.send('wing.break');
fitted.send('popUpRight.raise');
// @ts-expect-error a car without that part
plain.send('wing.break');
// @ts-expect-error an event the wing does not know
fitted.send('wing.explode');
// @ts-expect-error a script without states takes no commands
fitted.send('logger.break');
assert<Equal<ReturnType<typeof fitted.state.getState>['parts']['wing'], 'stowed' | 'raised' | 'braking' | 'broken'>>();
assert<Equal<ReturnType<typeof plain.state.getState>['lights']['headlights'], 'off' | 'low' | 'high'>>();
/** Code that takes any car also takes one with parts. */
export const any: Car = fitted;

// @ts-expect-error unknown key inside a list item
export const d: CarConfigInput = { audio: { engine: { overrides: { exhaust: [{ lenght: 1.2 }] } } } };
// @ts-expect-error curve points are pairs
export const e: CarConfigInput = { engine: { torqueCurve: [[0, 1, 2]] } };
// @ts-expect-error vectors have three parts
export const f: CarConfigInput = { softBody: { resolution: [4, 4] } };
