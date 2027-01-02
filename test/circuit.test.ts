import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { ACCESS, Circuit, INFIELD, ROAD, SHOULDER } from '../examples/playground/circuit.js';
import { Rivals } from '../examples/playground/Rivals.js';
import { START } from '../examples/playground/scenery.js';
import { Car } from '../src/Car.js';
import type { RayHit, VehicleWorld } from '../src/world/VehicleWorld.js';

const circuit = new Circuit();
/** The road as the formula has it, without any meshes. */
const world: VehicleWorld = {
  raycast(origin: Vector3, direction: Vector3, max: number, hit: RayHit) {
    if (direction.y > -0.5) return false;
    const near = circuit.nearest(origin.x, origin.z),
      point = near && circuit.points[near.index]!;
    const along = point
      ? (origin.x - point.position.x) * point.forward.x + (origin.z - point.position.z) * point.forward.z
      : 0;
    const across = point
      ? (origin.x - point.position.x) * point.left.x + (origin.z - point.position.z) * point.left.z
      : 0;
    const slope = near ? (circuit.point(near.index + 1).position.y - point!.position.y) / circuit.spacing : 0;
    // A slanted ray meets ground that rises towards it sooner.
    const towards = point ? slope * direction.dot(point.forward) + point.bank * direction.dot(point.left) : 0;
    const distance =
      (origin.y - (point ? point.position.y + slope * along + point.bank * across : 0)) / (towards - direction.y);
    if (distance < 0 || distance > max) return false;
    hit.distance = distance;
    if (point)
      hit.normal
        .set(0, 1, 0)
        .addScaledVector(point.forward, -slope)
        .addScaledVector(point.left, -point.bank)
        .normalize();
    hit.surface = near && near.distance < ROAD + 1.5 ? 'asphalt' : 'grass';
    return true;
  },
};

describe('the circuit', () => {
  it('is a loop of even steps that never comes too close to itself', () => {
    const { points, spacing } = circuit;
    let uneven = 0,
      tightest = 0,
      closest = Infinity;
    points.forEach(({ position, curvature }, i) => {
      uneven = Math.max(uneven, Math.abs(position.distanceTo(circuit.point(i + 1).position) - spacing));
      tightest = Math.max(tightest, Math.abs(curvature));
      for (let j = i + 40; j < Math.min(points.length, i + points.length - 40); j++)
        closest = Math.min(closest, position.distanceTo(points[j]!.position));
    });
    expect(uneven).toBeLessThan(0.2);
    expect(tightest).toBeLessThan(1 / 14);
    expect(closest).toBeGreaterThan(2 * SHOULDER);
  });

  it('lies on its land, and the infield can be reached', () => {
    for (let i = 0; i < circuit.points.length; i += 7)
      for (const across of [0, ROAD, SHOULDER - 4, -ROAD, 4 - SHOULDER]) {
        // Past the centre of a tight bend, another part of the road is nearer.
        if (circuit.points[i]!.curvature * across > 0.7) continue;
        const p = circuit.place(i, across);
        // Under a banked road, it lies deeper.
        expect(circuit.ground(p.x, p.z)).toBeWithin(p.y - 0.2 - 2 * Math.abs(circuit.points[i]!.bank), p.y - 0.02);
      }
    expect(circuit.ground(0, 30)).toBeCloseTo(-0.1, 6);
    for (let x = ACCESS.from + 2; x < INFIELD.x0; x += 4) expect(circuit.ground(x, ACCESS.z)).toBeWithin(-0.2, 0.01);
  });
});

it('lets the rivals race a lap without leaving the road or hitting each other', () => {
  const player = new Car({}, { world });
  player.reset({ position: new Vector3(0, 0, 0) });
  const rivals = new Rivals(player, world, circuit);
  rivals.amount = 3;
  rivals.mode = 'race';
  const done = [0, 0, 0],
    last = rivals.cars.map((car) => circuit.nearest(car.position.x, car.position.z)!.index);
  let widest = 0;
  for (let t = 0; t < 100 && done.some((d) => d < circuit.points.length); t += 1 / 60) {
    rivals.update(1 / 60);
    rivals.cars.forEach((car, i) => {
      const { index, distance } = circuit.nearest(car.position.x, car.position.z)!,
        n = circuit.points.length;
      const step = ((index - last[i]! + n + n / 2) % n) - n / 2;
      done[i]! += step;
      last[i] = index;
      widest = Math.max(widest, distance);
    });
  }
  expect(Math.min(...done)).toBeGreaterThanOrEqual(circuit.points.length);
  expect(widest).toBeLessThan(ROAD + 1.5);
  for (const car of rivals.cars) {
    expect(car.simulation.softBody!.maxDamage).toBeLessThan(0.05);
    expect(car.state.getState().attitude).toBe('upright');
  }
  expect(START).toBeGreaterThan(0);
  rivals.amount = 0;
  player.dispose();
}, 60_000);

it('lets the rivals race from the start, around a player who still waits at the line', () => {
  const player = new Car({}, { world });
  player.reset({ position: circuit.place(START - 2, 0), quaternion: circuit.facing(START - 2) });
  player.input.handbrake = 1;
  const rivals = new Rivals(player, world, circuit),
    before = player.position.clone(),
    passes = [0, 0, 0];
  rivals.amount = 3;
  const near = rivals.cars.map(() => false);
  const waiting = (): boolean => near.includes(true) || Math.min(...passes) === 0;
  for (let t = 0; t < 150 && waiting(); t += 1 / 60) {
    rivals.update(1 / 60);
    rivals.cars.forEach((car, i) => {
      const close = car.position.distanceTo(player.position) < 9;
      if (close && !near[i]) passes[i]! += 1;
      near[i] = close;
    });
  }
  expect(Math.min(...passes)).toBeGreaterThanOrEqual(1);
  expect(player.position.distanceTo(before)).toBeLessThan(0.3);
  for (const car of [player, ...rivals.cars]) expect(car.simulation.softBody!.maxDamage).toBeLessThan(0.05);
  rivals.amount = 0;
  player.dispose();
}, 60_000);

it('lets a car that was staged for a crash roll into the player, also while the others race', () => {
  const player = new Car({}, { world });
  player.reset({ position: new Vector3(0, 0, -30), quaternion: new Quaternion() });
  const rivals = new Rivals(player, world, circuit);
  rivals.stage(0.5, 0, Math.PI, 16);
  player.simulation.body.velocity.set(0, 0, 16);
  for (let t = 0; t < 3; t += 1 / 60) rivals.update(1 / 60);
  expect(player.simulation.softBody!.maxDamage).toBeGreaterThan(0.1);
  rivals.amount = 0;
  player.dispose();
});
