import { describe, expect, it } from 'bun:test';

import {
  BoxGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  SphereGeometry,
  TorusKnotGeometry,
  Vector3,
} from 'three';

import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, RayHit } from '../src/world/VehicleWorld.js';

describe('MeshWorld', () => {
  it('agrees with three.js raycasting', () => {
    const root = new Group(),
      material = new MeshBasicMaterial({ side: DoubleSide });
    const knot = new Mesh(new TorusKnotGeometry(2, 0.6, 90, 14), material);
    knot.position.set(1, 2, 3);
    knot.rotation.set(0.4, 1, 0.2);
    knot.scale.set(1, 1.5, 0.8);
    root.add(knot, new Mesh(new SphereGeometry(1, 20, 12), material));
    const world = new MeshWorld(root),
      caster = new Raycaster(),
      hit = new RayHit();
    let seed = 7,
      hits = 0;
    const random = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 400; i++) {
      const origin = new Vector3(random() * 8, random() * 8, random() * 8),
        direction = new Vector3(random() * 3, random() * 3, random() * 3).sub(origin).normalize();
      caster.set(origin, direction);
      const expected = caster.intersectObject(root)[0],
        found = world.raycast(origin, direction, 100, hit.reset());
      expect(found).toBe(expected !== undefined);
      if (!expected) continue;
      hits++;
      expect(hit.distance).toBeCloseTo(expected.distance, 3);
      expect(hit.object).toBe(expected.object);
    }
    expect(hits).toBeGreaterThan(100);
  });

  it('finds the ground from everywhere with a ray of an exactly level car, whose direction has -0 in it', () => {
    const world = new MeshWorld(new Mesh(new PlaneGeometry(64, 64, 32, 32).rotateX(-Math.PI / 2))),
      hit = new RayHit();
    for (const zero of [0, -0])
      for (let x = -31; x < 32; x++)
        for (let z = -31; z < 32; z++)
          expect(
            world.raycast(new Vector3(x, 1, z), new Vector3(zero, -1, zero), 2, hit.reset()),
            `${x} ${z} ${Object.is(zero, -0) ? '-0' : '0'}`,
          ).toBe(true);
  });

  it('reads meshes made by another copy of three', () => {
    // Same data and markers, different classes.
    const foreign = <T extends Mesh>(mesh: T): T => {
      const marker = mesh instanceof InstancedMesh ? { isInstancedMesh: true } : {};
      const twin = Object.assign(new Group(), { isMesh: true, ...marker, geometry: mesh.geometry });
      return Object.assign(
        twin,
        mesh instanceof InstancedMesh && { count: mesh.count, getMatrixAt: mesh.getMatrixAt.bind(mesh) },
      ) as unknown as T;
    };
    const copies = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 1);
    copies.setMatrixAt(0, new Matrix4().makeTranslation(10, 0, 0));
    const world = new MeshWorld(new Group().add(foreign(new Mesh(new BoxGeometry(1, 1, 1))), foreign(copies)));
    const down = new Vector3(0, -1, 0);
    expect(world.raycast(new Vector3(0.1, 5, 0.2), down, 10, new RayHit())).toBe(true);
    expect(world.raycast(new Vector3(10.1, 5, 0.2), down, 10, new RayHit())).toBe(true);
  });

  it('only collides with the part of a geometry that is drawn', () => {
    const hit = new RayHit(),
      down = new Vector3(0, -1, 0);
    const indexed = new BoxGeometry(1, 1, 1),
      plain = indexed.toNonIndexed();
    for (const geometry of [indexed, plain]) {
      const reaches = (): boolean =>
        new MeshWorld(new Mesh(geometry)).raycast(new Vector3(0.1, 5, 0.2), down, 10, hit.reset()) &&
        hit.distance === 4.5;
      expect(reaches()).toBe(true);
      // Box faces come in the order +x, -x, +y, -y, +z, -z, six corners each.
      geometry.setDrawRange(0, 12);
      expect(reaches()).toBe(false);
      geometry.setDrawRange(12, 6);
      expect(reaches()).toBe(true);
    }
  });

  it('reads surfaces, instances and empty scenes', () => {
    const root = new Group(),
      ice = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 2),
      hit = new RayHit(),
      down = new Vector3(0, -1, 0);
    ice.userData['surface'] = 'ice';
    ice.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 0));
    ice.setMatrixAt(1, new Matrix4().makeTranslation(10, 0, 0));
    root.add(ice);
    const world = new MeshWorld(root);
    expect(world.raycast(new Vector3(10.2, 5, 0.1), down, 10, hit)).toBe(true);
    expect([hit.surface, hit.distance]).toEqual(['ice', 4.5]);
    expect(world.raycast(new Vector3(5, 5, 0), down, 10, hit)).toBe(false);
    expect(world.mayOverlap(new Vector3(10, 1, 0), new Vector3(1, 1, 1), new Quaternion())).toBe(true);
    expect(world.mayOverlap(new Vector3(5, 1, 0), new Vector3(1, 1, 1), new Quaternion())).toBe(false);
    expect(new MeshWorld(new Group()).raycast(new Vector3(), down, 10, hit)).toBe(false);
  });
});

describe('FlatWorld', () => {
  it('leaves bodywork alone that is clear of the ground, however long the car is', () => {
    const world = new FlatWorld(),
      half = new Vector3(0.9, 0.6, 2.2),
      turned = (angle: number): Quaternion => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle);
    expect(world.mayOverlap(new Vector3(0, 0.75, 0), half, turned(0))).toBe(false);
    expect(world.mayOverlap(new Vector3(0, 0.55, 0), half, turned(0))).toBe(true);
    // Nose down.
    expect(world.mayOverlap(new Vector3(0, 0.75, 0), half, turned(0.2))).toBe(true);
  });
});
