import { describe, expect, it } from 'bun:test';

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';

import { Car } from '../src/Car.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

const scene = new Group();
scene.add(
  new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)),
  new Mesh(new BoxGeometry(20, 6, 2).translate(0, 3, 31)),
  new Mesh(new CylinderGeometry(0.28, 0.28, 4, 20).translate(40, 2, 30)),
);
const world = new MeshWorld(scene);
const crash = (speed: number, x = 0): { car: CarSimulation; hits: number; after: number } => {
  const car = simulate({}, { position: new Vector3(x, 0, 20), speed }, world);
  let hits = 0;
  car.on('collision', () => {
    hits++;
  });
  run(car, 2.5);
  return { car, hits, after: car.body.velocity.length() };
};

describe('crashes', () => {
  it('crumple more with speed, at the front only, and stop the car', () => {
    const slow = crash(8),
      fast = crash(25);
    expect(fast.hits).toBeGreaterThan(0);
    expect(fast.car.softBody!.maxDamage).toBeGreaterThan(slow.car.softBody!.maxDamage + 0.1);
    expect(fast.after).toBeLessThan(3);
    const soft = fast.car.softBody!,
      bent = (z: number): number => soft.displacementAt(new Vector3(0.3, 0.6, z), new Vector3()).length();
    expect(bent(2.1)).toBeGreaterThan(0.3);
    expect(bent(-2.1)).toBeLessThan(0.05);
  });

  it('never pass through a wall, even at 250 km/h', () => {
    const { car } = crash(70);
    expect(car.body.position.z).toBeLessThan(30);
    expect(car.softBody!.maxDamage).toBeLessThanOrEqual(car.config.softBody.maxDeformation + 1e-6);
  });

  it('wrap around a pole in the middle', () => {
    const { car } = crash(17, 40);
    const soft = car.softBody!,
      bent = (x: number): number => soft.displacementAt(new Vector3(x, 0.5, 2.15), new Vector3()).z;
    expect(bent(0)).toBeLessThan(bent(0.9) - 0.15);
  });

  it('report the momentum the wall took, including the hard stop', () => {
    const car = simulate({}, { position: new Vector3(0, 0, 20), speed: 50 }, world);
    const wall = scene.children[1];
    let momentum = 0,
      sideways = 0,
      deepest = 0;
    car.on('collision', ({ object, normal, point, impulse }) => {
      // The nose also scrapes the ground as it dives. That is a separate object.
      if (object !== wall) return;
      momentum += impulse * -normal.z;
      sideways += impulse * point.x;
    });
    const before = car.body.velocity.z;
    run(car, 0.4, () => {
      deepest = Math.max(deepest, car.softBody!.maxDamage);
    });
    expect(deepest).toBeCloseTo(car.config.softBody.maxDeformation, 2);
    const lost = (before - car.body.velocity.z) * car.body.wholeMass;
    expect(Math.abs(momentum / lost - 1)).toBeLessThan(0.05);
    // A head-on crash pushes at the middle of the car, not at whichever node was hit hardest.
    expect(Math.abs(sideways / momentum)).toBeLessThan(0.1);
  });

  it('name the object that took the most, not the one behind the hardest single hit', () => {
    // A wide wall, and a narrow post standing proud of it by a little.
    const level = new Group(),
      wall = new Mesh(new BoxGeometry(20, 6, 2).translate(0, 3, 31)),
      post = new Mesh(new BoxGeometry(0.3, 6, 0.1).translate(0.18, 3, 29.97));
    level.add(new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)), wall, post);
    const car = simulate({}, { position: new Vector3(0, 0, 20), speed: 20 }, new MeshWorld(level));
    const taken = new Map<unknown, number>();
    car.on('collision', ({ object, impulse }) => void taken.set(object, (taken.get(object) ?? 0) + impulse));
    const before = car.body.velocity.z;
    run(car, 0.6);
    const lost = (before - car.body.velocity.z) * car.body.wholeMass;
    expect(taken.get(wall)! / lost).toBeGreaterThan(0.6);
  });

  it('bring the car to rest on its roof', () => {
    const car = simulate(
      {},
      { position: new Vector3(0, 1.6, -40), quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 2.8) },
      world,
    );
    run(car, 8);
    expect(car.body.velocity.length()).toBeLessThan(0.05);
    expect(car.body.position.y).toBeGreaterThan(0.5);
  });

  it('repair completely', () => {
    const { car } = crash(20);
    car.repair();
    expect(car.softBody!.maxDamage).toBe(0);
    expect([...car.softBody!.nodes]).toEqual([...car.softBody!.rest]);
    expect(car.wheels[0].damage.length()).toBe(0);
  });

  it('bend the visible mesh, and a custom model too', () => {
    const geometry = new BoxGeometry(1.8, 1, 4.3, 6, 3, 14).translate(0, 0.7, 0),
      before = geometry.getAttribute('position').array.slice();
    const mesh = new Mesh(geometry, new MeshStandardMaterial()),
      parent = new Group();
    // A scaled, offset parent, as exported models often have.
    parent.scale.setScalar(0.01);
    mesh.scale.setScalar(100);
    parent.add(mesh);
    const car = new Car({}, { world, model: { body: parent }, position: new Vector3(0, 0, 22) });
    car.reset({ position: new Vector3(0, 0, 22), speed: 20 });
    for (let i = 0; i < 90; i++) car.update(1 / 60);
    const p = mesh.geometry.getAttribute('position');
    let front = 0,
      rear = 0;
    for (let i = 0; i < p.count; i++) {
      const moved = Math.hypot(
        p.getX(i) - before[i * 3]!,
        p.getY(i) - before[i * 3 + 1]!,
        p.getZ(i) - before[i * 3 + 2]!,
      );
      if (before[i * 3 + 2]! > 2) front = Math.max(front, moved);
      if (before[i * 3 + 2]! < -2) rear = Math.max(rear, moved);
    }
    expect(front).toBeGreaterThan(0.2);
    expect(rear).toBeLessThan(0.06);
    expect([...geometry.getAttribute('position').array]).toEqual([...before]);
    car.dispose();
  });
});
