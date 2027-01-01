import { describe, expect, it } from 'bun:test';

import {
  BoxGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Scene,
  Vector3,
} from 'three';

import { Car } from '../src/Car.js';
import type { CarConfigInput } from '../src/config/index.js';
import { LooseParts } from '../src/view/LooseParts.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';

/** What an independent review found before 0.2. */
const ground = (): Mesh => new Mesh(new PlaneGeometry(300, 300).rotateX(-Math.PI / 2));
const walled = (): MeshWorld => {
  const wall = new Mesh(new BoxGeometry(20, 4, 2));
  wall.position.set(0, 2, 8);
  return new MeshWorld(new Group().add(ground(), wall));
};
const EVERYTHING: CarConfigInput = {
  bodyDamage: { panels: true, glass: true },
  mechanicalDamage: { leaks: true, engine: true },
};
const drive = (car: Car, seconds: number): void => {
  for (let t = 0; t < seconds; t += 1 / 60) car.update(1 / 60);
};
const at = (object: Object3D): number[] =>
  object
    .getWorldPosition(new Vector3())
    .toArray()
    .map((v) => Math.round(v * 1000) / 1000);

it('keeps a repair made by a listener of the hit', () => {
  const car = new Car(EVERYTHING, { world: walled() });
  car.reset({ speed: 25 });
  let hits = 0;
  car.on('collision', () => {
    hits++;
    car.reset({ position: new Vector3(0, 0, -100) });
  });
  drive(car, 0.6);
  expect(hits).toBe(1);
  const { body, leaks, engineCondition } = car.state.getState();
  expect(body.frontBumper).toBe('intact');
  expect(Object.values(leaks)).not.toContain(true);
  expect(engineCondition).toBe('healthy');
  car.dispose();
});

it('leaves cars out of a world made from the whole scene', () => {
  const scene = new Scene().add(ground()),
    world = new MeshWorld(scene),
    car = new Car({}, { world }),
    loose = new LooseParts(world);
  scene.add(car, loose);
  loose.watch(car);
  car.breakBodyPart('frontBumper');
  world.rebuild();
  car.input.throttle = 1;
  drive(car, 3);
  expect(car.speed).toBeGreaterThan(12);
  car.dispose();
});

describe('models of your own', () => {
  const build = (): { body: Group; wheels: [Object3D, Object3D, Object3D, Object3D]; lamp: Mesh; disc: Mesh } => {
    const body = new Group(),
      rack = new Group(),
      material = new MeshStandardMaterial(),
      lamp = new Mesh(new BoxGeometry(0.2, 0.1, 0.1), material),
      disc = new Mesh(new BoxGeometry(0.1, 0.3, 0.3), new MeshStandardMaterial());
    // As an exporter for centimetres leaves it.
    rack.scale.setScalar(0.01);
    const wheel = (x: number, z: number): Object3D => {
      const w = new Mesh(new BoxGeometry(20, 66, 66));
      w.position.set(x * 100, 33, z * 100);
      rack.add(w);
      return w;
    };
    const wheels: [Object3D, Object3D, Object3D, Object3D] = [
      wheel(0.8, 1.3),
      wheel(-0.8, 1.3),
      wheel(0.8, -1.3),
      wheel(-0.8, -1.3),
    ];
    wheels[0].add(disc);
    body.add(rack, lamp, new Mesh(new BoxGeometry(1.8, 1, 4)));
    return { body, wheels, lamp, disc };
  };

  it('put wheels on the hubs, in their own size, wherever they were', () => {
    const { body, wheels } = build(),
      car = new Car({}, { model: { body, wheels } });
    drive(car, 0.5);
    car.updateMatrixWorld(true);
    const [x, y, z] = at(wheels[0]) as [number, number, number];
    const { restPosition } = car.simulation.wheels[0];
    expect(x).toBeCloseTo(restPosition.x, 1);
    expect(y).toBeCloseTo(0.32, 1);
    expect(z).toBeCloseTo(restPosition.z + car.position.z, 1);
    expect(wheels[0].getWorldScale(new Vector3()).x).toBeCloseTo(0.01, 6);
    const rack = body.children[0]!;
    car.dispose();
    expect(wheels[0].parent).toBe(rack);
    expect(wheels[0].position.toArray()).toEqual([80, 33, 130]);
  });

  it('keep calipers still while the wheels spin', () => {
    const { body, wheels } = build(),
      calipers = wheels.map((wheel) => {
        const caliper = new Mesh(new BoxGeometry(5, 10, 5));
        caliper.position.set(0, 20, -10);
        wheel.add(caliper);
        return caliper;
      }) as Mesh[] as [Mesh, Mesh, Mesh, Mesh];
    const car = new Car({}, { model: { body, wheels, calipers } });
    const offset = (): Vector3 => {
      car.updateMatrixWorld(true);
      return calipers[0].getWorldPosition(new Vector3()).sub(wheels[0].getWorldPosition(new Vector3()));
    };
    for (const turned of [0, 2]) {
      car.simulation.wheels[0].rotation = turned;
      car.render(0);
      const { x, y, z } = offset();
      expect(x).toBeCloseTo(0, 2);
      expect(y).toBeCloseTo(0.2, 2);
      expect(z).toBeCloseTo(-0.1, 2);
    }
    car.dispose();
    expect(calipers[0].parent).toBe(wheels[0]);
  });

  it('keep their textures', () => {
    const { body, lamp } = build(),
      map = new DataTexture(new Uint8Array(4), 1, 1);
    (lamp.material as MeshStandardMaterial).map = map;
    let freed = 0;
    map.addEventListener('dispose', () => freed++);
    const car = new Car({}, { model: { body, lamps: { tail: lamp } } });
    car.configure({ visuals: { paint: '#123456' } });
    car.dispose();
    expect(freed).toBe(0);
  });

  it('can move on to another car before the first is disposed', () => {
    const { body, wheels, lamp, disc } = build(),
      own = lamp.material,
      model = { body, wheels, lamps: { tail: lamp }, brakeDiscs: [disc, disc, disc, disc] as const };
    const first = new Car({}, { model }),
      second = new Car({}, { model });
    first.dispose();
    first.dispose();
    second.send('headlights.low');
    second.simulation.wheels[0].brakeTemperature = 850;
    drive(second, 0.1);
    expect((lamp.material as MeshStandardMaterial).emissive.getHex()).not.toBe(0);
    expect((disc.material as MeshStandardMaterial).emissive.getHex()).not.toBe(0);
    second.dispose();
    expect(lamp.material).toBe(own);
  });

  it('are left alone by a car that was disposed during its own update', () => {
    const { body } = build(),
      bumper = new Mesh(new BoxGeometry(1.8, 0.3, 0.3));
    body.add(bumper);
    const car = new Car(EVERYTHING, { world: walled(), model: { body, bodyParts: { frontBumper: bumper } } });
    car.reset({ speed: 25 });
    car.on('collision', () => car.dispose());
    drive(car, 0.6);
    expect(car.disposed).toBe(true);
    expect(bumper.visible).toBe(true);
    expect(() => car.configure({ visuals: { paint: '#123456' } })).not.toThrow();
  });
});

