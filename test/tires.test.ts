import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry } from 'three';

import type { CarConfigInput } from '../src/config/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatSpots } from '../src/physics/FlatSpots.js';
import type { CarEventMap } from '../src/state/events.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

const noAbs: CarConfigInput = { assists: { abs: false, autoReverse: false } };
const blowouts = (car: CarSimulation): CarEventMap['blowout'][] => {
  const events: CarEventMap['blowout'][] = [];
  car.on('blowout', (e) => events.push(e));
  return events;
};

describe('flat spots', () => {
  it('are as wide as their depth makes them', () => {
    const spots = new FlatSpots(() => 0.33);
    spots.grind(1, 0.003);
    expect(spots.at(1)).toBeCloseTo(0.003, 3);
    expect(spots.at(1 + 2 * Math.PI)).toBe(spots.at(1));
    // Half the width of the chord that cuts 3 mm off a circle of 33 cm: 7.7 degrees.
    expect(spots.at(1 + 0.05)).toBeGreaterThan(0);
    expect(spots.at(1 + 0.25)).toBe(0);
    expect(spots.at(1 - 0.25)).toBe(0);
  });

  it('come from locked wheels, which ABS prevents', () => {
    const stop = (config: CarConfigInput): CarSimulation => {
      const car = simulate(config, { speed: 33 });
      car.input.brake = 1;
      run(car, 6, () => car.forwardSpeed < 0.2);
      return car;
    };
    expect(stop({ assists: { autoReverse: false } }).state.getState().tires).toEqual([
      'intact',
      'intact',
      'intact',
      'intact',
    ]);
    expect(stop(noAbs).state.getState().tires).toContain('flatSpotted');
    expect(
      stop({
        ...noAbs,
        tires: { front: { flatSpots: { rate: 0 } }, rear: { flatSpots: { rate: 0 } } },
      }).state.getState().tires,
    ).not.toContain('flatSpotted');
  });

  it('stay shallower than the tire if it is made smaller', () => {
    let radius = 0.6;
    const spots = new FlatSpots(() => radius);
    spots.grind(0, 1);
    radius = 0.1;
    expect(spots.at(0)).toBeLessThanOrEqual(0.02 + 1e-9);
  });

  it('shake the wheel until repaired', () => {
    const shake = (car: CarSimulation): number => {
      let low = Infinity,
        high = 0;
      run(car, 1, () => {
        low = Math.min(low, car.wheels[0]!.load);
        high = Math.max(high, car.wheels[0]!.load);
      });
      return high - low;
    };
    const car = simulate({ surfaces: { asphalt: { roughness: 0 } } }, { speed: 20 });
    run(car, 2);
    const smooth = shake(car);
    car.wheels[0]!.tire.flatSpots.grind(0, 0.004);
    expect(shake(car)).toBeGreaterThan(smooth + 200);
    car.repair();
    run(car, 1);
    expect(shake(car)).toBeLessThan(smooth + 50);
  });
});

describe('blowouts', () => {
  it('drop the car onto its rim, drag it to that side and slow it down', () => {
    const coast = (burst: boolean): CarSimulation => {
      const car = simulate({}, { speed: 25 });
      run(car, 0.5);
      if (burst) car.blowTire(0);
      run(car, 3);
      return car;
    };
    const good = coast(false),
      bad = coast(true);
    expect(bad.wheels[0]!.deflection).toBeGreaterThan(good.wheels[0]!.deflection + 0.04);
    expect(bad.body.position.x).toBeGreaterThan(good.body.position.x + 0.3);
    expect(bad.forwardSpeed).toBeLessThan(good.forwardSpeed - 0.25);
    expect(bad.state.getState().tires).toEqual(['blown', 'intact', 'intact', 'intact']);
  });

  it('happen once per tire, and a repair fits a new one', () => {
    const car = simulate(),
      events = blowouts(car);
    car.blowTire(2);
    car.blowTire(2);
    run(car, 1);
    expect(events).toEqual([{ wheel: 2, cause: 'command' }]);
    expect(car.wheels[2]!.tire.pressure).toBeLessThan(0.01);
    car.repair();
    expect(car.wheels[2]!.tire.pressure).toBe(1);
    expect(car.state.getState().tires[2]).toBe('intact');
  });

  it('do not come back right after a repair', () => {
    const car = simulate(),
      events = blowouts(car);
    car.wheels[0]!.tire.temperature = 300;
    run(car, 0.1);
    car.repair();
    run(car, 0.5);
    expect(events).toHaveLength(1);
    expect(car.state.getState().tires[0]).toBe('intact');
  });

  it('come from heat and wear, unless turned off', () => {
    const hot = (enabled: boolean): CarEventMap['blowout'][] => {
      const car = simulate({ tires: { front: { blowout: { enabled } } } }),
        events = blowouts(car);
      car.wheels[1]!.tire.temperature = 300;
      car.wheels[0]!.tire.wear = 1;
      run(car, 0.1);
      return events;
    };
    expect(hot(true)).toEqual([
      { wheel: 0, cause: 'wear' },
      { wheel: 1, cause: 'heat' },
    ]);
    expect(hot(false)).toEqual([]);
  });

  it('come from hitting a kerb fast, not from creeping over it', () => {
    const world = new Group().add(new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)));
    const kerb = new Mesh(new BoxGeometry(20, 0.11, 60));
    kerb.position.set(0, 0.055, 40);
    world.add(kerb);
    world.updateMatrixWorld(true);
    const hit = (speed: number): string[] => {
      const car = simulate({}, { speed }, new MeshWorld(world)),
        events = blowouts(car);
      if (speed < 10) car.input.throttle = 0.2;
      run(car, 30 / speed, () => car.body.position.z > 16);
      expect(car.body.position.z).toBeGreaterThan(12);
      return events.map((e) => e.cause);
    };
    expect(hit(25)).toContain('impact');
    expect(hit(4)).toEqual([]);
  });

  it('leave hard driving alone', () => {
    const car = simulate({ assists: { tractionControl: false } }, { speed: 15 }),
      events = blowouts(car);
    car.input.throttle = 1;
    car.input.steer = 1;
    run(car, 20);
    expect(events).toEqual([]);
  });
});
