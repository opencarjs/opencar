import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Vector3 } from 'three';

import type { CarConfigInput } from '../src/config/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import type { CarEventMap } from '../src/state/events.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

/** Flat ground with a pavement of some height on it, from `from` to `to` along x or z. */
const pavement = (axis: 'x' | 'z', height: number, from = 20, to = 50): MeshWorld => {
  const long = to - from,
    slab = new Mesh(new BoxGeometry(axis === 'x' ? long : 60, height, axis === 'z' ? long : 200));
  slab.position.set(axis === 'x' ? (from + to) / 2 : 0, height / 2, axis === 'z' ? (from + to) / 2 : 0);
  const world = new Group().add(new Mesh(new PlaneGeometry(600, 600).rotateX(-Math.PI / 2)), slab);
  world.updateMatrixWorld(true);
  return new MeshWorld(world);
};
const roofUp = (car: CarSimulation): number => new Vector3(0, 1, 0).applyQuaternion(car.body.quaternion).y;

describe('rolling onto a kerb', () => {
  const climb = (speed: number, height: number): { car: CarSimulation; load: number; hits: CarEventMap['kerb'][] } => {
    const car = simulate({}, { speed }, pavement('z', height)),
      hits: CarEventMap['kerb'][] = [];
    car.drivetrain.selectGear(0);
    car.on('kerb', (e) => hits.push(e));
    let load = 0;
    run(car, 60 / speed, () => {
      for (const w of car.wheels) load = Math.max(load, w.load);
      return car.body.position.z > 27;
    });
    return { car, load, hits };
  };

  it('is gentle when slow and hard when fast', () => {
    const [slow, medium, fast] = [climb(5, 0.1), climb(14, 0.1), climb(30, 0.1)] as const;
    expect(slow.load).toBeLessThan(15_000);
    expect(medium.load).toBeGreaterThan(slow.load * 1.5);
    expect(fast.load).toBeGreaterThan(medium.load * 1.2);
  });

  it('is harder for higher ones, and costs speed', () => {
    const low = climb(8, 0.05),
      high = climb(8, 0.12);
    expect(high.load).toBeGreaterThan(low.load * 1.2);
    expect(high.car.forwardSpeed).toBeLessThan(low.car.forwardSpeed - 0.3);
    expect(high.car.body.position.y).toBeCloseTo(0.46 + 0.12, 1);
  });

  it('scrapes over one a little higher than the floor, but not over a wall', () => {
    const scrape = climb(14, 0.16);
    expect(scrape.car.body.position.z).toBeGreaterThan(26);
    expect(scrape.car.forwardSpeed).toBeGreaterThan(9);
    expect(climb(14, 0.3).car.body.position.z).toBeLessThan(20);
  });

  it('is reported once for each wheel', () => {
    const { hits } = climb(14, 0.1);
    expect(hits.map((h) => h.wheel).sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    expect(hits.every((h) => h.from === 'front' && Math.abs(h.speed - 14) < 2)).toBe(true);
  });

  it('can be done from rest with enough gas', () => {
    const car = simulate({}, {}, pavement('z', 0.1));
    car.reset({ position: new Vector3(0, 0, 18.2) });
    car.input.throttle = 0.7;
    run(car, 5);
    expect(car.body.position.z).toBeGreaterThan(23);
  });

  it('does not mistake a ramp for one', () => {
    const ramp = new Mesh(new PlaneGeometry(60, 60).rotateX(-Math.PI / 2 - 0.15));
    ramp.position.set(0, 30 * Math.sin(0.15), 20 + 30 * Math.cos(0.15));
    const world = new Group().add(new Mesh(new PlaneGeometry(600, 600).rotateX(-Math.PI / 2)), ramp);
    world.updateMatrixWorld(true);
    const car = simulate({}, { speed: 15 }, new MeshWorld(world)),
      hits: unknown[] = [];
    car.on('kerb', (e) => hits.push(e));
    run(car, 2);
    expect(car.body.position.y).toBeGreaterThan(1);
    expect(hits).toEqual([]);
  });
});

describe('sliding sideways into a kerb', () => {
  const slide = (
    speed: number,
    height: number,
    config: CarConfigInput = {},
  ): { car: CarSimulation; lowest: number; seen: string[] } => {
    const car = simulate(config, {}, pavement('x', height, 4, 40)),
      seen: string[] = [];
    run(car, 0.3);
    car.onAny(({ name, event }) => {
      if (name === 'kerb') seen.push(event.from);
      if (name === 'rollover' || name === 'blowout') seen.push(name);
    });
    car.body.velocity.set(speed, 0, 0);
    let lowest = 1;
    run(car, 3, () => void (lowest = Math.min(lowest, roofUp(car))));
    return { car, lowest, seen };
  };

  it('stops a slow car at the kerb', () => {
    const { car, lowest, seen } = slide(9.5, 0.12);
    // Its tires stand 0.9 m out from the middle.
    expect(car.body.position.x).toBeLessThan(3.3);
    expect(lowest).toBeGreaterThan(0.95);
    expect(seen).toContain('side');
    expect(seen).not.toContain('rollover');
  });

  it('tips a faster one over', () => {
    expect(slide(19, 0.1).seen).toContain('rollover');
  });

  it('bursts tires only if they can burst', () => {
    expect(slide(17, 0.12, { tireDamage: { blowouts: true } }).seen).toContain('blowout');
    expect(slide(17, 0.12).seen).not.toContain('blowout');
  });

  it('does not happen on bumps too low to catch a tire', () => {
    const { car, seen } = slide(14, 0.02);
    expect(seen).toEqual([]);
    expect(car.body.position.x).toBeGreaterThan(4);
  });
});
