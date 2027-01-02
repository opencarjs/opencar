import { expect, it } from 'bun:test';

import { makeOf } from '../examples/playground/hud/glyphs.js';
import { linesOf } from '../examples/playground/hud/Menu.js';
import { towardsSide } from '../examples/playground/hud/QuickMenu.js';
import { hasValues, stockValues } from '../examples/playground/stock.js';
import { Car, type PresetName, presets, resolveCarConfig } from '../src/index.js';

it('puts tiles side by side, and everything else in a line of its own', () => {
  const tile = { tile: true },
    row = { tile: false };
  expect(linesOf([[tile, tile, tile], [row, tile, tile, row], [], [tile]])).toEqual([
    [0, 1],
    [2],
    [3],
    [4, 5],
    [6],
    [7],
  ]);
});

it('goes round the ring along the shorter way, and stays once it is there', () => {
  // Right from the top: two steps of an eighth each.
  expect(towardsSide(0, 0.25, 8)).toBe(1);
  expect(towardsSide(1, 0.25, 8)).toBe(2);
  expect(towardsSide(2, 0.25, 8)).toBe(2);
  expect(towardsSide(0, 0.75, 8)).toBe(7);
  for (let from = 0; from < 8; from++)
    for (const side of [0, 0.25, 0.5, 0.75]) {
      let at = from;
      for (let i = 0; i < 4; i++) at = towardsSide(at, side, 8);
      expect(at).toBe(side * 8);
    }
});

it.each(Object.keys(presets) as PresetName[])('takes changes of both axles of %s back to what each was', (name) => {
  const stock = resolveCarConfig(presets[name]),
    car = new Car(presets[name]);
  for (const change of [
    { suspension: { front: { springRate: 80_000 }, rear: { springRate: 80_000 } } },
    { tires: { front: { lateralGrip: 0.5, longitudinalGrip: 0.52 } } },
  ]) {
    const own = stockValues(stock, change);
    car.configure(change);
    expect(hasValues(car.config, own)).toBe(false);
    car.configure(own);
    expect(hasValues(car.config, own)).toBe(true);
  }
  expect(car.config.suspension).toEqual(stock.suspension);
  expect(car.config.tires).toEqual(stock.tires);
});

it('knows whose symbols are on a controller', () => {
  expect(makeOf('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation');
  expect(makeOf('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
});
