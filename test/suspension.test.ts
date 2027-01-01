import { describe, expect, it } from 'bun:test';

import { Vector3 } from 'three';

import {
  type CarConfigInput,
  defaultCarConfig,
  extendCarConfig,
  parseCarConfig,
  presets,
  resolveCarConfig,
  type SuspensionType,
} from '../src/index.js';
import type { CarSave } from '../src/physics/CarSimulation.js';
import type { RayHit, VehicleWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const rear = (type: SuspensionType, more: object = {}): CarConfigInput => ({ suspension: { rear: { type, ...more } } });
const TYPES = ['macPherson', 'doubleWishbone', 'multiLink', 'solidAxle', 'leafSpring'] as const;

/** Flat, with a bump of 5 cm that only the left wheels meet. */
const bumpOnTheLeft: VehicleWorld = {
  raycast(origin: Vector3, direction: Vector3, range: number, hit: RayHit): boolean {
    if (direction.y > -0.5) return false;
    const along = (origin.z - 12) / 0.6,
      height = origin.x > 0 && along > 0 && along < 1 ? 0.05 * Math.sin(along * Math.PI) : 0,
      distance = (origin.y - height) / -direction.y;
    if (distance < 0 || distance > range) return false;
    hit.distance = distance;
    hit.normal.set(0, 1, 0);
    hit.surface = 'asphalt';
    return true;
  },
};

describe('suspension types', () => {
  it('bring their numbers, under what the same layer says', () => {
    const plain = resolveCarConfig(rear('solidAxle')).suspension.rear,
      own = resolveCarConfig(rear('solidAxle', { beamMass: 120, camber: undefined })).suspension.rear;
    expect(plain.beamMass).toBeGreaterThan(0);
    expect(plain.camberGain).toBe(0);
    expect(own.beamMass).toBe(120);
    expect(own.camber).toBe(plain.camber);
    // The other axle keeps its own.
    expect(resolveCarConfig(rear('solidAxle')).suspension.front).toEqual(defaultCarConfig.suspension.front);
  });

  it('keep what later layers change, and come through JSON', () => {
    const car = extendCarConfig(resolveCarConfig(rear('leafSpring')), { suspension: { rear: { windUp: 0.002 } } });
    expect(car.suspension.rear).toMatchObject({ type: 'leafSpring', windUp: 0.002 });
    expect(parseCarConfig(JSON.parse(JSON.stringify(car)))).toEqual(car);
  });

  it('go back to the default car', () => {
    const back = extendCarConfig(
      resolveCarConfig({ suspension: { front: { type: 'leafSpring' } } }, rear('solidAxle')),
      {
        suspension: { front: { type: 'independent' }, rear: { type: 'independent' } },
      },
    );
    expect(back).toEqual(defaultCarConfig);
  });

  it('are checked', () => {
    expect(() => parseCarConfig({ suspension: { rear: { type: 'leaf' } } })).toThrow(/suspension\.rear\.type/);
    expect(() => parseCarConfig({ suspension: { rear: { type: 'solidAxle', beamMass: 900 } } })).toThrow(/beamMass/);
  });

  it('stand still at ride height and drive straight', () => {
    for (const type of TYPES) {
      const car = simulate({ suspension: { front: { type }, rear: { type } } });
      run(car, 3);
      for (const w of car.wheels) expect(Math.abs(w.compression + w.suspension.rideHeight)).toBeLessThan(0.006);
      expect(car.body.velocity.length()).toBeLessThan(0.002);
      car.input.throttle = 0.6;
      run(car, 5);
      expect(car.forwardSpeed).toBeGreaterThan(12);
      expect(Math.abs(car.body.position.x)).toBeLessThan(0.3);
    }
  });

  it('carry the same weight with a beam as without', () => {
    const load = (config: CarConfigInput): number => {
      const car = simulate(config);
      run(car, 3);
      return car.wheels.reduce((sum, w) => sum + w.load, 0);
    };
    expect(load(rear('solidAxle'))).toBeCloseTo(load({}), -2);
  });
});

describe('a solid axle', () => {
  const overTheBump = (type: SuspensionType): { lean: number; push: number } => {
    const car = simulate(rear(type), { speed: 10 }, bumpOnTheLeft),
      right = car.wheels[3],
      before = right.camber;
    let lean = 0,
      push = 0;
    run(car, 2.2, () => {
      lean = Math.max(lean, Math.abs(right.camber - before) * (180 / Math.PI));
      push = Math.max(push, Math.abs(car.body.angularVelocity.y));
    });
    return { lean, push };
  };

  it('passes a bump on to the wheel on the other side', () => {
    const joined = overTheBump('solidAxle'),
      single = overTheBump('independent');
    expect(joined.lean).toBeGreaterThan(1);
    expect(single.lean).toBeLessThan(0.5);
    expect(joined.push).toBeGreaterThan(2 * single.push);
  });

  it('keeps its tires upright while the body leans', () => {
    const lean = (type: SuspensionType): number => {
      const car = simulate(rear(type, { camber: 0 }), { speed: 22 });
      car.input.steer = 0.5;
      run(car, 2, () => void (car.input.throttle = Math.max(0, Math.min(1, (22 - car.forwardSpeed) * 0.8 + 0.2))));
      // The left and right of the car against the road, plus the camber of the wheel.
      const body = Math.asin(new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion).y);
      return Math.abs(body - car.wheels[2].camber);
    };
    expect(lean('solidAxle')).toBeLessThan(0.5 * lean('independent'));
  });

  it('treats left and right the same', () => {
    const turn = (way: 1 | -1): number[] => {
      const car = simulate(
        { suspension: { front: { type: 'solidAxle' }, rear: { type: 'leafSpring' } } },
        { speed: 20 },
      );
      car.input.steer = 0.4 * way;
      run(car, 2);
      return [car.body.position.x * way, car.body.position.z];
    };
    const [left, right] = [turn(-1), turn(1)];
    expect(left[0]).toBeCloseTo(right[0]!, 1);
    expect(left[1]).toBeCloseTo(right[1]!, 1);
  });
});

