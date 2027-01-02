import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';

import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { CombinedWorld } from '../src/world/CombinedWorld.js';
import { HeightWorld } from '../src/world/HeightWorld.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, RayHit, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

type Height = (x: number, z: number) => number;
const DOWN = new Vector3(0, -1, 0);
const at = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const createRandom = (seed: number): (() => number) => {
  let state = seed;
  return () => ((state = (state * 16807) % 2147483647) / 2147483647) * 2 - 1;
};
const hills: Height = (x, z) => 2.5 * Math.sin(x / 14 + 1) * Math.cos(z / 19) + 0.1 * Math.sin(z / 3.1);
/** The same ground as triangles. */
const meshOf = (height: Height, width: number, depth: number, cell: number, z = 0): MeshWorld => {
  const plane = new PlaneGeometry(width, depth, width / cell, depth / cell).rotateX(-Math.PI / 2).translate(0, 0, z),
    position = plane.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setY(i, height(position.getX(i), position.getZ(i)));
  return new MeshWorld(new Mesh(plane));
};
const cast = (world: VehicleWorld, from: Vector3, towards: Vector3, max = 100): RayHit | null => {
  const hit = new RayHit();
  return world.raycast(from, towards.clone().normalize(), max, hit) ? hit : null;
};

describe('HeightWorld', () => {
  it('finds what a fine mesh of the same ground finds, in any direction', () => {
    const world = new HeightWorld(hills),
      mesh = meshOf(hills, 60, 60, 0.25),
      random = createRandom(7);
    let hits = 0,
      unlike = 0;
    for (let i = 0; i < 4000; i++) {
      const from = at(random() * 20, 6 * random(), random() * 20),
        towards = i % 4 === 0 ? at(random() * 0.1, -1, random() * 0.1) : at(random(), random(), random());
      const found = cast(world, from, towards, 9),
        expected = cast(mesh, from, towards, 9);
      // A ray that only just touches a hill may miss the flat triangles, or the other way round.
      if (!found !== !expected) unlike++;
      if (!found || !expected) continue;
      const facing = Math.abs(found.normal.dot(towards.normalize()));
      if (facing < 0.1) continue;
      hits++;
      expect(Math.abs(found.distance - expected.distance)).toBeLessThan(2e-3 / facing);
      expect(Math.abs(found.normal.dot(expected.normal))).toBeGreaterThan(0.999);
    }
    expect(hits).toBeGreaterThan(1200);
    expect(unlike).toBeLessThan(8);
  });

  it('is exact, with a true normal', () => {
    const world = new HeightWorld(hills);
    for (const towards of [DOWN, at(0.1, -1, 0.05), at(1, -0.4, 0.3)]) {
      const from = at(3, 5, -2),
        hit = cast(world, from, towards)!,
        p = from.addScaledVector(towards.clone().normalize(), hit.distance);
      expect(p.y).toBeCloseTo(hills(p.x, p.z), 9);
      const slopeX = (2.5 / 14) * Math.cos(p.x / 14 + 1) * Math.cos(p.z / 19),
        slopeZ = (-2.5 / 19) * Math.sin(p.x / 14 + 1) * Math.sin(p.z / 19) + (0.1 / 3.1) * Math.cos(p.z / 3.1);
      expect(hit.normal.distanceTo(at(-slopeX, 1, -slopeZ).normalize())).toBeLessThan(1e-6);
    }
  });

  it('finds walls that are nearly upright', () => {
    // 10 m up within half a metre, at x = 5.
    const world = new HeightWorld((x) => 5 * Math.tanh((x - 5) * 8)),
      hit = cast(world, at(0, 1, 0), at(1, 0, 0.2))!;
    expect(hit.distance * Math.cos(Math.atan(0.2))).toBeCloseTo(5 + Math.atanh(0.2) / 8, 6);
    expect(hit.normal.x).toBeLessThan(-0.99);
    const steep = cast(world, at(5, 9, 0), at(0.01, -1, 0))!;
    expect(9 - steep.distance).toBeCloseTo(5 * Math.tanh(steep.distance * 0.08), 2);
    expect(cast(world, at(0, 5.1, 0), at(1, 0, 0))).toBeNull();
  });

  it('can be hit from below, but not on the way down', () => {
    const world = new HeightWorld(hills),
      below = hills(0, 0) - 1;
    expect(cast(world, at(0, below, 0), DOWN)).toBeNull();
    expect(cast(world, at(0, below, 0), at(0.01, -1, 0))).toBeNull();
    expect(cast(world, at(0, below, 0), at(0, 1, 0))!.distance).toBeCloseTo(1, 9);
    expect(cast(world, at(0, below + 1, 0), DOWN)!.distance).toBeCloseTo(0, 12);
    expect(cast(world, at(0, below + 1, 0), at(0.1, -1, 0))!.distance).toBe(0);
  });

  it('misses what is out of reach or never there', () => {
    const world = new HeightWorld(hills);
    expect(cast(world, at(0, 10, 0), DOWN, 5)).toBeNull();
    expect(cast(world, at(0, 10, 0), at(0.2, -1, 0), 5)).toBeNull();
    expect(cast(world, at(0, 4, 0), at(1, 0, 0), 1000)).toBeNull();
    expect(cast(world, at(0, 4, 0), at(1, 1, 0), Infinity)).toBeNull();
    expect(cast(world, at(0, 4, 0), at(1, -0.001, 0), Infinity)!.distance).toBeGreaterThan(50);
  });

  it('skips air and depth by its range without missing anything', () => {
    const plain = new HeightWorld(hills);
    let asked = 0;
    const ranged = new HeightWorld((x, z) => (asked++, hills(x, z)), { range: [-2.8, 2.8] }),
      random = createRandom(3);
    for (let i = 0; i < 1000; i++) {
      const from = at(random() * 50, random() * 12, random() * 50),
        towards = at(random(), random() * 0.5, random());
      const a = cast(plain, from, towards, 60),
        b = cast(ranged, from, towards, 60);
      expect(b === null).toBe(a === null);
      if (a && b) expect(b.distance).toBeCloseTo(a.distance, 5);
    }
    asked = 0;
    expect(cast(ranged, at(0, 20, 0), at(1, 0.1, 1), 500)).toBeNull();
    expect(asked).toBe(0);
  });

  it('names surfaces, and takes normals from outside', () => {
    const world = new HeightWorld(() => 0, {
      surface: (x, z) => (x > 0 && z > 0 ? 'grass' : 'gravel'),
      normal: (x, _z, out) => void out.set(x, 3, 0),
    });
    expect(cast(world, at(1, 1, 1), DOWN)!.surface).toBe('grass');
    expect(cast(world, at(1, 1, 1), at(-2, -1, 0))!.surface).toBe('gravel');
    expect(cast(world, at(4, 1, 1), DOWN)!.normal.distanceTo(at(0.8, 0.6, 0))).toBeLessThan(1e-12);
    expect(cast(new HeightWorld(() => 0), at(1, 1, 1), DOWN)!.surface).toBe('asphalt');
    expect(cast(new HeightWorld(() => 0, { surface: 'ice' }), at(1, 1, 1), DOWN)!.surface).toBe('ice');
  });

  it('has holes where there is no height, and an end if it is given one', () => {
    const holed = new HeightWorld((x) => (Math.abs(x) < 2 ? NaN : 0));
    expect(cast(holed, at(0, 1, 0), DOWN)).toBeNull();
    expect(cast(holed, at(0, 1, 0), at(0.1, -1, 0))).toBeNull();
    expect(cast(holed, at(3, 1, 0), DOWN)!.normal.y).toBe(1);
    const island = new HeightWorld(() => 0, { area: [0, 0, 10, 10] });
    expect(island.height(5, 5)).toBe(0);
    expect(island.height(-0.1, 5)).toBeNaN();
    expect(cast(island, at(-5, 1, 5), at(5, -1, 0))).not.toBeNull();
    expect(cast(island, at(-5, 1, 5), at(4, -1, 0))).toBeNull();
    expect(cast(island, at(10, 1, 10), DOWN)!.normal.y).toBe(1);
  });

  it('only rules out boxes that touch nothing', () => {
    const world = new HeightWorld(hills),
      half = at(0.95, 0.6, 2.25),
      random = createRandom(11);
    let near = 0;
    for (let i = 0; i < 3000; i++) {
      const center = at(random() * 20, 0, random() * 20),
        turn = new Quaternion(random(), random(), random(), random()).normalize();
      center.y = hills(center.x, center.z) + 1.5 * Math.abs(random());
      // Through the box from its middle to each corner and the middle of each face.
      const touched = [-1, 0, 1].some((x) =>
        [-1, 0, 1].some((y) =>
          [-1, 0, 1].some((z) => {
            const reach = at(x, y, z).multiply(half).applyQuaternion(turn);
            return reach.length() > 0 && cast(world, center, reach, reach.length()) !== null;
          }),
        ),
      );
      if (!touched) continue;
      near++;
      expect(world.mayOverlap(center, half, turn)).toBe(true);
    }
    expect(near).toBeGreaterThan(500);
    expect(world.mayOverlap(at(0, 9, 0), half, new Quaternion())).toBe(false);
    // Parallel to a steep slope, and as close to it as a car is to the road.
    const tilted = new Quaternion().setFromUnitVectors(at(0, 1, 0), at(0, 1, -0.5).normalize()),
      slope = new HeightWorld((_x, z) => z / 2);
    expect(slope.mayOverlap(at(0, 0.7, 0).applyQuaternion(tilted), half, tilted)).toBe(false);
    expect(slope.mayOverlap(at(0, 0.6, 0).applyQuaternion(tilted), half, tilted)).toBe(true);
  });
});

