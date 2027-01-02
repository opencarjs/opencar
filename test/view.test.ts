import { describe, expect, it } from 'bun:test';

import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  Quaternion,
  Raycaster,
  Vector3,
} from 'three';

import { Car } from '../src/Car.js';
import { resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { FlatSpots } from '../src/physics/FlatSpots.js';
import { bodyPartNames } from '../src/state/carState.js';
import { BodyShape } from '../src/view/bodyModel.js';
import { Spokes, TireMesh } from '../src/view/wheelModel.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';

const block = (): Mesh =>
  new Mesh(new BoxGeometry(1.8, 1, 4.3, 6, 3, 14).translate(0, 0.7, 0), new MeshStandardMaterial());
const positions = (mesh: Mesh): number[] => Array.from(mesh.geometry.getAttribute('position').array);

describe('Spokes', () => {
  const blurOf = (car: Car): number[] => {
    const all: Spokes[] = [];
    car.traverse((object) => {
      if (object instanceof Spokes) all.push(object);
    });
    return all.map((s) => s.blur);
  };
  /** The highest and lowest blur of a front and a rear wheel while the car drives for two seconds. */
  const watch = (car: Car): { front: number[]; rear: number[] } => {
    const seen = Array.from({ length: 120 }, () => {
      car.update(1 / 60);
      return blurOf(car);
    }).slice(30);
    const range = (i: number): number[] => [Math.min(...seen.map((b) => b[i]!)), Math.max(...seen.map((b) => b[i]!))];
    return { front: range(0), rear: range(2) };
  };
  const onIce = (kmh: number): Car => {
    const car = new Car({ assists: { tractionControl: false } }, { world: new FlatWorld(0, 'ice') });
    car.simulation.body.velocity.z = kmh / 3.6;
    for (const w of car.simulation.wheels) w.spin = kmh / 3.6 / w.tireConfig.radius;
    return car;
  };

  it('blur on spinning wheels, while those that roll along slowly stay sharp', () => {
    const car = onIce(0);
    car.input.throttle = 1;
    for (let i = 0; i < 120; i++) car.update(1 / 60);
    expect(watch(car)).toEqual({ front: [0, 0], rear: [1, 1] });
  });

  it('stay sharp on locked wheels, however fast the car slides', () => {
    const car = onIce(80);
    car.input.handbrake = 1;
    for (let i = 0; i < 30; i++) car.update(1 / 60);
    expect(watch(car)).toEqual({ front: [1, 1], rear: [0, 0] });
  });
});

describe('Car', () => {
  it('shows up where the physics is, whatever its parent does', () => {
    const level = new Group(),
      world = new Group().add(level);
    world.position.set(100, 5, -20);
    level.rotation.y = 1.1;
    level.scale.setScalar(2);
    const car = new Car({}, { position: new Vector3(3, 0, 7) });
    level.add(car);
    car.update(1 / 60);
    const at = (): number[] => [
      ...car.getWorldPosition(new Vector3()),
      ...car.getWorldQuaternion(new Quaternion()),
      ...car.getWorldScale(new Vector3()),
    ];
    const physics = (): number[] => [...car.simulation.position, ...car.simulation.quaternion, 1, 1, 1];
    at().forEach((value, i) => expect(value).toBeCloseTo(physics()[i]!, 4));
    // Back in a plain scene, no scale may be left over.
    new Group().add(car);
    car.update(1 / 60);
    at().forEach((value, i) => expect(value).toBeCloseTo(physics()[i]!, 4));
  });
});

describe('soft skin', () => {
  const dent = (car: Car): void => {
    const body = car.simulation.softBody!;
    // Push in the front row of nodes, as a wall would.
    for (let j = 0; j < body.ny; j++)
      for (let i = 0; i < body.nx; i++) {
        const z = body.index(i, j, body.nz - 1) * 3 + 2;
        body.nodes[z]! -= 0.5;
        body.anchors[z]! -= 0.5;
      }
    body.revision++;
    car.view.update();
  };

  it('keeps bounds and raycasts in step with the dented shape', () => {
    const mesh = block();
    mesh.geometry.computeBoundingBox();
    const car = new Car({}, { model: { body: mesh } });
    dent(car);
    const exact = new Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as never);
    expect(mesh.geometry.boundingBox!.max.z).toBeCloseTo(exact.max.z, 5);
    expect(exact.max.z).toBeLessThan(2);
    // A ray from ahead must travel on to where the dented nose now is, and one over the top must miss.
    const ray = (y: number): number | undefined =>
      new Raycaster(new Vector3(0.1, y, 10), new Vector3(0, 0, -1)).intersectObject(mesh)[0]?.distance;
    expect(ray(0.7)).toBeGreaterThan(10 - 2.15 + 0.2);
    expect(ray(0.7)).toBeLessThan(10 - 1.4);
    expect(ray(1.5)).toBeUndefined();
    expect(mesh.geometry.boundingSphere!.radius).toBeLessThan(
      new Box3().setFromObject(block()).getSize(new Vector3()).length() / 2,
    );
  });

  it('keeps the dents when a new look rebuilds the view', () => {
    const mesh = block(),
      car = new Car({}, { model: { body: mesh } });
    dent(car);
    const dented = positions(mesh);
    car.configure({ visuals: { paint: '#00ff00' } });
    car.view.update();
    expect(positions(mesh)).toEqual(dented);
    car.repair();
    car.view.update();
    expect(mesh.geometry.getAttribute('position').getZ(0)).toBeCloseTo(
      block().geometry.getAttribute('position').getZ(0),
      5,
    );
  });

  it('follows crease settings after the damage is done', () => {
    const mesh = block(),
      car = new Car({}, { model: { body: mesh } });
    dent(car);
    const shapes = [positions(mesh)];
    for (const softBody of [{ creaseDepth: 0.1 }, { creaseFrequency: 12 }]) {
      car.configure({ softBody });
      car.view.update();
      shapes.push(positions(mesh));
    }
    expect(shapes[1]).not.toEqual(shapes[0]!);
    expect(shapes[2]).not.toEqual(shapes[1]!);
  });

  it('frees its copies and returns the original geometry', () => {
    const mesh = block(),
      original = mesh.geometry,
      before = positions(mesh);
    const car = new Car({}, { model: { body: mesh } }),
      copies = new Map<BufferGeometry, boolean>();
    for (const resolution of [
      [5, 3, 8],
      [6, 4, 9],
      [4, 3, 7],
    ] as const) {
      const copy = mesh.geometry;
      expect(copy).not.toBe(original);
      copies.set(copy, false);
      copy.addEventListener('dispose', () => copies.set(copy, true));
      dent(car);
      car.configure({ softBody: { resolution } });
      car.view.update();
      expect(positions(mesh)).toEqual(before);
    }
    expect([...copies.values()]).toEqual([true, true, true]);
    car.dispose();
    expect(mesh.geometry).toBe(original);
  });
});