describe('leaf springs', () => {
  it('hop when the tires let go', () => {
    const turns = (type: SuspensionType): number => {
      const car = simulate({ ...presets.muscle, ...rear(type), assists: { tractionControl: false } });
      let count = 0,
        last = 0,
        rising = false;
      car.input.throttle = 1;
      run(car, 1.5, () => {
        const { twist } = car.wheels[2];
        if (twist !== last && twist > last !== rising) {
          rising = !rising;
          count++;
        }
        last = twist;
      });
      return count;
    };
    expect(turns('leafSpring')).toBeGreaterThan(6);
    expect(turns('solidAxle')).toBe(0);
  });

  it('hold still under small bumps until the leaves slip', () => {
    const travel = (springFriction: number): number => {
      const car = simulate(
        {
          suspension: { front: { type: 'leafSpring', springFriction }, rear: { type: 'leafSpring', springFriction } },
          surfaces: { asphalt: { roughness: 0.006 } },
        },
        { speed: 15 },
      );
      let sum = 0;
      run(car, 1);
      run(car, 3, () => void (sum += Math.abs(car.wheels[2].hubSpeed - car.body.velocity.y)));
      return sum;
    };
    expect(travel(1500)).toBeLessThan(0.9 * travel(0));
  });

  it('continue exactly from a save, and load older ones', () => {
    const config = rear('leafSpring'),
      car = simulate(config);
    car.input.throttle = 1;
    run(car, 1.1);
    const save = JSON.parse(JSON.stringify(car.save())) as { wheels: Record<string, unknown>[] } & CarSave,
      copy = simulate(config);
    copy.load(save);
    for (const each of [car, copy]) {
      each.input.throttle = 1;
      run(each, 2);
    }
    expect(copy.body.position.toArray()).toEqual(car.body.position.toArray());
    for (const wheel of save.wheels) for (const field of ['stuck', 'twist', 'twistSpeed']) delete wheel[field];
    copy.load(save);
    expect(copy.wheels[2].twist).toBe(0);
  });

  it('stay calm with any numbers', () => {
    for (const more of [
      { windUp: 1e-5 },
      { windUp: 0.05 },
      { springFriction: 30_000 },
      { beamMass: 250 },
      { springSpacing: 0.1 },
      { rollCenterHeight: 0.6 },
      { bumpSteer: 60 },
    ]) {
      const car = simulate({
        suspension: { front: { type: 'leafSpring', ...more }, rear: { type: 'leafSpring', ...more } },
        simulation: { tireSubsteps: 1 },
      });
      run(car, 2);
      expect(car.body.velocity.length()).toBeLessThan(0.01);
      car.input.throttle = 1;
      run(car, 2);
      car.input.steer = 0.5;
      run(car, 1);
      expect(car.body.position.y).toBeWithin(0.3, 0.7);
    }
  });
});
