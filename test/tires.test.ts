import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry } from 'three';

import { type CarConfigInput, extendCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatSpots } from '../src/physics/FlatSpots.js';
import type { CarEventMap } from '../src/state/events.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const damage: CarConfigInput = { tireDamage: { flatSpots: true, blowouts: true } };
const noAbs: CarConfigInput = { ...damage, assists: { abs: false, autoReverse: false } };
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
    expect(stop({ ...damage, assists: { autoReverse: false } }).state.getState().tires).toEqual([
      'intact',
      'intact',
      'intact',
      'intact',
    ]);
    expect(stop(noAbs).state.getState().tires).toContain('flatSpotted');
    expect(stop({ assists: noAbs.assists! }).state.getState().tires).not.toContain('flatSpotted');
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

describe('driving on flat spots', () => {
  const worn = (depth: number, config: CarConfigInput = {}, speed = 20): CarSimulation => {
    const car = simulate(config, { speed });
    run(car, 0.5);
    if (depth > 0) for (const w of car.wheels) w.tire.flatSpots.grind(w.index, depth);
    return car;
  };

  it('costs speed, more with deeper ones', () => {
    const coast = (depth: number): number => {
      const car = worn(depth);
      car.drivetrain.selectGear(0);
      run(car, 4);
      return car.forwardSpeed;
    };
    const [round, shallow, deep] = [coast(0), coast(0.002), coast(0.008)] as const;
    expect(shallow).toBeLessThan(round - 0.1);
    expect(deep).toBeLessThan(shallow - 0.3);
  });

  it('lengthens hard stops', () => {
    const stop = (depth: number): number => {
      const car = worn(depth, { assists: { autoReverse: false } }, 28),
        from = car.body.position.z;
      car.input.brake = 1;
      run(car, 10, () => car.forwardSpeed < 0.3);
      return car.body.position.z - from;
    };
    expect(stop(0.008)).toBeGreaterThan(stop(0) + 1);
  });

  it('tugs at the steering wheel once per turn, slowly enough to catch at 60 Hz', () => {
    const pulse = (depth: number): number => {
      const car = simulate({}, { speed: 28 });
      run(car, 0.5);
      if (depth > 0) car.wheels[0]!.tire.flatSpots.grind(0, depth);
      const felt: number[] = [];
      let step = 0;
      run(car, 1, () => {
        if (step++ % 4 === 0) felt.push(car.steeringTorque);
      });
      return Math.max(...felt) - Math.min(...felt);
    };
    expect(pulse(0.003)).toBeGreaterThan(pulse(0) + 10);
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
    run(car, 1);
    expect(car.wheels[2]!.tire.pressure).toBe(1);
    expect(car.state.getState().tires[2]).toBe('intact');
  });

  it('do not come back right after a repair', () => {
    const car = simulate(damage),
      events = blowouts(car);
    car.wheels[0]!.tire.temperature = 320;
    run(car, 1);
    car.repair();
    run(car, 0.5);
    expect(events).toHaveLength(1);
    expect(car.state.getState().tires[0]).toBe('intact');
  });

  it('come from heat and wear, but only if turned on', () => {
    const hot = (config: CarConfigInput): CarEventMap['blowout'][] => {
      const car = simulate(config),
        events = blowouts(car);
      car.wheels[1]!.tire.temperature = 320;
      car.wheels[0]!.tire.wear = 1;
      run(car, 1);
      return events;
    };
    expect(hot(damage)).toEqual([
      { wheel: 0, cause: 'wear' },
      { wheel: 1, cause: 'heat' },
    ]);
    expect(hot({})).toEqual([]);
    expect(hot({ tireDamage: { ...damage.tireDamage, rate: 0 } })).toEqual([]);
  });

  it('come from hitting a kerb fast, not from creeping over it', () => {
    const world = new Group().add(new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)));
    const kerb = new Mesh(new BoxGeometry(20, 0.11, 60));
    kerb.position.set(0, 0.055, 40);
    world.add(kerb);
    world.updateMatrixWorld(true);
    const hit = (speed: number, rate = 1): string[] => {
      const car = simulate({ tireDamage: { blowouts: true, rate } }, { speed }, new MeshWorld(world)),
        events = blowouts(car);
      if (speed < 10) car.input.throttle = 0.2;
      run(car, 30 / speed, () => car.body.position.z > 16);
      expect(car.body.position.z).toBeGreaterThan(12);
      return events.map((e) => e.cause);
    };
    expect(hit(25)).toContain('impact');
    expect(hit(4)).toEqual([]);
    expect(hit(25, 0.2)).toEqual([]);
  });

  it('leave hard driving alone', () => {
    const car = simulate({ ...damage, assists: { tractionControl: false } }, { speed: 15 }),
      events = blowouts(car);
    car.input.throttle = 1;
    car.input.steer = 1;
    run(car, 20);
    expect(events).toEqual([]);
  });
});