describe('custom brake discs', () => {
  const withDiscs = (material: Material | Material[]): { car: Car; discs: readonly [Mesh, Mesh, Mesh, Mesh] } => {
    const discs = [0, 1, 2, 3].map(() => new Mesh(new BoxGeometry(), material)) as unknown as [Mesh, Mesh, Mesh, Mesh];
    return { car: new Car({}, { model: { body: block(), wheels: discs, brakeDiscs: discs } }), discs };
  };

  it('glow one by one, in every material that can', () => {
    const shared = [new MeshBasicMaterial(), new MeshPhongMaterial({ color: '#888888' }), new MeshStandardMaterial()];
    const { car, discs } = withDiscs(shared);
    car.simulation.wheels[1].brakeTemperature = 850;
    car.view.update();
    const glow = discs.map(({ material }) =>
      (material as Material[]).map((m) => (m as Partial<MeshPhongMaterial>).emissiveIntensity ?? 'none'),
    );
    expect(glow[0]).toEqual(['none', 0, 0]);
    expect(glow[1]![1]).toBeGreaterThan(0.5);
    expect(glow[1]![2]).toBeGreaterThan(0.5);
  });

  it('get their own materials back unchanged', () => {
    const material = new MeshStandardMaterial({ color: '#888888' }),
      { car, discs } = withDiscs(material);
    car.simulation.wheels[0].brakeTemperature = 850;
    car.view.update();
    // A new look rebuilds the view around the same model.
    car.configure({ visuals: { rim: '#112233' } });
    car.simulation.wheels[0].brakeTemperature = 20;
    car.view.update();
    expect((discs[0].material as MeshStandardMaterial).color.getHexString()).toBe('888888');
    car.dispose();
    expect(discs[0].material).toBe(material);
  });
});

