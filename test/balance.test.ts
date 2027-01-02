import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { SimulationGroup } from '../src/CarGroup.js';
import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { definePart } from '../src/parts/part.js';
import { type CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { RigidBody } from '../src/physics/RigidBody.js';
import { HeightWorld } from '../src/world/HeightWorld.js';
import { FlatWorld, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { run, simulate, STEP } from './helpers.js';

const noAir: CarConfigInput = {
  aero: { dragArea: 0, sideArea: 0, floorArea: 0, downforceAreaFront: 0, downforceAreaRear: 0 },
};

/** Forces have to move the whole car, though the physics gives its body only the mass that the springs carry. */
describe('the whole mass of the car', () => {
  /** Far above the ground, where nothing but air touches the car. */
  const fly = (car: CarSimulation, x: number, z: number): CarSimulation => {
    car.body.position.y += 50;
    car.body.velocity.set(x, 0, z);
    return car;
  };
  /** Velocity of the center of mass with the wheels counted. */
  const velocity = ({ body }: CarSimulation): Vector3 =>
    body.velocityAt(new Vector3(0, -body.drop, 0).applyQuaternion(body.quaternion).add(body.position), new Vector3());

  it('is what the air slows down, from ahead and from the side', () => {
    for (const preset of [presets.gt, presets.pickup])
      for (const [x, z] of [
        [0, 50],
        [30, 0],
      ] as const) {
        const car = fly(simulate(preset), x, z);
        car.step(STEP);
        const slower = Math.hypot(x, z) - Math.hypot(velocity(car).x, velocity(car).z);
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
    expect((velocity(car).z / STEP) * car.config.chassis.mass).toBeCloseTo(6000, 0);
  });

  it('is what the tires push around a bend, also while the car leans', () => {
    for (const preset of Object.values(presets)) {
      // With one sub-step, the forces of the tires are those of the whole step.
      const car = simulate({ ...preset, ...noAir, simulation: { tireSubsteps: 1 } }, { speed: 22 });
      car.input.steer = 0.2;
      run(car, 2);
      const from = velocity(car),
        pushed = new Vector3(),
        ahead = new Vector3(),
        left = new Vector3(),
        look = (): void => {
          ahead.set(0, 0, 1).applyQuaternion(car.body.quaternion).setY(0).normalize();
          left.set(1, 0, 0).applyQuaternion(car.body.quaternion).setY(0).normalize();
        };
      look();
      run(car, 0.5, () => {
        for (const { steerAngle, tire } of car.wheels) {
          const cos = Math.cos(steerAngle),
            sin = Math.sin(steerAngle);
          pushed.addScaledVector(ahead, (tire.forceX * cos - tire.forceY * sin) * STEP);
          pushed.addScaledVector(left, (tire.forceY * cos + tire.forceX * sin) * STEP);
        }
        look();
      });
      const moved = velocity(car).sub(from).setY(0).multiplyScalar(car.config.chassis.mass);
      const lean = new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion).y;
      expect(Math.abs(lean), car.config.name).toBeGreaterThan(0.008);
      expect(moved.length() / pushed.setY(0).length(), car.config.name).toBeWithin(0.98, 1.02);
    }
  });

  it('rolls down a hill', () => {
    const slope = Math.atan(0.15),
      free = { rollingResistance: 0 },
      car = simulate(
        { ...noAir, tires: { front: free, rear: free }, transmission: { mode: 'manual' } },
        { quaternion: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), slope) },
        new HeightWorld((_, z) => -0.15 * z),
      );
    car.drivetrain.selectGear(0);
    run(car, 1);
    const before = car.forwardSpeed;
    run(car, 2);
    expect((car.forwardSpeed - before) / 2 / (9.81 * Math.sin(slope))).toBeWithin(0.94, 1.005);
  });

  it('counts in a crash, whatever the car hits', () => {
    for (const weight of [100, 1380, 5000]) {
      const block = new RigidBody();
      block.mass = weight;
      block.inertia.setScalar(1e9);
      block.position.set(0, 50.5, 7);
      const world: VehicleWorld = {
        raycast(origin, direction, far, hit) {
          const distance = (block.position.z - origin.z) / direction.z;
          if (!(distance >= 0 && distance <= far)) return false;
          hit.distance = distance;
          hit.normal.set(0, 0, -1);
          hit.velocity.copy(block.velocity);
          hit.body = block;
          return true;
        },
      };
      const car = simulate(noAir, { position: new Vector3(0, 50, 0), speed: 15 }, world),
        { mass } = car.config.chassis;
      run(car, 0.6, () => block.integratePosition(STEP));
      expect(block.velocity.z).toBeGreaterThan(2);
      expect((mass * velocity(car).z + weight * block.velocity.z) / (mass * 15), `${weight} kg`).toBeWithin(
        0.995,
        1.005,
      );
    }
  });

  it('counts between two cars', () => {
    const heavy = fly(simulate({ ...presets.pickup, ...noAir }), 0, 15),
      light = fly(simulate(noAir, { position: new Vector3(0, 0, 7) }), 0, 0),
      group = new SimulationGroup([heavy, light]);
    for (let i = 0; i < 144; i++) group.step(STEP);
    expect(light.body.velocity.z).toBeGreaterThan(4);
    const sum = heavy.body.wholeMass * velocity(heavy).z + light.body.wholeMass * velocity(light).z;
    expect(sum / (heavy.body.wholeMass * 15)).toBeWithin(0.99, 1.01);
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
    ...noAir,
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
    // A little more, because the car also leans.
    const { wheelbase } = resolveCarConfig(presets.pickup).chassis;
    expect((moved(1.5) - moved(0.5)) / (4000 / wheelbase)).toBeWithin(0.97, 1.08);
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
    const extreme = [0.08, 0.92].map((frontWeight) => ({ chassis: { mass: 1000, frontWeight } }));
    for (const config of [...Object.values(presets), beam, ...extreme]) {
      const car = simulate(config);
      expect(frontShare(car), car.config.name).toBeCloseTo(car.config.chassis.frontWeight, 3);
      // Sound and vibration go by this.
      for (const w of car.wheels) expect(w.load / w.usualLoad).toBeWithin(0.9, 2.2);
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
