import { afterAll, beforeAll, expect, it } from 'bun:test';

import { Circuit } from '../examples/playground/circuit.js';
import { Laps } from '../examples/playground/hud/Laps.js';
import { START } from '../examples/playground/scenery.js';
import type { Car } from '../src/Car.js';

/** As much of a page as the clock needs. */
const real = globalThis.document;
beforeAll(() => {
  globalThis.document = {
    createElement: () => ({ append: () => undefined, classList: { toggle: () => undefined }, textContent: '' }),
  } as unknown as Document;
});
afterAll(() => {
  globalThis.document = real;
});

const setup = (): {
  laps: Laps;
  drive: (from: number, to: number) => string[];
  back: (from: number, to: number) => void;
} => {
  const circuit = new Circuit(),
    laps = new Laps(circuit),
    /** A car this far behind the line, in laps. */
    at = (share: number): Car =>
      ({
        position: circuit.place(START + 3 + (((share % 1) + 1) % 1) * circuit.points.length),
        speed: 30,
      }) as unknown as Car;
  return {
    laps,
    drive(from, to) {
      const said: string[] = [];
      for (let s = from; s <= to; s += 0.01) {
        const text = laps.update(at(s), 0.8);
        if (text) said.push(text);
      }
      return said;
    },
    back(from, to) {
      for (let s = from; s >= to; s -= 0.01) laps.rewind(at(s), 0.8);
    },
  };
};

it('times a lap', () => {
  const said = setup().drive(0, 1.02);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^Lap 1:(19|20|21)/);
});

it('takes back the time and the way of a rewind', () => {
  const { laps, drive, back } = setup();
  drive(0, 0.6);
  back(0.6, 0.2);
  // As if the detour had never happened.
  const said = drive(0.2, 1.02);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^Lap 1:(18|19|20|21|22)/);
  expect(laps.best).toBeWithin(77, 84);
});

it('starts over when the rewind goes back over the line', () => {
  const { drive, back } = setup();
  drive(0, 0.1);
  back(0.1, -0.1);
  expect(drive(-0.1, 0.9)).toEqual([]);
  expect(drive(0.9, 1.02)).toHaveLength(1);
});