describe('a save with names nobody knows', () => {
  for (const [name, change] of [
    [
      'lights',
      { lights: { headlights: 'parking', indicators: 'off', frontFog: 'off', rearFog: 'off', rainLight: 'off' } },
    ],
    ['attitude', { attitude: 'flying' }],
    ['tires', { tires: ['square', 'intact', 'intact', 'intact'] }],
    ['brokenGears', { brokenGears: ['first'] }],
  ] as const)
    it(`is refused: ${name}`, () => {
      const car = new Car(),
        save = JSON.parse(JSON.stringify(car.save())) as { state: Record<string, unknown> };
      Object.assign(save.state, change);
      expect(() => car.load(save as never)).toThrow(`state.${name}`);
      drive(car, 0.1);
      car.dispose();
    });
});

it('rebuilds the model only for changes that show', () => {
  const car = new Car(),
    { view } = car;
  car.configure({ chassis: { mass: 1500, frontWeight: 0.5, centerOfMassHeight: 0.4 } });
  expect(car.view).toBe(view);
  car.configure({ tires: { front: { wear: { baldAt: 0.5 } } } });
  expect(car.view).not.toBe(view);
  car.dispose();
});

describe('loose parts', () => {
  const setup = (most?: number): { car: Car; loose: LooseParts } => {
    const world = new FlatWorld(),
      car = new Car({}, { world }),
      loose = new LooseParts(world, most === undefined ? {} : { most });
    loose.watch(car);
    return { car, loose };
  };

  it('land in the right place under a parent that is moved and scaled', () => {
    const { car, loose } = setup(),
      parent = new Group();
    parent.position.x = 100;
    parent.scale.setScalar(2);
    parent.add(car, loose);
    car.reset({ position: new Vector3(3, 0, 5) });
    car.update(1 / 60);
    car.breakBodyPart('leftMirror');
    loose.update(0);
    parent.updateMatrixWorld(true);
    const [x, , z] = at(loose.children[1]!) as [number, number, number];
    expect(x).toBeCloseTo(3.9, 0);
    expect(z).toBeCloseTo(5.5, 0);
    expect(loose.children[1]!.getWorldScale(new Vector3()).x).toBeCloseTo(1, 6);
    car.dispose();
  });

  it('let go of cars that were disposed', () => {
    const { car, loose } = setup();
    car.breakBodyPart('frontBumper');
    car.dispose();
    loose.update(1 / 60);
    expect((loose as unknown as { watching: Map<unknown, unknown> }).watching.size).toBe(0);
    expect(loose.children).toHaveLength(2);
    loose.sweep();
    expect(loose.children).toHaveLength(1);
  });

  it('can do without pieces', () => {
    const { car, loose } = setup(0);
    car.breakBodyPart('frontBumper');
    expect(loose.children).toHaveLength(1);
    car.dispose();
  });

  it('face outwards, also if they are mirrored', () => {
    const mirror = new Mesh(new BoxGeometry(0.2, 0.1, 0.1), new MeshBasicMaterial());
    mirror.scale.x = -1;
    mirror.position.set(-0.9, 1, 0.5);
    const car = new Car({}, { model: { body: new Group().add(mirror), bodyParts: { rightMirror: mirror } } });
    const copy = car.view.copyPiece('rightMirror')!.children[0] as Mesh,
      position = copy.geometry.getAttribute('position'),
      index = copy.geometry.getIndex()!;
    const corner = (i: number): Vector3 => new Vector3().fromBufferAttribute(position, index.getX(i));
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)] as const;
      const outwards = b.clone().sub(a).cross(c.clone().sub(a)).dot(a.clone().add(b).add(c));
      expect(outwards).toBeGreaterThan(0);
    }
    car.dispose();
  });
});
