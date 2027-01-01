import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, Quaternion, Scene, Vector3 } from 'three';

import { Car } from '../src/Car.js';
import { CarGroup } from '../src/CarGroup.js';
import type { CarConfigInput } from '../src/config/index.js';
import { LooseParts } from '../src/view/LooseParts.js';
import { FlatWorld, type RayHit } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

/** What a third review found, after 0.2.0. */
describe('a model of your own', () => {
  const build = (
    scale: number,
  ): { root: Group; wheels: [Group, Group, Group, Group]; calipers: [Mesh, Mesh, Mesh, Mesh] } => {
    const root = new Group();
    root.scale.setScalar(scale);
    const wheels = [0, 1, 2, 3].map((i) => {
      const wheel = new Group();
      wheel.position.set((i % 2 ? -0.8 : 0.8) / scale, 0.33 / scale, (i < 2 ? 1.3 : -1.3) / scale);
      root.add(wheel);
      return wheel;
    }) as [Group, Group, Group, Group];
    const calipers = wheels.map((wheel) => {
      const caliper = new Mesh(new BoxGeometry(0.1 / scale, 0.1 / scale, 0.1 / scale));
      caliper.position.y = 0.2 / scale;
      wheel.add(caliper);
      return caliper;
    }) as Mesh[] as [Mesh, Mesh, Mesh, Mesh];
    return { root, wheels, calipers };
  };

  it('keeps its calipers in place at any scale', () => {
    for (const scale of [1, 0.01, 30]) {
      const { root, wheels, calipers } = build(scale),
        car = new Car({}, { model: { body: root, wheels, calipers } });
      car.update(1 / 60);
      car.updateMatrixWorld(true);
      const apart = calipers[0].getWorldPosition(new Vector3()).distanceTo(wheels[0].getWorldPosition(new Vector3()));
      expect(apart).toBeCloseTo(0.2, 3);
      expect(calipers[0].getWorldScale(new Vector3()).x).toBeCloseTo(scale, 5);
      car.dispose();
    }
  });

  it('goes back under its parent', () => {
    const scene = new Scene(),
      body = new Group().add(new Mesh(new BoxGeometry(1.8, 1, 4)));
    scene.add(body);
    new Car({}, { model: { body } }).dispose();
    expect(body.parent).toBe(scene);
    const loose = new Group();
    new Car({}, { model: { body: loose } }).dispose();
    expect(loose.parent).toBeNull();
  });
});

it('brakes as well backwards as it does without ABS', () => {
  const stop = (config: CarConfigInput, surface = 'asphalt'): number => {
    const car = simulate(config, {}, new FlatWorld(0, surface));
    car.input.brake = 1;
    run(car, 2);
    expect(car.forwardSpeed).toBeLessThan(-2);
    const from = car.body.position.z;
    // In reverse, the gas pedal brakes.
    Object.assign(car.input, { brake: 0, throttle: 1 });
    run(car, 5, () => car.forwardSpeed > -0.3);
    return from - car.body.position.z;
  };
  for (const layout of ['rwd', 'fwd'] as const) {
    const config = { drivetrain: { layout }, assists: { tractionControl: false } } as const;
    expect(stop(config)).toBeLessThan(stop({ ...config, assists: { ...config.assists, abs: false } }) * 1.25);
  }
});

it('takes the draft away from a car that leaves in the middle of a step', () => {
  const world = new FlatWorld(),
    ahead = new Car({}, { world, position: new Vector3(0, 0, 10) }),
    behind = new Car({}, { world }),
    group = new CarGroup([ahead, behind], { draft: true });
  ahead.reset({ position: new Vector3(0, 0, 8), speed: 30 });
  behind.reset({ position: new Vector3(), speed: 36 });
  behind.on('collision', () => group.remove(behind));
  for (let i = 0; i < 120; i++) group.update(1 / 60);
  expect(group.cars).not.toContain(behind);
  expect(behind.state.getState().draft).toBe(0);
  for (const car of [ahead, behind]) car.dispose();
});

