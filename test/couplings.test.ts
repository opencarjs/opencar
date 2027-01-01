import { describe, expect, it } from 'bun:test';

import type { Vector3 } from 'three';

import type { CarConfigInput } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld, type RayHit } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const stateOf = (car: CarSimulation) => car.state.getState();
/** Ice under the left wheels only. */
class HalfIce extends FlatWorld {
  override raycast(origin: Vector3, direction: Vector3, max: number, hit: RayHit): boolean {
    const found = super.raycast(origin, direction, max, hit);
    if (found && origin.x > 0) hit.surface = 'ice';
    return found;
  }
}
/** Full throttle against the brakes. */
const strain = (car: CarSimulation, seconds: number): void => {
  Object.assign(car.input, { throttle: 1, brake: 1 });
  run(car, seconds);
};
const topSpeed = (car: CarSimulation, seconds = 6): number => {
  Object.assign(car.input, { throttle: 1, brake: 0 });
  run(car, seconds);
  return car.forwardSpeed;
};

describe('the clutch', () => {
  it('heats up by slipping, and cools down again', () => {
    const car = simulate();
    strain(car, 10);
    const hot = car.temperatures.clutch;
    expect(hot).toBeGreaterThan(130);
    Object.assign(car.input, { throttle: 0, brake: 0 });
    run(car, 60);
    expect(car.temperatures.clutch).toBeLessThan(hot - 5);
  });

  it('stays cool when launched hard once in a while', () => {
    const car = simulate({ mechanicalDamage: { clutch: true } });
    for (let i = 0; i < 5; i++) {
      topSpeed(car, 2);
      Object.assign(car.input, { throttle: 0, brake: 0.9 });
      run(car, 3, () => car.forwardSpeed < 0.5);
    }
    expect(car.temperatures.clutch).toBeLessThan(130);
    expect(car.drivetrain.clutchWear).toBeLessThan(0.01);
  });

  it('wears and then burns when held too long, if that is turned on', () => {
    const seen: string[] = [];
    const car = simulate({ mechanicalDamage: { clutch: true } });
    car.on('clutchDamage', ({ condition, cause }) => seen.push(`${condition} ${cause}`));
    strain(car, 45);
    expect(seen).toEqual(['worn heat', 'burnt heat']);
    expect(stateOf(car).clutchCondition).toBe('burnt');
    const safe = simulate();
    strain(safe, 45);
    expect(stateOf(safe).clutchCondition).toBe('healthy');
  });

  it('slips when worn, gives no drive when burnt, and can be repaired', () => {
    const healthy = topSpeed(simulate()),
      worn = simulate(),
      burnt = simulate();
    worn.wearClutch(0.95);
    burnt.wearClutch();
    expect(stateOf(worn).clutchCondition).toBe('worn');
    expect(topSpeed(worn)).toBeLessThan(healthy - 1);
    expect(topSpeed(burnt)).toBeLessThan(3);
    burnt.repair();
    expect(stateOf(burnt).clutchCondition).toBe('healthy');
    expect(topSpeed(burnt)).toBeGreaterThan(healthy * 0.8);
  });

  it('wears faster at a higher rate, and not at all at 0', () => {
    const wear = (rate: number): number => {
      const car = simulate({ mechanicalDamage: { clutch: true, rate } });
      strain(car, 8);
      return car.drivetrain.clutchWear;
    };
    expect(wear(0)).toBe(0);
    expect(wear(3) / wear(1)).toBeCloseTo(3, 1);
  });
});

describe('differentials', () => {
  const spinning = (type: 'open' | 'limitedSlip' | 'locked', damage = false): CarSimulation => {
    const config: CarConfigInput = {
      assists: { tractionControl: false, stabilityControl: false },
      drivetrain: { rearDifferential: { type } },
      mechanicalDamage: { differentials: damage, rate: 20 },
    };
    const car = simulate(config, {}, new HalfIce());
    Object.assign(car.input, { throttle: 1, brake: 0.12 });
    return car;
  };

  it('heat up when one wheel spins, unless they are locked', () => {
    const rise = (type: 'open' | 'locked'): number => {
      const car = spinning(type);
      run(car, 20);
      return car.temperatures.differentials.rear;
    };
    expect(rise('open')).toBeGreaterThan(60);
    expect(rise('locked')).toBeLessThan(51);
  });

  it('break from that, if it is turned on', () => {
    const broken = (damage: boolean): readonly string[] => {
      const car = spinning('open', damage);
      // Hot already, which saves two minutes.
      (car.drivetrain.heat.differentials as Record<string, number>)['rear'] = 150;
      run(car, 10);
      return stateOf(car).brokenDifferentials;
    };
    expect(broken(true)).toEqual(['rear']);
    expect(broken(false)).toEqual([]);
  });

  it('lock less when hot', () => {
    const car = simulate();
    (car.drivetrain.heat.differentials as Record<string, number>)['rear'] = 200;
    run(car, 0.1);
    expect(car.drivetrain.heat.locking.rear).toBeWithin(0.4, 0.7);
  });

  it('leave a car with two driven wheels standing', () => {
    const car = simulate();
    car.breakDifferential('rear');
    expect(topSpeed(car)).toBeLessThan(0.5);
    expect(car.drivetrain.rpm).toBeGreaterThan(3000);
    car.repair();
    expect(stateOf(car).brokenDifferentials).toEqual([]);
    expect(topSpeed(car)).toBeGreaterThan(20);
  });

  it('leave the other axle of an all-wheel drive', () => {
    const whole = topSpeed(simulate(presets.rally));
    for (const name of ['front', 'rear', 'center'] as const) {
      const car = simulate(presets.rally);
      car.breakDifferential(name);
      const speed = topSpeed(car);
      expect(speed).toBeGreaterThan(8);
      expect(speed).toBeLessThan(whole);
    }
    const car = simulate(presets.rally);
    for (const name of ['front', 'rear'] as const) car.breakDifferential(name);
    expect(stateOf(car).brokenDifferentials).toEqual(['front', 'rear']);
    expect(topSpeed(car)).toBeLessThan(0.5);
  });

  it('can only break where there is one', () => {
    expect(() => simulate().breakDifferential('front')).toThrow('no front differential');
  });
});