describe('tire damage', () => {
  it('grows with a rate that can change while driving', () => {
    const depthAfter = (rate: number): number => {
      const car = simulate(noAbs, { speed: 30 });
      car.configure(extendCarConfig(car.config, { tireDamage: { rate } }));
      car.input.brake = 1;
      run(car, 1.5);
      return Math.max(...car.wheels.map((w) => w.tire.flatSpots.depth));
    };
    expect(depthAfter(0)).toBe(0);
    expect(depthAfter(3) / depthAfter(1)).toBeCloseTo(3, 0);
  });

  it('never grinds away more than a tire has, even with blowouts off', () => {
    const car = simulate({ ...noAbs, tireDamage: { flatSpots: true, rate: 500 } }, { speed: 30 });
    car.input.brake = 1;
    run(car, 3);
    expect(Math.max(...car.wheels.map((w) => w.tire.flatSpots.depth))).toBeCloseTo(0.009, 6);
  });

  it('can be repaired tire by tire while driving, without a jolt', () => {
    const car = simulate({}, { speed: 20 }),
      repaired: number[] = [];
    car.on('tireRepair', ({ wheel }) => repaired.push(wheel));
    car.blowTire(0);
    car.blowTire(3);
    run(car, 1);
    car.repairTires(0);
    expect(car.state.getState().tires).toEqual(['intact', 'intact', 'intact', 'blown']);
    let hardest = 0;
    run(car, 1, () => void (hardest = Math.max(hardest, car.wheels[0]!.load)));
    expect(hardest).toBeLessThan(2 * car.wheels[0]!.staticLoad);
    car.repairTires();
    expect(car.state.getState().tires).toEqual(['intact', 'intact', 'intact', 'intact']);
    expect(repaired).toEqual([0, 0, 1, 2, 3]);
  });
});

describe('temperatures', () => {
  const tireAfter = (simulation: CarConfigInput['simulation'], ground = 'asphalt'): number => {
    const car = simulate({ simulation: simulation! }, { speed: 20 }, new FlatWorld(0, ground));
    run(car, 30);
    return car.temperatures.tires[0]!;
  };

  it('of air and road pass to the tires', () => {
    const normal = tireAfter({});
    expect(tireAfter({ ambientTemperature: -10 })).toBeLessThan(normal - 2);
    expect(tireAfter({ roadTemperature: 60 })).toBeGreaterThan(normal + 0.5);
    expect(tireAfter({}, 'ice')).toBeLessThan(normal - 0.5);
  });

  it('can be read in one place', () => {
    const car = simulate({ simulation: { ambientTemperature: 5, roadTemperature: 12 } }, {}, new FlatWorld(0, 'ice'));
    run(car, 0.1);
    const { air, road, tires, brakes } = car.temperatures;
    expect(air).toBe(5);
    expect(road).toEqual([-5, -5, -5, -5]);
    expect(tires[0]).toBeCloseTo(65, 0);
    expect(brakes[3]).toBeCloseTo(5, 1);
  });
});

describe('ABS on ice', () => {
  const brake = (abs: boolean, steer: number, preset: CarConfigInput): { car: CarSimulation; turning: number } => {
    const car = simulate({ ...preset, assists: { abs, autoReverse: false } }, { speed: 14 }, new FlatWorld(0, 'ice'));
    car.input.brake = 1;
    car.input.steer = steer;
    let turning = 0,
      steps = 0;
    run(car, 30, (time) => {
      const [wheel] = car.wheels;
      if (time > 1 && car.forwardSpeed > 4) {
        turning += (wheel!.spin * wheel!.tireConfig.radius) / car.forwardSpeed;
        steps++;
      }
      return car.body.velocity.length() < 0.5;
    });
    return { car, turning: turning / steps };
  };

  it.each(['gt', 'muscle', 'hotHatch'] as const)('keeps the %s steerable without stopping later', (name) => {
    const straight = brake(true, 0, presets[name]),
      locked = brake(false, 0, presets[name]);
    expect(straight.turning).toBeGreaterThan(0.75);
    expect(locked.turning).toBeLessThan(0.1);
    expect(straight.car.body.position.z).toBeLessThan(locked.car.body.position.z * 1.02);
    // Engine braking would spin it if nothing held against that.
    const aside = Math.abs(brake(true, 0.4, presets[name]).car.body.position.x);
    expect(aside).toBeGreaterThan(25);
    expect(Math.abs(brake(false, 0.4, presets[name]).car.body.position.x)).toBeLessThan(5);
  });
});
