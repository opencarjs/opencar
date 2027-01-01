import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { Car } from '../src/Car.js';
import { CarGroup, type CarGroupOptions, SimulationGroup } from '../src/CarGroup.js';
import type { CarConfigInput } from '../src/config/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import type { CollisionEvent } from '../src/state/events.js';
import { type PushableBody, type RayHit, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { simulate } from './helpers.js';

const DT = 1 / 240;
const place = (x: number, z: number, yaw = 0, speed = 0, config: CarConfigInput = {}): CarSimulation => {
  const car = simulate(config);
  car.reset({
    position: new Vector3(x, 0, z),
    quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw),
    speed,
  });
  car.drivetrain.selectGear(0);
  return car;
};
const steps = (group: SimulationGroup, seconds: number): void => {
  for (let t = 0; t < seconds; t += DT) group.step(DT);
};
const dent = (car: CarSimulation): number => car.softBody!.maxDamage;

describe('cars hitting each other', () => {
  it('crumple alike in a head-on crash, whichever comes first', () => {
    for (const swap of [false, true]) {
      const a = place(0, 0, 0, 14),
        b = place(0, 9, Math.PI, 14);
      steps(new SimulationGroup(swap ? [b, a] : [a, b]), 1);
      expect(dent(a)).toBeGreaterThan(0.1);
      expect(dent(a) / dent(b)).toBeWithin(0.7, 1.4);
      expect(a.body.velocity.length()).toBeLessThan(3);
      expect(b.body.velocity.length()).toBeLessThan(3);
      expect(a.body.position.distanceTo(b.body.position)).toBeGreaterThan(3);
    }
  });

  it('pass on momentum, not more and not less', () => {
    const a = place(0, 0, 0, 14),
      b = place(0, 6);
    const group = new SimulationGroup([a, b]);
    const hits: CollisionEvent[] = [];
    a.on('collision', (e) => hits.push(e));
    let before = 0;
    while (hits.length === 0) {
      before = a.body.velocity.z * a.body.mass;
      group.step(DT);
    }
    steps(group, 0.1);
    const after = a.body.velocity.z * a.body.mass + b.body.velocity.z * b.body.mass;
    // The tires take a little of it while they slide.
    expect(after / before).toBeWithin(0.95, 1.001);
    expect(b.forwardSpeed).toBeGreaterThan(a.forwardSpeed);
  });

  it('move a light car more than a heavy one', () => {
    const heavy = place(0, 0, 0, 12, { chassis: { mass: 2400 } }),
      light = place(0, 6, 0, 0, { chassis: { mass: 1000 } });
    steps(new SimulationGroup([heavy, light]), 0.8);
    expect(heavy.forwardSpeed).toBeGreaterThan(6);
    expect(light.forwardSpeed).toBeGreaterThan(heavy.forwardSpeed);
  });

  it('both hear about it, with each other named', () => {
    const a = place(0, 0, 0, 14),
      b = place(0, 7, Math.PI / 2);
    const heard: [CarSimulation, CollisionEvent][] = [];
    for (const car of [a, b]) car.on('collision', (e) => heard.push([car, { ...e, normal: e.normal.clone() }]));
    steps(new SimulationGroup([a, b]), 0.5);
    const first = (car: CarSimulation): CollisionEvent => heard.find(([c]) => c === car)![1];
    expect(first(a).object).toBe(b);
    expect(first(b).object).toBe(a);
    expect(first(a).surface).toBe('car');
    // Normals point towards whoever hears about it.
    expect(first(a).normal.z).toBeLessThan(-0.9);
    expect(first(b).normal.z).toBeGreaterThan(0.9);
  });

  it('do not touch when close, however fast', () => {
    const a = place(0, 0, 0, 45),
      b = place(0, 4.68, 0, 45),
      c = place(2.05, 0, 0, 45);
    let hits = 0;
    for (const car of [a, b, c]) car.on('collision', () => hits++);
    steps(new SimulationGroup([a, b, c]), 1);
    expect(hits).toBe(0);
  });

  it('can stand on each other', () => {
    const below = place(0, 0),
      above = place(0, 0.3, 0.3);
    above.body.position.y += 1.7;
    steps(new SimulationGroup([below, above]), 2);
    expect(above.body.position.y).toBeGreaterThan(below.body.position.y + 0.7);
  });

  it('drive exactly as before while they are alone', () => {
    const alone = place(0, 0, 0, 20),
      grouped = place(0, 0, 0, 20);
    for (const car of [alone, grouped]) Object.assign(car.input, { throttle: 0.8, steer: 0.3 });
    steps(new SimulationGroup([grouped, place(500, 0)]), 2);
    for (let t = 0; t < 2; t += DT) alone.step(DT);
    expect(grouped.body.position.toArray()).toEqual(alone.body.position.toArray());
  });

  it('pass through each other again once taken out', () => {
    const a = place(0, 0, 0, 14),
      b = place(0, 7);
    const group = new SimulationGroup([a, b]);
    group.step(DT);
    group.remove(b);
    steps(group, 0.7);
    expect(dent(a)).toBe(0);
    expect(a.body.position.z).toBeGreaterThan(6);
  });

  it('work without soft bodies', () => {
    const a = place(0, 0, 0, 14),
      b = place(0, 6, 0, 0, { softBody: { enabled: false } });
    steps(new SimulationGroup([a, b]), 0.6);
    expect(b.forwardSpeed).toBeGreaterThan(2);
  });
});