describe('HeightWorld.fromGrid', () => {
  const columns = 9,
    rows = 5,
    size = [16, 12] as const;
  const height: Height = (x, z) => 0.1 * x * x - 0.2 * z + Math.sin(x * z);
  const heights = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) heights[j * columns + i] = height(-8 + i * 2, -6 + j * 3);

  it('goes through its points, and straight in between', () => {
    const world = HeightWorld.fromGrid(heights, { columns, rows, size, surface: 'grass' });
    for (const [x, z] of [
      [-8, -6],
      [0, 0],
      [8, 6],
      [-8, 6],
      [4, -3],
    ] as const) {
      expect(world.height(x, z)).toBeCloseTo(height(x, z), 5);
      expect(cast(world, at(x, 20, z), DOWN)!.distance).toBeCloseTo(20 - height(x, z), 5);
    }
    expect(world.height(1, 3)).toBeCloseTo((height(0, 3) + height(2, 3)) / 2, 5);
    expect(world.height(1, 1.5)).toBeCloseTo((height(0, 0) + height(2, 0) + height(0, 3) + height(2, 3)) / 4, 5);
    const hit = cast(world, at(1, 20, 1.5), DOWN)!,
      step = 1e-4;
    const slope = (x: number, z: number): number =>
      (world.height(1 - x, 1.5 - z) - world.height(1 + x, 1.5 + z)) / (2 * step);
    expect(hit.normal.distanceTo(at(slope(step, 0), 1, slope(0, step)).normalize())).toBeLessThan(1e-6);
    expect(hit.surface).toBe('grass');
  });

  it('has its points in the order of a PlaneGeometry', () => {
    const plane = new PlaneGeometry(...size, columns - 1, rows - 1).rotateX(-Math.PI / 2).translate(100, 0, -50),
      position = plane.getAttribute('position'),
      world = HeightWorld.fromGrid(heights, { columns, rows, size, center: [100, -50] });
    for (let i = 0; i < position.count; i++)
      expect(world.height(position.getX(i), position.getZ(i))).toBeCloseTo(heights[i]!, 5);
  });

  it('ends at its borders', () => {
    const world = HeightWorld.fromGrid(new Float32Array(columns * rows), { columns, rows, size });
    for (const [x, z, inside] of [
      [8, 6, true],
      [-8, -6, true],
      [8.001, 0, false],
      [0, -6.001, false],
    ] as const) {
      const hit = cast(world, at(x, 1, z), DOWN);
      expect(hit !== null).toBe(inside);
      if (hit) expect(hit.normal.y).toBe(1);
    }
    // In from outside, and past a corner.
    expect(cast(world, at(-10, 1, 0), at(3, -1, 0))!.distance).toBeCloseTo(Math.hypot(3, 1), 9);
    expect(cast(world, at(-10, 1, 0), at(1.9, -1, 0))).toBeNull();
    expect(cast(world, at(-9, 1, 0), at(0, -1, 0.1))).toBeNull();
  });

  it('sees changes at once, and says what does not fit', () => {
    const map = new Float32Array(9),
      world = HeightWorld.fromGrid(map, { columns: 3, rows: 3, size: [2, 2] });
    map[4] = -3;
    expect(cast(world, at(0, 1, 0), DOWN)!.distance).toBe(4);
    expect(() => HeightWorld.fromGrid(map, { columns: 4, rows: 3, size: [2, 2] })).toThrow('12 heights');
    expect(() => HeightWorld.fromGrid(map, { columns: 9, rows: 1, size: [2, 2] })).toThrow();
    expect(() => new HeightWorld(() => 0, { detail: 0 })).toThrow('detail');
  });
});

