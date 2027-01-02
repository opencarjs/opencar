import { describe, expect, it } from 'bun:test';

import { PerspectiveCamera } from 'three';

import { soaked, Weather } from '../examples/playground/Weather.js';
import { Car } from '../src/Car.js';
import { puddleAt } from '../src/physics/Rain.js';

describe('weather in the playground', () => {
  const camera = new PerspectiveCamera();
  /** Seconds until the weather stands still. */
  const settle = (weather: Weather, cars: readonly Car[]): number => {
    let time = 0;
    for (let before = ''; time < 60; time += 1 / 30) {
      weather.update(camera, cars, 1 / 30);
      const now = JSON.stringify(weather.now);
      if (now === before) break;
      before = now;
    }
    return time;
  };

  it('wets every car bit by bit, and dries slower', () => {
    const weather = new Weather(null),
      cars = [new Car(), new Car()];
    weather.change('storm');
    weather.update(camera, cars, 1 / 30);
    expect(cars[0]!.state.getState().rain.water).toBeLessThan(0.1);
    const wet = settle(weather, cars);
    expect(wet).toBeWithin(2, 8);
    for (const car of cars) expect(car.state.getState().rain).toEqual({ water: 1.3, puddles: 9 });
    weather.change('dry');
    expect(settle(weather, cars)).toBeGreaterThan(wet + 2);
    for (const car of cars) expect(car.state.getState().rain).toEqual({ water: 0, puddles: 0 });
    expect(weather.children[0]!.visible).toBe(false);
  });

  it('asks for new light only when the clouds change, also after a jump', () => {
    const weather = new Weather(null);
    expect(weather.update(camera, [], 1 / 60)).toBe(false);
    weather.change('rain', true);
    expect(weather.update(camera, [], 1 / 60)).toBe(true);
    expect(weather.update(camera, [], 1 / 60)).toBe(false);
  });

  it('draws the puddles where the cars feel them', () => {
    new Weather(null).change('rain', true);
    const { data, width } = soaked.pools.value!.image as { data: Uint8Array; width: number };
    for (const [i, j] of [
      [3, 9],
      [200, 411],
      [511, 0],
    ] as const)
      expect(data[j * width + i]! / 255).toBeCloseTo(puddleAt(((i + 0.5) / width) * 64, ((j + 0.5) / width) * 64), 2);
  });
});
