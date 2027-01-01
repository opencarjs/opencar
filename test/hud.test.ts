import { expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry } from 'three';

import { dialAngle, scaleEnd } from '../examples/playground/hud/Dial.js';
import { mapShapes } from '../examples/playground/hud/RoundMap.js';
import { presets, resolveCarConfig } from '../src/index.js';

it('leaves room for some red on every rev counter, and keeps the needle on the scale', () => {
  for (const limiter of [
    1100,
    4700,
    ...Object.values(presets).map((p) => resolveCarConfig(p).engine.limiterRpm),
    20_000,
  ]) {
    const end = scaleEnd(limiter);
    expect(end % 1000).toBe(0);
    expect(end - limiter).toBeGreaterThanOrEqual(400);
    expect(dialAngle(0, end)).toBeLessThan(dialAngle(limiter, end));
    expect(dialAngle(limiter * 2, end)).toBe(dialAngle(end, end));
  }
});

it('draws turned and moved things where they stand, and leaves the ground out', () => {
  const track = new Group(),
    wall = new Mesh(new BoxGeometry(10, 3, 2)),
    patch = new Mesh(new BoxGeometry(4, 0.1, 4));
  wall.position.set(20, 1.5, -5);
  wall.rotation.y = Math.PI / 2;
  patch.userData['surface'] = 'gravel';
  track.add(new Mesh(new PlaneGeometry(800, 800).rotateX(-Math.PI / 2)), wall, patch);
  track.position.x = 100;
  const shapes = mapShapes(track);
  expect(shapes.map((s) => s.kind)).toEqual(['obstacle', 'ground']);
  const xs = shapes[0]!.outline.map(([x]) => x),
    zs = shapes[0]!.outline.map(([, z]) => z);
  expect([Math.min(...xs), Math.max(...xs)].map(Math.round)).toEqual([119, 121]);
  expect([Math.min(...zs), Math.max(...zs)].map(Math.round)).toEqual([-10, 0]);
});
