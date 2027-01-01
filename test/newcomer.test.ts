import { describe, expect, it, spyOn } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';

import type { CarInput, CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

/** What tripped up somebody who tried the package with nothing but its README. */
const sound = (car: CarSimulation): boolean =>
  [...car.body.position.toArray(), ...car.body.velocity.toArray(), ...car.body.quaternion.toArray()].every(
    Number.isFinite,
  );

describe('inputs that are not numbers', () => {
  for (const pedal of ['throttle', 'brake', 'steer', 'handbrake', 'clutch'] as const satisfies (keyof CarInput)[])
    it(`count as none: ${pedal}`, () => {
      const car = simulate({}, { speed: 10 }),
        same = simulate({}, { speed: 10 });
      for (const value of [NaN, undefined]) {
        car.input[pedal] = value as number;
        car.step(1 / 240);
        same.step(1 / 240);
      }
      expect(sound(car)).toBe(true);
      expect(car.body.position.toArray()).toEqual(same.body.position.toArray());
    });
});

it('comes back from anything with a reset', () => {
  for (const pose of [{}, { quaternion: new Quaternion() }, { position: { x: 1, y: 0, z: 2 } as Vector3 }]) {
    const car = simulate();
    car.body.position.set(NaN, NaN, NaN);
    car.body.velocity.set(NaN, NaN, NaN);
    car.body.quaternion.set(NaN, NaN, NaN, NaN);
    car.reset(pose);
    car.input.throttle = 1;
    run(car, 1);
    expect(sound(car)).toBe(true);
    expect(car.forwardSpeed).toBeGreaterThan(2);
  }
});

it('marks the first collision of each contact', () => {
  const ground = new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2)),
    wall = new Mesh(new BoxGeometry(20, 4, 2));
  wall.position.set(0, 2, 9);
  const car = simulate({}, { speed: 12 }, new MeshWorld(new Group().add(ground, wall)));
  let all = 0,
    first = 0;
  car.on('collision', (event) => {
    // The crumpled nose then touches the ground, which is a contact of its own.
    if (event.object !== wall) return;
    all++;
    if (event.first) first++;
  });
  car.input.throttle = 1;
  run(car, 1);
  expect(first).toBe(1);
  expect(all).toBeGreaterThan(5);
  car.reset({ position: new Vector3(), speed: 12 });
  run(car, 1);
  expect(first).toBe(2);
});

it('warns once about a world without ground', () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
  const level = new Group(),
    world = new MeshWorld(level);
  const car = simulate({}, {}, world);
  run(car, 0.1);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]?.[0]).toContain('rebuild()');
  level.add(new Mesh(new PlaneGeometry(50, 50).rotateX(-Math.PI / 2)));
  world.rebuild();
  car.reset({ position: new Vector3() });
  run(car, 1);
  expect(car.body.position.y).toBeGreaterThan(0);
  warn.mockRestore();
});
