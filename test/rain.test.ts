import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Mesh } from 'three';

import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import type { CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { PUDDLE_TILE, puddleAt, waterAt } from '../src/physics/Rain.js';
import { Tire } from '../src/physics/Tire.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { kmh, run, simulate } from './helpers.js';

interface Weather {
  readonly water: number;
  readonly puddles?: number;
}
const start = (speed: number, rain: Weather | null, wear = 0, config: CarConfigInput = {}, surface = 'asphalt') => {
  const car = simulate(
    { assists: { autoReverse: false }, ...config },
    { speed: speed / 3.6 },
    new FlatWorld(0, surface),
  );
  car.wearTires(wear);
  if (rain) car.emit('rain', rain);
  return car;
};
/** Metres to a stop from this many km/h. */
const stop = (...args: Parameters<typeof start>): number => {
  const car = start(...args);
  run(car, 0.2);
  const from = car.body.position.z;
  car.input.brake = 1;
  run(car, 25, () => car.forwardSpeed < 0.3);
  return car.body.position.z - from;
};
/** Speed in km/h at which the front tires lose the road, or null if they never do. */
const floats = (water: number, wear = 0): number | null => {
  const car = start(45, { water }, wear);
  let at: number | null = null;
  car.on('aquaplaning', ({ axle, speed }) => {
    if (axle === 'front') at ??= kmh(speed);
  });
  car.input.throttle = 1;
  run(car, 12, () => at !== null);
  return at;
};

describe('rain', () => {
  it('makes braking longer, and much longer on bald tires', () => {
    const dry = stop(100, null),
      wet = stop(100, { water: 0.5 });
    expect(wet / dry).toBeWithin(1.2, 1.5);
    expect(stop(100, { water: 0.5 }, 0.8) / wet).toBeWithin(1.4, 2.4);
    // Half worn, they still do their job on a wet road without deep water.
    expect(stop(100, { water: 0.5 }, 0.4) / wet).toBeLessThan(1.2);
  });

  it('matters less on gravel than on dirt, and not at all on ground that is always wet', () => {
    const longer = (surface: string): number =>
      stop(50, { water: 0.5 }, 0, {}, surface) / stop(50, null, 0, {}, surface);
    expect(longer('gravel')).toBeLessThan(1.12);
    expect(longer('dirt')).toBeGreaterThan(1.2);
    expect(longer('wet')).toBeWithin(0.97, 1.03);
  });

  it('lifts tires off the road at speeds that were measured with real ones', () => {
    // Cars with good tires start to float between 72 and 93 km/h, half-worn ones about 6 km/h sooner.
    const fresh = floats(5)!;
    expect(fresh).toBeWithin(78, 96);
    expect(fresh - floats(5, 0.4)!).toBeWithin(3, 12);
    expect(floats(5, 0.8)).toBeWithin(50, 72);
    // The tread takes up this much by itself.
    expect(floats(0.8)).toBeNull();
  });

  it('takes the steering away while the front tires float', () => {
    const turn = (rain: Weather | null): number => {
      const car = start(120, rain);
      run(car, 0.2);
      car.input.steer = -0.5;
      run(car, 0.7);
      return car.body.angularVelocity.y;
    };
    expect(turn({ water: 6 })).toBeLessThan(turn(null) * 0.4);
  });

  it('pulls the car to the side where a puddle is', () => {
    class Puddle extends FlatWorld {
      override raycast(...[origin, direction, far, hit]: Parameters<FlatWorld['raycast']>): boolean {
        const found = super.raycast(origin, direction, far, hit);
        // The left is +x.
        hit.water = origin.x > 0 && origin.z > 5 && origin.z < 30 ? 6 : 0;
        return found;
      }
    }
    const drift = (speed: number): number => {
      const car = simulate({}, { speed: speed / 3.6 }, new Puddle());
      car.input.throttle = 0.2;
      run(car, 2.5);
      return car.body.position.x;
    };
    expect(drift(60)).toBeWithin(0.05, 0.6);
    expect(drift(110)).toBeGreaterThan(1);
  });

  it('slows the car down and keeps its tires cool', () => {
    const roll = (rain: Weather | null): CarSimulation => {
      const car = start(75, rain);
      run(car, 6);
      return car;
    };
    const dry = roll(null),
      wet = roll({ water: 1 });
    expect(wet.forwardSpeed).toBeLessThan(dry.forwardSpeed - 0.3);
    expect(wet.wheels[2].tire.temperature).toBeLessThan(dry.wheels[2].tire.temperature - 1);
    expect(wet.wheels[2].roadTemperature).toBeCloseTo(22, 5);
  });

  it('gathers in puddles that are where the game can draw them', () => {
    let covered = 0;
    const N = 200;
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const deep = puddleAt((i / N) * PUDDLE_TILE, (j / N) * PUDDLE_TILE);
        expect(deep).toBeWithin(0, 1.0001);
        if (deep > 0.5) covered++;
      }
    expect(covered / N ** 2).toBeWithin(0.05, 0.3);
    expect(puddleAt(3.3 - PUDDLE_TILE, 7.1 + 2 * PUDDLE_TILE)).toBeCloseTo(puddleAt(3.3, 7.1), 9);
    const car = start(60, { water: 0.4, puddles: 5 });
    run(car, 2, () => {
      const [{ contactPoint: p, waterDepth }] = car.wheels;
      expect(waterDepth).toBeCloseTo(waterAt({ water: 0.4, puddles: 5 }, p.x, p.z), 9);
    });
  });

  it('can be told by the world instead, such as for a ford', () => {
    const ground = new Mesh(new BoxGeometry(50, 1, 400));
    ground.position.y = -0.5;
    const car = simulate({}, { speed: 10 }, new MeshWorld(ground));
    run(car, 0.1);
    expect(car.wheels[0].waterDepth).toBe(0);
    ground.userData['water'] = 12;
    car.emit('rain', { water: 1 });
    run(car, 0.1);
    expect(car.wheels[0].waterDepth).toBe(12);
  });

  it('is part of the state, turns the rain light on, and stays through a reset', () => {
    const car = start(50, null, 0, { lights: { rainLight: { automatic: true } } }),
      events: unknown[] = [];
    car.on('rain', (rain) => events.push(rain));
    expect(car.wetness).toBe(0);
    expect(car.emit('rain', { water: 0.6 })).toBe(true);
    expect(car.emit('rain', { water: 0.6, puddles: 0 })).toBe(false);
    expect(events).toEqual([{ water: 0.6, puddles: 0 }]);
    expect(car.wetness).toBe(1);
    let lit = false;
    run(car, 0.5, () => void (lit ||= car.state.getState().lamps.rainLight));
    expect(lit).toBe(true);
    car.reset();
    expect(car.state.getState().rain.water).toBe(0.6);
    expect(() => car.emit('rain', { water: NaN })).toThrow('depth of the water');
  });

  it('is saved, and saves from before there was rain still load', () => {
    const car = start(130, { water: 0.7, puddles: 6 });
    car.input.throttle = 0.6;
    run(car, 1);
    const save = structuredClone(car.save());
    run(car, 2);
    const there = car.body.position.clone(),
      other = simulate({ assists: { autoReverse: false } });
    other.load(save);
    other.input.throttle = 0.6;
    run(other, 2);
    expect(other.body.position.toArray()).toEqual(there.toArray());

    const old = JSON.parse(JSON.stringify(simulate().save())) as Record<string, Record<string, unknown>>;
    delete old['state']!['rain'];
    delete old['car']!['floating'];
    for (const wheel of old['wheels'] as unknown as Record<string, Record<string, unknown>>[]) {
      delete wheel['wet'];
      delete wheel['waterDepth'];
      delete wheel['tire']!['pressed'];
    }
    other.load(old as unknown as CarSave);
    expect(other.state.getState().rain).toEqual({ water: 0, puddles: 0 });
  });
});

