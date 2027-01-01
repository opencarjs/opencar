import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';

import { describeSound } from '../src/audio/CarAudio.js';
import type { CarConfigInput } from '../src/config/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

const USE: CarConfigInput = { fuel: { consumption: true } };
const stateOf = (car: CarSimulation) => car.state.getState();
/** Holds a speed for a while and returns what it took, in l/100 km. */
const cruise = (kmh: number): number => {
  const car = simulate(USE, { speed: kmh / 3.6 });
  const hold = (): void =>
    void (car.input.throttle = Math.min(1, Math.max(0, 0.1 + (kmh / 3.6 - car.forwardSpeed) / 2)));
  run(car, 25, hold);
  const { litres } = car.fuel,
    start = car.body.position.clone();
  run(car, 20, hold);
  return ((litres - car.fuel.litres) / car.body.position.distanceTo(start)) * 100_000;
};

describe('consumption', () => {
  it('is that of a real car', () => {
    expect(cruise(100)).toBeWithin(5, 11);
    expect(cruise(160)).toBeGreaterThan(cruise(100));
    const idle = simulate(USE);
    run(idle, 10);
    expect(idle.fuel.perHour).toBeWithin(0.3, 1.5);
    expect(idle.fuel.per100km).toBeNull();
    const flat = simulate(USE, { speed: 50 });
    flat.input.throttle = 1;
    run(flat, 10);
    expect(flat.fuel.perHour).toBeWithin(50, 110);
  });

  it('is known but takes nothing until it is turned on', () => {
    const car = simulate({}, { speed: 30 });
    car.input.throttle = 1;
    run(car, 10);
    expect(car.fuel.perHour).toBeGreaterThan(20);
    expect(car.fuel.litres).toBe(60);
  });

  it('is nothing while the engine brakes', () => {
    const car = simulate(USE, { speed: 40 });
    run(car, 3);
    expect(car.drivetrain.rpm).toBeGreaterThan(1500);
    expect(car.fuel.perHour).toBeLessThan(0.05);
  });

  it('follows `rate`', () => {
    const used = (rate: number): number => {
      const car = simulate({ fuel: { consumption: true, rate } }, { speed: 30 });
      car.input.throttle = 1;
      run(car, 5);
      return 60 - car.fuel.litres;
    };
    expect(used(4) / used(1)).toBeCloseTo(4, 1);
    expect(used(0)).toBe(0);
  });
});

describe('the tank', () => {
  it('makes the car lighter as it empties, and moves its balance forward', () => {
    const car = simulate(),
      full = car.body.mass;
    const front = (): number => {
      run(car, 2);
      const [a, b, c, d] = car.wheels.map((w) => w.load) as [number, number, number, number];
      return (a + b) / (a + b + c + d);
    };
    const before = front(),
      { y } = car.body.position;
    car.setFuel(0.1);
    run(car, 2);
    expect(full - car.body.mass).toBeCloseTo(59.9 * 0.745, 0);
    expect(front()).toBeGreaterThan(before + 0.005);
    expect(car.body.position.y).toBeCloseTo(y, 1);
  });

  it('runs low, then empty, and the engine starts again once it is filled', () => {
    const car = simulate({ fuel: { consumption: true, rate: 60 } }),
      seen: string[] = [];
    car.onAny(({ name, event }) => {
      if (name === 'fuelLevel') seen.push(event.to);
      if (name === 'stall' || name === 'start') seen.push(name);
    });
    car.input.throttle = 1;
    run(car, 90, () => car.fuel.litres === 0);
    run(car, 0.1);
    expect(seen).toEqual(['low', 'empty', 'stall']);
    expect(stateOf(car)).toMatchObject({ engine: 'stalled', fuelLevel: 'empty' });
    car.drivetrain.startEngine();
    expect(stateOf(car).engine).toBe('stalled');
    run(car, 40);
    car.refill('fuel');
    run(car, 1);
    expect(seen.slice(3).sort((a, b) => a.localeCompare(b))).toEqual(['ok', 'start']);
    const { forwardSpeed } = car;
    run(car, 4);
    expect(car.forwardSpeed).toBeGreaterThan(forwardSpeed + 5);
  });

  it('starves the engine in hard corners when low, but not on a straight', () => {
    const starved = (steer: number, litres: number): number => {
      const car = simulate({}, { speed: 25 });
      car.setFuel(litres);
      Object.assign(car.input, { throttle: 0.6, steer });
      let missed = 0,
        steps = 0;
      run(car, 8, () => {
        steps++;
        if (car.feeding) return;
        missed++;
        expect(describeSound(car, 1 / 60).cut).toBe(true);
      });
      return missed / steps;
    };
    expect(starved(0, 2)).toBe(0);
    expect(starved(0.5, 2)).toBeWithin(0.1, 0.7);
    expect(starved(0.5, 30)).toBe(0);
  });

  it('can leak after a hit at the back, and be sealed', () => {
    const level = new Group(),
      wall = new Mesh(new BoxGeometry(20, 4, 2));
    wall.position.set(0, 2, 9);
    level.add(new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2)), wall);
    const car = simulate({ mechanicalDamage: { leaks: true } }, {}, new MeshWorld(level));
    car.reset({ quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI) });
    car.body.velocity.set(0, 0, 20);
    run(car, 2);
    expect(stateOf(car).leaks.fuel).toBe(true);
    const { litres } = car.fuel;
    run(car, 2);
    expect(car.fuel.litres).toBeLessThan(litres - 1);
    car.refill('fuel');
    run(car, 2);
    expect(car.fuel.litres).toBe(60);
  });

  it('takes any amount up to full, and no nonsense', () => {
    const car = simulate();
    car.setFuel(12);
    expect(car.fuel.litres).toBeCloseTo(12, 9);
    car.setFuel(500);
    expect(car.fuel.litres).toBe(60);
    expect(() => car.setFuel(NaN)).toThrow('Litres');
  });
});