describe('a car on hills', () => {
  const drive = (world: VehicleWorld): { car: CarSimulation; grounded: number; away: number } => {
    const car = simulate({}, { position: at(0, hills(0, 0) + 0.1, 0), speed: 12 }, world);
    let grounded = 0,
      away = 0;
    const steps = run(car, 12, (t) => {
      Object.assign(car.input, { throttle: car.forwardSpeed < 17 ? 0.6 : 0, steer: 0.15 * Math.cos(t * 0.8) });
      for (const w of car.wheels) if (w.grounded) grounded++;
      const { x, y, z } = car.origin;
      away = Math.max(away, Math.abs(y - hills(x, z)));
    });
    return { car, grounded: grounded / (4 * 240 * steps), away };
  };

  it('stays on the ground, and drives as on a mesh of it', () => {
    const smooth = drive(new HeightWorld(hills)),
      mesh = drive(meshOf(hills, 40, 240, 0.5, 100));
    for (const { car, grounded, away } of [smooth, mesh]) {
      expect(car.body.position.z).toBeGreaterThan(130);
      expect(grounded).toBeGreaterThan(0.97);
      expect(away).toBeLessThan(0.15);
      expect(car.softBody!.maxDamage).toBe(0);
    }
    expect(smooth.car.body.position.distanceTo(mesh.car.body.position)).toBeLessThan(0.08);
  });

  it('holds still on a slope, without trembling', () => {
    for (const ground of [(_x: number, z: number) => z * 0.25, (x: number, z: number) => x * 0.2 + hills(x, z) * 0.3]) {
      const turn = new Quaternion().setFromUnitVectors(
          at(0, 1, 0),
          cast(new HeightWorld(ground), at(0, 9, 0), DOWN)!.normal,
        ),
        car = simulate({}, { position: at(0, ground(0, 0) + 0.02, 0), quaternion: turn }, new HeightWorld(ground));
      Object.assign(car.input, { brake: 0, handbrake: 1 });
      car.drivetrain.selectGear(0);
      run(car, 4);
      const before = car.body.position.clone();
      let fastest = 0;
      run(car, 5, () => void (fastest = Math.max(fastest, car.body.velocity.length())));
      expect(car.body.position.distanceTo(before)).toBeLessThan(2e-3);
      expect(fastest).toBeLessThan(2e-3);
    }
  });
});