describe('worn edges', () => {
  /** How hard the car corners to the left at 72 km/h, in g. The right tires then stand on their outer edges. */
  const corner = (bald: 'inner' | 'outer' | 'none'): number => {
    const car = simulate({}, { speed: 20 });
    for (const { tire } of car.wheels) if (bald !== 'none') tire.tread[bald === 'inner' ? 0 : 2] = 1;
    let sum = 0,
      steps = 0;
    run(car, 4, (time) => {
      car.input.steer = -Math.min(1, time / 2);
      car.input.throttle = Math.max(0, (20 - car.forwardSpeed) * 0.5);
      if (time < 2.5) return;
      sum += (car.body.angularVelocity.y * car.forwardSpeed) / 9.81;
      steps++;
    });
    return sum / steps;
  };

  it('cost the car grip in corners, whichever they are', () => {
    const fresh = corner('none');
    expect(corner('inner') / fresh).toBeWithin(0.8, 0.95);
    expect(corner('outer') / fresh).toBeWithin(0.8, 0.95);
  });

  it('cost a tire most where it is pressed down', () => {
    const { tires, surfaces } = resolveCarConfig({});
    const push = (bald: 0 | 2, pressed: number): number => {
      const tire = new Tire(tires.front);
      tire.tread[bald] = 1;
      for (let i = 0; i < 200; i++) {
        tire.pressed = pressed;
        tire.update(4000, 20, 2, 0, 0, 0, surfaces['asphalt']!, 1 / 960);
      }
      return -tire.forceY;
    };
    expect(push(2, 0.8)).toBeLessThan(push(0, 0.8) * 0.85);
    expect(push(0, -0.8)).toBeLessThan(push(2, -0.8) * 0.85);
    expect(push(0, 0)).toBeCloseTo(push(2, 0), 6);
  });
});