describe('built-in model', () => {
  it('never folds the body over itself, however flat it is', () => {
    const flat = { chassis: { height: 0.2, groundClearance: 0.19 } };
    for (const config of [flat, ...Object.values(presets)]) {
      const shape = new BodyShape(resolveCarConfig(config));
      for (let s = -1; s <= 1; s += 0.05) {
        const all = shape.section(s).map(([, y]) => y),
          // Behind its rail, the bed of a pickup goes down again.
          heights = shape.isOpen(s) ? all.slice(0, -7) : all;
        heights.slice(1).forEach((y, i) => expect(y).toBeGreaterThanOrEqual(heights[i]! - 1e-9));
      }
    }
  });

  it('has a body for every style, each with all lamps and all parts that can come off', () => {
    const outlines = new Set<string>();
    for (const body of ['coupe', 'hatchback', 'muscle', 'rally', 'pickup'] as const) {
      const car = new Car({ visuals: { body, stripes: '#ffffff' } }),
        lit = new Set<string>();
      let meshes = 0;
      car.view.bodywork.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        meshes++;
        lit.add(object.name);
        const { position, normal } = (object.geometry as BufferGeometry).attributes;
        for (const values of [position!.array, normal!.array])
          expect(Array.from(values).every(Number.isFinite), `${body} ${object.name}`).toBe(true);
      });
      for (const name of [
        'drl',
        'lowBeam',
        'highBeam',
        'frontFog',
        'tail',
        'brake',
        'reverse',
        'rearFog',
        'left',
        'right',
      ])
        expect([...lit], body).toContain(name);
      // Every mesh is drawn by itself, and once more for its shadow.
      expect(meshes, body).toBeLessThan(75);
      for (const part of bodyPartNames) expect(car.view.copyPiece(part), `${body} ${part}`).not.toBeNull();
      outlines.add(JSON.stringify(new BodyShape(car.config).section(-0.5)));
      car.dispose();
    }
    expect(outlines.size).toBe(5);
  });

  it('turns the faces of the tire outwards', () => {
    const { geometry } = new TireMesh(resolveCarConfig().tires.front, new MeshStandardMaterial());
    const index = geometry.getIndex()!,
      position = geometry.getAttribute('position'),
      normal = geometry.getAttribute('normal');
    const corner = (i: number): Vector3 => new Vector3().fromBufferAttribute(position, index.getX(i));
    for (let i = 0; i < index.count; i += 3) {
      const a = corner(i),
        face = corner(i + 1)
          .sub(a)
          .cross(corner(i + 2).sub(a));
      expect(face.dot(new Vector3().fromBufferAttribute(normal, index.getX(i)))).toBeGreaterThan(0);
    }
  });
});

describe('flat spots on the tire', () => {
  const config = resolveCarConfig().tires.front,
    R = config.radius;
  const create = (): TireMesh => new TireMesh(config, new MeshStandardMaterial());
  /** Outer radius of the tread in a direction, given as the angle from straight down towards the front. */
  const radiusAt = (mesh: TireMesh, direction: number): number => {
    const p = mesh.geometry.getAttribute('position');
    let radius = 0;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i),
        z = p.getZ(i);
      const off = Math.atan2(z, -y) - direction;
      if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < 0.05) radius = Math.max(radius, Math.hypot(y, z));
    }
    return radius;
  };
  const worn = (depth: number): FlatSpots => {
    const spots = new FlatSpots(() => R);
    spots.grind(0, depth);
    return spots;
  };

  it('are cut into the tread, deeper for deeper spots, and go away with a new tire', () => {
    const mesh = create(),
      spots = worn(0.001);
    mesh.pose(0, 0, 0, Math.PI, spots);
    const shallow = radiusAt(mesh, -Math.PI);
    expect(shallow).toBeLessThan(R - 0.003);
    expect(radiusAt(mesh, 0)).toBeCloseTo(R, 3);
    spots.grind(0, 0.003);
    mesh.pose(0, 0, 0, Math.PI, spots);
    expect(radiusAt(mesh, -Math.PI)).toBeLessThan(shallow - 0.003);
    spots.reset();
    mesh.pose(0, 0, 0, Math.PI, spots);
    expect(radiusAt(mesh, -Math.PI)).toBeCloseTo(R, 3);
  });

  it('turn the same way as the rim', () => {
    const mesh = create();
    // A quarter turn forwards takes what was on the road to the back.
    mesh.pose(0, 0, 0, Math.PI / 2, worn(0.003));
    const point = new Vector3(0, -1, 0).applyAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
    expect(point.z).toBeCloseTo(-1, 6);
    expect(radiusAt(mesh, -Math.PI / 2)).toBeLessThan(R - 0.01);
    expect(radiusAt(mesh, Math.PI / 2)).toBeCloseTo(R, 3);
  });

  it('do not lift the tire off the road', () => {
    const mesh = create(),
      squash = 0.012;
    mesh.pose(squash, 0, 0, 0, worn(0.009));
    const p = mesh.geometry.getAttribute('position');
    let lowest = 0;
    for (let i = 0; i < p.count; i++) lowest = Math.min(lowest, p.getY(i));
    expect(lowest).toBeCloseTo(-(R - squash), 4);
  });

  it('are scuffed', () => {
    const mesh = create(),
      brightest = (): number => Math.max(...mesh.geometry.getAttribute('color').array);
    expect(brightest()).toBe(1);
    mesh.pose(0, 0, 0, 0, worn(0.002));
    expect(brightest()).toBeGreaterThan(3);
  });
});
