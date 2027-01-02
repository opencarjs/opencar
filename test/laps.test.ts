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
  expect(laps.best!.time).toBeWithin(77, 84);
});

it('starts over when the rewind goes back over the line', () => {
  const { drive, back } = setup();
  drive(0, 0.1);
  back(0.1, -0.1);
  expect(drive(-0.1, 0.9)).toEqual([]);
  expect(drive(0.9, 1.02)).toHaveLength(1);
});

it('tells the gap to the best lap at the same place, and when laps begin and end', () => {
  const { laps, drive, back } = setup(),
    heard: string[] = [];
  laps.onStart = () => heard.push('start');
  laps.onFinish = (time, record, passed) => {
    heard.push(record ? 'record' : 'finish');
    expect(passed.at(-1)).toBeWithin(time - 2, time + 0.01);
    expect(passed.every((t, i) => i === 0 || t >= passed[i - 1]!)).toBe(true);
  };
  expect(laps.behind).toBeNull();
  expect(laps.time).toBe(0);
  drive(0, 0.5);
  // There is nothing to compare with yet.
  expect(laps.behind).toBeNull();
  drive(0.51, 1.3);
  expect(heard).toEqual(['start', 'record', 'start']);
  // Driven exactly like the first.
  expect(Math.abs(laps.behind!)).toBeLessThan(1.7);
  const before = laps.behind!;
  // Waiting for 8 seconds.
  for (let i = 0; i < 10; i++) drive(1.3, 1.3);
  drive(1.31, 1.33);
  expect(laps.behind! - before).toBeWithin(6.3, 9.7);
  back(1.33, 1.2);
  drive(1.2, 1.22);
  expect(laps.behind).not.toBeNaN();
  drive(1.23, 2.02);
  expect(heard).toEqual(['start', 'record', 'start', 'finish', 'start']);
  laps.forget();
  expect(laps.best).toBeNull();
});
