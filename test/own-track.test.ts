import { expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Vector3 } from 'three';

import { findStart } from '../examples/playground/ownTrack.js';
import { MeshWorld } from '../src/world/MeshWorld.js';

it('starts on the road of an unknown track, looking along it', () => {
  const grass = new Mesh(new PlaneGeometry(900, 900).rotateX(-Math.PI / 2)),
    road = new Mesh(new BoxGeometry(10, 0.2, 600, 1, 1, 60));
  grass.userData['surface'] = 'grass';
  road.userData['surface'] = 'asphalt';
  road.position.set(150, 0, -40);
  road.rotation.y = Math.PI / 6;
  const root = new Group().add(grass, road);
  root.updateMatrixWorld(true);

  const { position, quaternion } = findStart({ root, roads: [road] }, new MeshWorld(root));
  const onRoad = road.worldToLocal(position.clone());
  expect(Math.abs(onRoad.x)).toBeLessThan(5);
  expect(position.y).toBeWithin(0.1, 0.5);
  const ahead = new Vector3(0, 0, 1).applyQuaternion(quaternion);
  expect(Math.abs(ahead.dot(new Vector3(Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6))))).toBeGreaterThan(0.98);
});

it('finds ground to stand on without any road', () => {
  const field = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2));
  field.position.y = 12;
  const root = new Group().add(field);
  root.updateMatrixWorld(true);
  expect(findStart({ root, roads: [] }, new MeshWorld(root)).position.y).toBeCloseTo(12.15, 2);
});