describe('CombinedWorld', () => {
  const block = (x: number, y: number, z: number, surface = 'concrete'): Mesh => {
    const mesh = new Mesh(new BoxGeometry(4, 1, 30));
    mesh.position.set(x, y, z);
    mesh.userData['surface'] = surface;
    return mesh;
  };

  it('finds the nearest thing of all its worlds', () => {
    const bridge = block(0, 3, 0),
      world = new CombinedWorld(new HeightWorld(hills, { surface: 'grass' }), new MeshWorld(new Group().add(bridge)));
    const above = cast(world, at(0, 9, 0), DOWN)!,
      beside = cast(world, at(5, 9, 0), DOWN)!,
      under = cast(world, at(0, 2.4, 0), DOWN)!;
    expect([above.distance, above.surface, above.object]).toEqual([5.5, 'concrete', bridge]);
    expect([beside.surface, beside.object]).toEqual(['grass', null]);
    expect(under.surface).toBe('grass');
    expect(cast(world, at(0, 9, 0), DOWN, 5)).toBeNull();
    expect(cast(new CombinedWorld(), at(0, 9, 0), DOWN)).toBeNull();
  });

  it('takes the later one of two at the same place', () => {
    const grass = new FlatWorld(0, 'grass'),
      road = new FlatWorld(0, 'asphalt');
    expect(cast(new CombinedWorld(grass, road), at(0, 1, 0), DOWN)!.surface).toBe('asphalt');
    expect(cast(new CombinedWorld(road, grass), at(0, 1, 0), DOWN)!.surface).toBe('grass');
  });

  it('may overlap wherever one of them may', () => {
    const hill = new HeightWorld(() => 0),
      box = new MeshWorld(new Group().add(block(0, 5, 0))),
      world = new CombinedWorld(hill, box),
      overlaps = (w: VehicleWorld, y: number): boolean => w.mayOverlap!(at(0, y, 0), at(1, 0.5, 2), new Quaternion());
    expect([0, 2, 5, 9].map((y) => overlaps(world, y))).toEqual([true, false, true, false]);
    // One that cannot tell may always be in the way.
    expect(overlaps(new CombinedWorld(hill, { raycast: () => false }), 9)).toBe(true);
  });

  it('lets a car drive from the hills onto a bridge and crash into a wall', () => {
    const wall = new Mesh(new BoxGeometry(6, 3, 1));
    wall.position.set(0, 1.5, 60);
    // The ground drops away under the bridge.
    const valley = new HeightWorld((_x, z) => (z > 10 && z < 40 ? -6 * Math.sin(((z - 10) / 30) * Math.PI) : 0)),
      world = new CombinedWorld(valley, new MeshWorld(new Group().add(block(0, -0.5, 25), wall)));
    const car = simulate({}, { speed: 15 }, world),
      hit: unknown[] = [];
    car.on('collision', ({ object }) => hit.push(object));
    let lowest = 0;
    run(car, 5, () => void (lowest = Math.min(lowest, car.origin.y)));
    expect(lowest).toBeGreaterThan(-0.2);
    expect(hit).toContain(wall);
    expect(car.body.position.z).toBeWithin(54, 60);
  });
});

it('can have a river in it', () => {
  const ford = new HeightWorld(() => 0, { water: (_, z) => (z > 10 ? 150 : 0) }),
    car = simulate({}, { speed: 10 }, ford);
  // The river is there in any weather, and the road stays dry next to it.
  car.emit('rain', { water: 1 });
  run(car, 0.2);
  expect(car.wheels[0].waterDepth).toBe(0);
  run(car, 1.5);
  expect(car.wheels[0].waterDepth).toBe(150);
  expect(car.forwardSpeed).toBeLessThan(8);
  const lake = cast(new HeightWorld(() => 0, { water: 20 }), at(0, 1, 0), DOWN),
    land = cast(new HeightWorld(() => 0), at(0, 1, 0), DOWN);
  expect([lake!.water, land!.water]).toEqual([20, null]);
});
