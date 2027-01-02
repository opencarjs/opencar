import { describe, expect, it } from 'bun:test';

import { Vector3 } from 'three';

import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { definePart } from '../src/parts/part.js';
import { type CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { run, simulate, STEP } from './helpers.js';

/** Forces have to move the whole car, though the physics gives its body only the mass that the springs carry. */
describe('the whole mass of the car', () => {
  /** Far above the ground, where nothing but air touches the car. */
  const fly = (car: CarSimulation, x: number, z: number): CarSimulation => {
    car.body.position.y += 50;
    car.body.velocity.set(x, 0, z);
    return car;
  };

  it('is what the air slows down, from ahead and from the side', () => {
    for (const preset of [presets.gt, presets.pickup])
      for (const [x, z] of [
        [0, 50],
        [30, 0],
      ] as const) {
        const car = fly(simulate(preset), x, z);
        car.step(STEP);
        const slower = Math.hypot(x, z) - Math.hypot(car.body.velocity.x, car.body.velocity.z);
        expect((slower / STEP) * car.config.chassis.mass).toBeCloseTo(car.air.drag, 0);
      }
  });

  it('is what a part pushes', () => {
    const rocket = definePart({
      name: 'rocket',
      create: (context) => ({
        step: () => context.applyForce(new Vector3(0, 0, 6000), new Vector3(0, 0.46, 0)),
      }),
    });
    const car = fly(new CarSimulation(resolveCarConfig(presets.pickup), new FlatWorld(), [rocket]), 0, 0);
    car.step(STEP);
    expect((car.body.velocity.z / STEP) * car.config.chassis.mass).toBeCloseTo(6000, -1);
  });
});

describe('weight that moves', () => {
  /** Load on the front axle in N: what its springs carry, plus its own weight. */
  const front = (car: CarSimulation): number => {
    let sum = 0;
    run(car, 0.5, () => {
      for (const w of car.wheels.slice(0, 2)) sum += ((w.suspensionForce + w.unsprung * 9.81) * STEP) / 0.5;
    });
    return sum;
  };
  const still: CarConfigInput = {
    aero: { dragArea: 0, sideArea: 0, floorArea: 0, downforceAreaFront: 0, downforceAreaRear: 0 },
    assists: { abs: false },
    transmission: { mode: 'manual' },
  };

  it('to the front while braking is that of the whole car', () => {
    for (const preset of [presets.gt, presets.muscle, presets.pickup]) {
      const car = simulate({ ...preset, ...still }, { speed: 45 }),
        { mass, centerOfMassHeight, wheelbase } = car.config.chassis;
      car.drivetrain.selectGear(0);
      run(car, 1.5);
      const before = front(car);
      car.input.brake = 0.6;
      run(car, 1.2);
      const speed = car.forwardSpeed,
        moved = front(car) - before,
        braking = (speed - car.forwardSpeed) / 0.5;
      expect(moved / ((mass * braking * centerOfMassHeight) / wheelbase), car.config.name).toBeWithin(0.92, 1.06);
    }
  });

  it('follows the height at which a part pushes', () => {
    const moved = (height: number): number => {
      const rocket = definePart({
        name: 'rocket',
        create: (context) => ({ step: () => context.applyForce(new Vector3(0, 0, 4000), new Vector3(0, height, 0)) }),
      });
      const car = new CarSimulation(resolveCarConfig(presets.pickup, still), new FlatWorld(), [rocket]);
      car.reset({ speed: 20 });
      car.drivetrain.selectGear(0);
      run(car, 1.5);
      return front(car);
    };
    expect(moved(1.5) - moved(0.5)).toBeCloseTo(4000 / resolveCarConfig(presets.pickup).chassis.wheelbase, -2);
  });
});

it('loads saves from when the center of mass was lower, without a jolt', () => {
  const car = simulate(presets.muscle, { speed: 20 }),
    { chassis } = car.config;
  run(car, 1);
  const save = JSON.parse(JSON.stringify(car.save())) as {
      state: { rain?: unknown };
      body: { position: number[] };
    } & CarSave,
    place = car.origin.clone(),
    { x, y, z } = place;
  // As 0.4.0 wrote it, on a level road and with a full tank.
  delete save.state.rain;
  save.body.position = [x, y + chassis.centerOfMassHeight, z + chassis.wheelbase * (chassis.frontWeight - 0.5)];
  car.load(save);
  expect(car.origin.distanceTo(place)).toBeLessThan(0.01);
  let bounce = 0;
  run(car, 0.5, () => void (bounce = Math.max(bounce, Math.abs(car.body.velocity.y))));
  expect(bounce).toBeLessThan(0.1);
});

describe('weight on the front axle', () => {
  const frontShare = (car: CarSimulation): number => {
    run(car, 3);
    const [a, b, c, d] = car.wheels.map((w) => w.load) as [number, number, number, number];
    return (a + b) / (a + b + c + d);
  };
  const beam: CarConfigInput = {
    chassis: { mass: 1000, frontWeight: 0.55 },
    tires: { front: { mass: 36 }, rear: { mass: 36 } },
    suspension: { rear: { type: 'leafSpring', beamMass: 327 } },
  };

  it('is what the config says, however heavy wheels and axles are', () => {
    for (const config of [...Object.values(presets), beam]) {
      const car = simulate(config);
      expect(frontShare(car), car.config.name).toBeCloseTo(car.config.chassis.frontWeight, 3);
    }
  });

  it('follows the fuel', () => {
    const car = simulate(presets.muscle),
      { chassis, fuel } = car.config;
    car.setFuel(0);
    const burnt = fuel.capacity * fuel.density,
      ofTank = 0.5 + fuel.tank[2] / chassis.wheelbase;
    expect(frontShare(car)).toBeCloseTo(
      (chassis.mass * chassis.frontWeight - burnt * ofTank) / (chassis.mass - burnt),
      3,
    );
  });

  it('cannot be less than what wheels and axles weigh', () => {
    expect(() => resolveCarConfig(beam, { chassis: { frontWeight: 0.62 } })).toThrow('chassis.frontWeight');
    expect(() => resolveCarConfig({ chassis: { frontWeight: 0.05 } })).toThrow('chassis.frontWeight');
  });
});

describe('deep water', () => {
  it('slows the car by its push, once, and lets floating wheels roll', () => {
    /** Roll without gear. Returns the force that slows the car, and that of the water. */
    const roll = (speed: number, water: number): { lost: number; push: number } => {
      const car = simulate({ transmission: { mode: 'manual' } }, { speed });
      car.drivetrain.selectGear(0);
      car.emit('rain', { water });
      run(car, 0.3);
      const before = car.forwardSpeed;
      let push = 0;
      run(car, 0.5, () => {
        for (const w of car.wheels) push += (w.wet.drag * STEP) / 0.5;
      });
      const lost = ((before - car.forwardSpeed) * car.config.chassis.mass) / 0.5;
      run(car, 1.5);
      const [wheel] = car.wheels;
      expect((wheel.spin * wheel.rollingRadius) / car.forwardSpeed).toBeCloseTo(1, 1);
      return { lost, push };
    };
    for (const [speed, water] of [
      [30, 2],
      [30, 10],
      [40, 5],
    ] as const) {
      const wet = roll(speed, water);
      expect((wet.lost - roll(speed, 0).lost) / wet.push).toBeWithin(0.85, 1.1);
    }
  });
});

describe('downforce', () => {
  it('goes away as the car turns sideways', () => {
    const press = (degrees: number): number => {
      const car = simulate({ aero: { downforceAreaFront: 1, downforceAreaRear: 1 } }, {}, new FlatWorld(0, 'ice')),
        angle = (degrees * Math.PI) / 180;
      car.body.velocity.set(50 * Math.sin(angle), 0, 50 * Math.cos(angle));
      car.step(STEP);
      return car.air.downforceFront + car.air.downforceRear;
    };
    expect(press(30) / press(0)).toBeCloseTo(0.75, 1);
    expect(press(90) / press(0)).toBeLessThan(0.01);
  });
});