describe('draft in a group', () => {
  const draft = (x: number, gap: number, options: CarGroupOptions = { draft: true }): number => {
    const ahead = place(0, 20, 0, 40),
      behind = place(x, 20 - 4.4 - gap, 0, 40);
    new SimulationGroup([ahead, behind], options).advance(DT * 2);
    expect(ahead.state.getState().draft).toBe(0);
    return behind.state.getState().draft;
  };

  it('is stronger the closer one follows, and only right behind', () => {
    expect(draft(0, 2)).toBeGreaterThan(0.85);
    expect(draft(0, 15)).toBeWithin(0.3, 0.8);
    expect(draft(0, 60)).toBe(0);
    expect(draft(6, 2)).toBe(0);
  });

  it('is left to the game unless asked for', () => {
    expect(draft(0, 2, {})).toBe(0);
  });
});

describe('things that give way', () => {
  it('are pushed as hard as they push back', () => {
    const impulse = new Vector3();
    /** A wall on ice, 500 kg. */
    const wall = { z: 5, speed: 0 };
    const body: PushableBody = {
      velocityAt: (_point, out) => out.set(0, 0, wall.speed),
      effectiveMass: () => 500,
      applyImpulseAt: (push) => {
        impulse.add(push);
        wall.speed += push.z / 500;
      },
    };
    const world: VehicleWorld = {
      raycast(origin: Vector3, direction: Vector3, max: number, hit: RayHit) {
        if (direction.z <= 0) return false;
        const distance = (wall.z - origin.z) / direction.z;
        if (distance < 0 || distance > max) return false;
        hit.distance = distance;
        hit.normal.set(0, 0, -1);
        hit.velocity.set(0, 0, wall.speed);
        hit.body = body;
        return true;
      },
    };
    const car = simulate({}, { speed: 10 }, world);
    for (let t = 0; t < 1; t += DT) {
      car.step(DT);
      wall.z += wall.speed * DT;
    }
    expect(wall.speed).toBeGreaterThan(5);
    expect(car.body.velocity.z * car.body.mass + impulse.z).toBeCloseTo(10 * car.body.mass, -3);
  });
});

it('updates every car of a CarGroup, and names cars in events', () => {
  const a = new Car(),
    b = new Car();
  a.reset({ speed: 14 });
  b.reset({ position: new Vector3(0, 0, 7) });
  const group = new CarGroup([a, b]);
  let object: unknown = null;
  a.on('collision', (e) => (object ??= e.object));
  for (let i = 0; i < 40; i++) group.update(1 / 60);
  expect(object).toBe(b);
  expect(b.position.z).toBeGreaterThan(7.2);
  group.remove(b);
  expect(group.cars).toEqual([a]);
  for (const car of [a, b]) car.dispose();
});