it('resets with a direction that is not one', () => {
  const car = simulate();
  car.reset({ quaternion: new Quaternion(NaN, 0, 0, 1) });
  run(car, 0.5);
  expect(car.body.position.toArray().every(Number.isFinite)).toBe(true);
});

it('closes the clutch of an engine that never reaches the launch revs', () => {
  const truck = simulate({
    chassis: { mass: 3500 },
    engine: {
      limiterRpm: 2900,
      idleRpm: 650,
      turbo: { enabled: false },
      torqueCurve: [
        [0, 400],
        [1200, 900],
        [2900, 700],
      ],
    },
    transmission: { clutchTorque: 2000, upshiftRpmFull: 2600, upshiftRpmLight: 1800, downshiftRpmFull: 1400 },
  });
  truck.input.throttle = 1;
  run(truck, 2);
  expect(truck.drivetrain.clutchEngagement).toBeGreaterThan(0.95);
});

describe('loose parts', () => {
  const lose = (
    world: FlatWorld,
    config: CarConfigInput = {},
    up = 0,
  ): { car: Car; loose: LooseParts; height: () => number } => {
    const car = new Car(config, { world, position: new Vector3(0, world.height + up, 0) }),
      loose = new LooseParts(world);
    loose.watch(car);
    car.update(1 / 60);
    car.breakBodyPart('rearBumper');
    return { car, loose, height: () => loose.children[1]!.position.y };
  };
  const wait = (loose: LooseParts, seconds: number, each: (dt: number) => void = () => undefined): void => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      each(1 / 60);
      loose.update(1 / 60);
    }
  };

  it('land far below zero', () => {
    const { car, loose, height } = lose(new FlatWorld(-300));
    wait(loose, 5);
    expect(height()).toBeWithin(-300, -299.5);
    car.dispose();
  });

  it('ride on a lift, also after coming to rest', () => {
    class Lift extends FlatWorld {
      level = 0;
      speed = 0;
      override raycast(origin: Vector3, direction: Vector3, far: number, hit: RayHit): boolean {
        if (direction.y === 0) return false;
        const distance = (this.level - origin.y) / direction.y;
        if (distance < 0 || distance > far) return false;
        hit.distance = distance;
        hit.normal.set(0, 1, 0);
        hit.velocity.set(0, this.speed, 0);
        return true;
      }
    }
    const lift = new Lift(),
      { car, loose, height } = lose(lift);
    car.simulation.body.position.x += 100;
    wait(loose, 6);
    for (const speed of [0.5, -0.5]) {
      lift.speed = speed;
      wait(loose, 3, (dt) => (lift.level += speed * dt));
      expect(height() - lift.level).toBeWithin(0, 0.6);
    }
    car.dispose();
  });

  it('fall as slowly as the car on the moon', () => {
    const fall = (gravity: number): number => {
      const { car, loose, height } = lose(new FlatWorld(-1000), { simulation: { gravity } }, 500);
      car.simulation.body.position.x += 100;
      const from = height();
      wait(loose, 1);
      car.dispose();
      return from - height();
    };
    // Both start with the same push upwards of a few metres per second.
    expect(fall(9.81) - fall(1.62)).toBeWithin(2.5, 5.7);
  });

  it('survive a nonsense frame time, and leave the scene when disposed', () => {
    const scene = new Scene(),
      { car, loose, height } = lose(new FlatWorld());
    scene.add(loose);
    car.breakBodyPart('rearWindow');
    loose.update(NaN);
    wait(loose, 3);
    expect(height()).toBeWithin(0, 0.6);
    const shards = loose.children[0] as unknown as { instanceMatrix: { array: Float32Array } };
    expect(shards.instanceMatrix.array.every(Number.isFinite)).toBe(true);
    loose.dispose();
    expect(loose.parent).toBeNull();
    car.dispose();
  });
});
