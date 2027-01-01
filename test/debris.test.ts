import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, type Object3D, PlaneGeometry, Vector3 } from 'three';

import { Car } from '../src/Car.js';
import type { BodyPart } from '../src/state/carState.js';
import { LooseParts } from '../src/view/LooseParts.js';
import { MeshWorld } from '../src/world/MeshWorld.js';

/** Flat ground with boxes on it: middle x and z, then width, height and length. */
const place = (...boxes: readonly (readonly [x: number, z: number, w: number, h: number, l: number])[]): MeshWorld => {
  const level = new Group().add(new Mesh(new PlaneGeometry(600, 600).rotateX(-Math.PI / 2)));
  for (const [x, z, w, h, l] of boxes) {
    const box = new Mesh(new BoxGeometry(w, h, l));
    box.position.set(x, h / 2, z);
    level.add(box);
  }
  return new MeshWorld(level);
};
/** A piece that came off a car, which then left. */
const lose = (
  world: MeshWorld,
  part: BodyPart,
  speed = 0,
): { loose: LooseParts; piece: Object3D; wait: (seconds: number, also?: Car) => void; end: () => void } => {
  const car = new Car({}, { world }),
    loose = new LooseParts(world);
  loose.watch(car);
  car.reset({ speed });
  car.update(1 / 60);
  car.breakBodyPart(part);
  car.simulation.body.position.x += 200;
  return {
    loose,
    piece: loose.children[1]!,
    wait(seconds, also) {
      for (let t = 0; t < seconds; t += 1 / 60) {
        also?.update(1 / 60);
        loose.update(1 / 60);
      }
    },
    end: () => {
      loose.dispose();
      car.dispose();
    },
  };
};

describe('pieces that came off', () => {
  it('bounce off walls, however fast they are', () => {
    for (const part of ['rearBumper', 'leftMirror'] as const)
      for (const speed of [12, 35, 80]) {
        const { piece, wait, end } = lose(place([0, 12.2, 200, 20, 0.4]), part, speed);
        let furthest = 0;
        for (let i = 0; i < 240; i++) {
          wait(1 / 120);
          furthest = Math.max(furthest, piece.position.z);
        }
        expect(furthest).toBeGreaterThan(3);
        expect(furthest).toBeLessThan(12.1);
        end();
      }
  });

  it('never miss a post between their ends', () => {
    for (const aside of [0.15, 0.45])
      for (const speed of [12, 25, 50])
        for (let i = 0; i < 5; i++) {
          const { piece, wait, end } = lose(place([aside, 4, 0.2, 6, 0.2]), 'frontBumper', speed);
          // Close enough that they still fly crosswise. They may swing around it afterwards, but it costs them speed.
          const before = piece.position.z;
          wait(0.9);
          expect(piece.position.z - before).toBeLessThan(speed * 0.9 * 0.85);
          end();
        }
  });

  it('are knocked away by a car', () => {
    const world = place(),
      { loose, piece, wait, end } = lose(world, 'rearBumper');
    wait(4);
    const from = piece.position.clone(),
      car = new Car({}, { world });
    loose.watch(car);
    car.reset({ position: new Vector3(from.x + 0.2, 0, from.z - 10), speed: 15 });
    wait(3, car);
    expect(piece.position.distanceTo(from)).toBeGreaterThan(8);
    expect(piece.position.y).toBeWithin(0, 2);
    car.dispose();
    end();
  });

  it('are spat out by a wheel if they fit under the car', () => {
    const world = place(),
      { loose, piece, wait, end } = lose(world, 'leftMirror');
    wait(4);
    const from = piece.position.clone(),
      car = new Car({}, { world });
    loose.watch(car);
    car.reset({ position: new Vector3(from.x + 0.78, 0, from.z - 8), speed: 12 });
    wait(2, car);
    expect(piece.position.distanceTo(from)).toBeGreaterThan(0.5);
    expect(piece.position.y).toBeWithin(0, 1.5);
    car.dispose();
    end();
  });

  it('come to rest and then cost nothing until somebody comes', () => {
    const { piece, wait, end } = lose(place([0, 30, 60, 0.12, 40]), 'frontBumper', 24);
    wait(8);
    const at = piece.position.toArray();
    wait(2);
    expect(piece.position.toArray()).toEqual(at);
    expect(piece.position.y).toBeWithin(0.02, 0.5);
    end();
  });
});
