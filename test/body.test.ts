import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, type Object3D, PlaneGeometry, Vector3 } from 'three';

import { Car } from '../src/Car.js';
import type { CarConfigInput } from '../src/config/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { isMesh } from '../src/three.js';
import { LooseParts } from '../src/view/LooseParts.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const BREAKS: CarConfigInput = { bodyDamage: { panels: true, glass: true } };
/** Drives into a wall 8 m ahead. */
const crash = (speed: number, config = BREAKS): CarSimulation => {
  const wall = new Mesh(new BoxGeometry(20, 4, 2));
  wall.position.set(0, 2, 8);
  const world = new Group().add(new Mesh(new PlaneGeometry(300, 300).rotateX(-Math.PI / 2)), wall);
  world.updateMatrixWorld(true);
  const car = simulate(config, { speed }, new MeshWorld(world));
  run(car, 1.5);
  return car;
};
const bodyOf = (car: { state: CarSimulation['state'] }) => car.state.getState().body;
const visible = (root: Object3D, name: string): number => {
  let count = 0;
  root.traverse((o) => {
    if (o.name === name && o.visible) count++;
  });
  return count;
};

describe('crashes', () => {
  it('take off the bumper that was hit, and crack the windscreen when hard', () => {
    expect(bodyOf(crash(18))).toMatchObject({ frontBumper: 'gone', rearBumper: 'intact', leftMirror: 'intact' });
    expect(bodyOf(crash(30)).windscreen).not.toBe('intact');
    expect(Object.values(bodyOf(crash(5)))).not.toContain('gone');
  });

  it('only do that if it is turned on', () => {
    expect(new Set(Object.values(bodyOf(crash(30, {}))))).toEqual(new Set(['intact']));
    const glass = bodyOf(crash(30, { bodyDamage: { glass: true } }));
    expect(glass.frontBumper).toBe('intact');
    expect(glass.windscreen).not.toBe('intact');
  });

  it('do less to a tougher car', () => {
    expect(bodyOf(crash(18, { bodyDamage: { panels: true, toughness: 4 } })).frontBumper).toBe('intact');
  });
});

describe('breakBodyPart', () => {
  it('works by command, is announced once, and is undone by a repair', () => {
    const car = simulate(),
      seen: string[] = [];
    car.on('bodyPart', ({ part, from, to }) => seen.push(`${part} ${from} ${to}`));
    car.breakBodyPart('windscreen', 'crack');
    car.breakBodyPart('windscreen', 'crack');
    car.breakBodyPart('frontBumper', 'crack');
    car.breakBodyPart('windscreen');
    car.breakBodyPart('leftMirror');
    expect(seen).toEqual(['windscreen intact cracked', 'windscreen cracked gone', 'leftMirror intact gone']);
    car.repair();
    expect(new Set(Object.values(bodyOf(car)))).toEqual(new Set(['intact']));
    expect(() => car.breakBodyPart('wheel' as 'windscreen')).toThrow('no part "wheel"');
  });
});

describe('the built-in model', () => {
  it('shows what is behind a lost piece', () => {
    const car = new Car();
    expect(visible(car, 'inside')).toBe(0);
    const mirrors = visible(car, 'mirror');
    car.breakBodyPart('leftMirror');
    car.breakBodyPart('frontBumper');
    car.breakBodyPart('leftWindow');
    car.render(0);
    expect(visible(car, 'mirror')).toBe(mirrors - 1);
    expect(visible(car, 'grille')).toBe(0);
    expect(visible(car, 'inside')).toBeGreaterThan(1);
    car.repair();
    car.render(0);
    expect(visible(car, 'inside')).toBe(0);
    expect(visible(car, 'grille')).toBe(1);
    car.dispose();
  });

  it('gives a cracked window another look', () => {
    const car = new Car();
    const looks = (): Set<unknown> => {
      const all = new Set<unknown>();
      car.traverse((o) => {
        if (isMesh(o) && o.name === 'glass') all.add(o.material);
      });
      return all;
    };
    expect(looks().size).toBe(1);
    car.breakBodyPart('windscreen', 'crack');
    car.render(0);
    expect(looks().size).toBe(2);
    car.dispose();
  });
});

it('hides pieces of your own model, and gives it back whole', () => {
  const bumper = new Mesh(new BoxGeometry(1.8, 0.3, 0.3)),
    body = new Group().add(new Mesh(new BoxGeometry(1.8, 1, 4)), new Group().add(bumper));
  const car = new Car({}, { model: { body, bodyParts: { frontBumper: bumper } } });
  car.breakBodyPart('frontBumper');
  car.breakBodyPart('rearBumper');
  car.render(0);
  expect(bumper.visible).toBe(false);
  car.dispose();
  expect(bumper.visible).toBe(true);
});

describe('LooseParts', () => {
  const setup = (): { car: Car; loose: LooseParts; pieces: () => Object3D[]; wait: (seconds: number) => void } => {
    const world = new FlatWorld(),
      car = new Car({}, { world }),
      loose = new LooseParts(world);
    loose.watch(car);
    return {
      car,
      loose,
      pieces: () => loose.children.slice(1),
      wait: (seconds) => {
        for (let t = 0; t < seconds; t += 1 / 60) {
          car.update(1 / 60);
          loose.update(1 / 60);
        }
      },
    };
  };

  it('fly with the speed of the car and come to lie flat on the ground', () => {
    const { car, pieces, wait } = setup();
    car.reset({ speed: 20 });
    car.update(1 / 60);
    car.breakBodyPart('rearBumper');
    const [bumper] = pieces(),
      z = bumper!.position.z;
    wait(0.25);
    expect(bumper!.position.z).toBeGreaterThan(z + 1.5);
    wait(6);
    const { x, y, z: end } = bumper!.position;
    expect(y).toBeWithin(0.02, 0.35);
    // On its back or on its edge, but not standing on one end.
    expect(Math.abs(new Vector3(1, 0, 0).applyQuaternion(bumper!.quaternion).y)).toBeLessThan(0.05);
    wait(1);
    expect(bumper!.position.toArray()).toEqual([x, y, end]);
    car.dispose();
  });

  it('disappear when the car is repaired or rewound', () => {
    const { car, loose, pieces } = setup(),
      save = car.save();
    car.breakBodyPart('frontBumper');
    car.breakBodyPart('leftMirror');
    car.breakBodyPart('rearWindow');
    expect(pieces()).toHaveLength(2);
    car.load(save);
    expect(pieces()).toHaveLength(0);
    car.breakBodyPart('frontBumper');
    car.repair();
    expect(pieces()).toHaveLength(0);
    loose.dispose();
    car.breakBodyPart('frontBumper');
    expect(pieces()).toHaveLength(0);
    car.dispose();
  });

  it('keep to their limit', () => {
    const world = new FlatWorld(),
      car = new Car({}, { world }),
      loose = new LooseParts(world, { most: 2, shards: 10 });
    loose.watch(car);
    for (const part of ['frontBumper', 'rearBumper', 'leftMirror', 'rearWindow'] as const) car.breakBodyPart(part);
    loose.update(1 / 60);
    expect(loose.children).toHaveLength(3);
    loose.sweep();
    expect(loose.children).toHaveLength(1);
    loose.dispose();
    car.dispose();
  });
});
