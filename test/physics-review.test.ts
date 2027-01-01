import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, Vector3 } from 'three';

import { SimulationGroup } from '../src/CarGroup.js';
import { extendCarConfig, resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, type PushableBody, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

/** What a review of the physics found before 0.2, as its author reproduced it. */
const STEP = 1 / 240;
const at = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
/** Flat ground with a slab of some height across the road, from `z` on. */
const slab = (height: number, z: number, long = 100): MeshWorld => {
  const ground = new Mesh(new BoxGeometry(3000, 1, 3000)),
    block = new Mesh(new BoxGeometry(200, height, long));
  ground.position.y = -0.5;
  block.position.set(0, height / 2, z + long / 2);
  return new MeshWorld(new Group().add(ground, block));
};
const steps = (group: SimulationGroup, count: number): void => {
  for (let i = 0; i < count; i++) group.step(STEP);
};
const finite = (car: CarSimulation): boolean => car.body.position.toArray().every(Number.isFinite);

it('stops at a body that weighs infinitely much', () => {
  const wall: PushableBody = {
    velocityAt: (_point, out) => out.set(0, 0, 0),
    effectiveMass: () => Infinity,
    applyImpulseAt: () => undefined,
  };
  const ground = new FlatWorld(),
    world: VehicleWorld = {
      raycast(origin, direction, max, hit) {
        const distance = (10 - origin.z) / direction.z;
        if (direction.z <= 0 || distance < 0 || distance > max) return ground.raycast(origin, direction, max, hit);
        hit.distance = distance;
        hit.normal.set(0, 0, -1);
        hit.body = wall;
        return true;
      },
    };
  const car = simulate({}, { speed: 15 }, world);
  run(car, 1);
  expect(finite(car)).toBe(true);
  expect(car.body.position.z).toBeWithin(7, 9);
});

describe('a listener that moves the car', () => {
  const after = (car: CarSimulation, moved: () => boolean): { speed: number; spin: number } => {
    let speed = 0,
      spin = 0;
    run(car, 3, () => {
      if (!moved()) return;
      speed = Math.max(speed, car.body.velocity.length());
      spin = Math.max(spin, car.body.angularVelocity.length());
    });
    return { speed, spin };
  };

  it('does so calmly when a wheel hits a kerb', () => {
    const car = simulate({}, { speed: 10 }, slab(0.1, 10));
    let moved = false;
    car.on('kerb', () => {
      if (moved) return;
      moved = true;
      car.reset({ position: at(300, 0, -300) });
    });
    const { speed, spin } = after(car, () => moved);
    expect(moved).toBe(true);
    expect(speed).toBeLessThan(0.5);
    expect(spin).toBeLessThan(0.5);
  });

  it('and when the engine stalls', () => {
    const car = simulate({ transmission: { mode: 'manual', autoClutch: false } }, { speed: 10 });
    car.drivetrain.selectGear(1);
    let moved = false;
    car.on('stall', () => {
      if (moved) return;
      moved = true;
      car.reset({ position: at(300, 0, -300) });
    });
    Object.assign(car.input, { brake: 1 });
    run(car, 4, () => moved);
    Object.assign(car.input, { brake: 0, clutch: 1 });
    const { speed, spin } = after(car, () => moved);
    expect(moved).toBe(true);
    expect(speed).toBeLessThan(0.5);
    expect(spin).toBeLessThan(0.5);
  });
});

it('lets a car get its soft body in the middle of a group step', () => {
  const a = simulate({ softBody: { enabled: false } }, { position: at(0, 0, 4) }),
    b = simulate({}, { speed: 6 });
  a.on('shift', () => a.configure(extendCarConfig(a.config, { softBody: { enabled: true } })));
  a.drivetrain.selectGear(3);
  steps(new SimulationGroup([a, b]), 240);
  expect(finite(a) && finite(b)).toBe(true);
});

it('drives with any number of rays', () => {
  const speed = (wheelRays: number): number => {
    const car = simulate({ simulation: { wheelRays } });
    run(car, 1);
    car.input.throttle = 1;
    run(car, 3);
    return car.forwardSpeed;
  };
  const usual = speed(3);
  for (const rays of [1, 2, 4, 9]) expect(speed(rays)).toBeCloseTo(usual, 0);
});

it('keeps a car on its roof above the ground at the lowest rate', () => {
  const car = simulate({ simulation: { rate: 80 } });
  car.body.quaternion.setFromAxisAngle(at(0, 0, 1), 2.9);
  car.body.position.set(0, 1.3, 0);
  for (let i = 0; i < 25 * 80; i++) car.step(1 / 80);
  expect(car.body.position.y).toBeGreaterThan(0.3);
  expect(() => resolveCarConfig({ simulation: { rate: 60 } })).toThrow('simulation.rate');
});

describe('errors in listeners and parts', () => {
  it('do not stop the other cars', () => {
    const broken = new CarSimulation(resolveCarConfig(), new FlatWorld(), [
      {
        name: 'broken',
        create: () => ({
          step() {
            throw new Error('bug');
          },
        }),
      },
    ]);
    broken.reset({ position: at(30, 0, 0) });
    const car = simulate({}, { speed: 20 }),
      group = new SimulationGroup([broken, car]);
    for (let i = 0; i < 240; i++) expect(() => group.advance(STEP)).toThrow('bug');
    expect(car.body.position.z).toBeGreaterThan(18);
  });

  it('do not pile up time that then runs all at once', () => {
    const car = simulate({}, { speed: 5 }, slab(3, 7));
    car.input.throttle = 1;
    let bug = true;
    car.on('collision', () => {
      if (bug) throw new Error('bug');
    });
    let thrown = 0;
    for (let i = 0; i < 120; i++)
      try {
        car.advance(1 / 60);
      } catch {
        thrown++;
      }
    expect(thrown).toBeGreaterThan(10);
    bug = false;
    let count = 0;
    const step = car.step.bind(car);
    car.step = (dt) => {
      count++;
      step(dt);
    };
    car.advance(1 / 60);
    expect(count).toBeLessThanOrEqual(5);
  });
});

it('does not hop with a wheel parked on the edge of a kerb', () => {
  const car = simulate({}, { position: at(0, 0.1, 0) }, slab(0.12, 1.3));
  car.input.handbrake = 1;
  car.drivetrain.selectGear(0);
  let fastest = 0;
  run(car, 12, (time) => {
    if (time > 4) fastest = Math.max(fastest, car.body.velocity.length());
  });
  expect(fastest).toBeLessThan(0.05);
});

describe('broken differentials', () => {
  const inTheAir: VehicleWorld = { raycast: () => false };

  it('leave their axle without drive, also with all-wheel drive', () => {
    const car = simulate({ drivetrain: { layout: 'awd' }, assists: { tractionControl: false } }, {}, inTheAir);
    car.breakDifferential('rear');
    car.input.throttle = 0.3;
    run(car, 1);
    const [fl, fr, rl, rr] = car.wheels.map((w) => w.spin) as [number, number, number, number];
    expect(Math.min(fl, fr)).toBeGreaterThan(5);
    expect(Math.max(Math.abs(rl), Math.abs(rr))).toBeLessThan(1);
  });

  it('do not matter to a layout that has none in the middle', () => {
    const car = simulate({ drivetrain: { layout: 'awd' } });
    car.breakDifferential('center');
    car.configure(extendCarConfig(car.config, { drivetrain: { layout: 'fwd' } }));
    run(car, 0.1);
    expect(car.wheels.map((w) => car.drivetrain.isDriven(w))).toEqual([true, true, false, false]);
  });
});

it('takes the draft away from a car that leaves its group', () => {
  const ahead = simulate({}, { position: at(0, 0, 20), speed: 40 }),
    behind = simulate({}, { position: at(0, 0, 12), speed: 40 }),
    group = new SimulationGroup([ahead, behind], { draft: true });
  group.advance(1 / 60);
  expect(behind.state.getState().draft).toBeGreaterThan(0.5);
  group.remove(behind);
  expect(behind.state.getState().draft).toBe(0);
});

it('takes a nonsense frame time for none', () => {
  const car = simulate({}, { speed: 10 }),
    group = new SimulationGroup([simulate({}, { speed: 10 })]);
  for (const dt of [1 / 60, NaN, Infinity, -1, 1 / 60]) {
    car.advance(dt);
    group.advance(dt);
  }
  expect(finite(car)).toBe(true);
  expect(car.position.z).toBeWithin(0.2, 0.5);
});

it('saves a car that was only touched exactly', () => {
  const world = slab(3, 4),
    touched = simulate({}, { position: at(0, 0, 1), speed: 0.8 }, world);
  touched.drivetrain.selectGear(0);
  run(touched, 12);
  const copy = simulate({}, {}, world);
  copy.load(touched.save());
  for (const car of [touched, copy]) {
    car.body.velocity.set(3, 0, 12);
    run(car, 2);
  }
  expect(copy.body.position.toArray()).toEqual(touched.body.position.toArray());
});

it('puts an automatic gearbox into first gear when it takes over in neutral', () => {
  const car = simulate({ transmission: { mode: 'manual' } });
  expect(car.drivetrain.targetGear).toBe(0);
  car.configure(extendCarConfig(car.config, { transmission: { mode: 'automatic' } }));
  car.input.throttle = 1;
  run(car, 2);
  expect(car.forwardSpeed).toBeGreaterThan(3);
});
