import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Vector3 } from 'three';

import {
  type AwdSystemName,
  awdSystems,
  type CarConfigInput,
  defaultCarConfig,
  extendCarConfig,
  parseCarConfig,
  presets,
  resolveCarConfig,
} from '../src/index.js';
import type { CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

const BARE = { assists: { tractionControl: false, stabilityControl: false } } as const;
const names = Object.keys(awdSystems) as AwdSystemName[];
const build = (layers: readonly CarConfigInput[], speed = 0): CarSimulation =>
  simulate(resolveCarConfig(...layers), { speed });
const sideways = (car: CarSimulation): number => {
  const side = new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion);
  return Math.abs(Math.atan2(car.body.velocity.dot(side), car.forwardSpeed)) * (180 / Math.PI);
};
const launch = (layers: readonly CarConfigInput[]): { time: number; front: number } => {
  const car = build(layers);
  let front = 0,
    steps = 0;
  car.input.throttle = 1;
  const time = run(car, 14, (t) => {
    if (t < 1.5) {
      front += car.drivetrain.frontShare;
      steps++;
    }
    return car.forwardSpeed > 27.8;
  });
  return { time, front: front / steps };
};

describe('all-wheel drive systems', () => {
  it('beat rear-wheel drive off the line, above all in the wet', () => {
    const wet = { ...BARE, surfaces: { asphalt: { grip: 0.6 } } };
    const two = launch([wet]).time;
    for (const name of names) {
      expect(launch([awdSystems[name]]).time).toBeLessThan(5.2);
      expect(launch([awdSystems[name], wet]).time).toBeLessThan(0.6 * two);
    }
  });

  it('share torque as their names say', () => {
    const front = Object.fromEntries(names.map((name) => [name, launch([awdSystems[name]]).front]));
    expect(front['torqueSensing']).toBeWithin(0.3, 0.5);
    expect(front['balanced']).toBeWithin(0.38, 0.5);
    expect(front['launchReady']).toBeWithin(0.25, 0.5);
    expect(front['fullyVariable']).toBeWithin(0.2, 0.5);
    expect(front['slipDriven']!).toBeLessThan(0.25);
    expect(front['rearBiased']!).toBeGreaterThan(front['slipDriven']! + 0.1);
  });

  it('send more to the front once the rear spins', () => {
    const grip = { ...BARE, surfaces: { asphalt: { grip: 0.35 } } };
    expect(launch([awdSystems.slipDriven, grip]).front).toBeGreaterThan(launch([awdSystems.slipDriven]).front + 0.08);
  });

  it('give the front less when nothing slips, if they can', () => {
    const cruising = (name: AwdSystemName): number => {
      const car = build([awdSystems[name]], 25);
      car.input.throttle = 0.5;
      run(car, 1.5);
      return car.drivetrain.frontShare;
    };
    expect(cruising('fullyVariable')).toBeLessThan(0.2);
    expect(cruising('balanced')).toBeGreaterThan(0.35);
  });

  it('let go of the front under braking', () => {
    const car = build([awdSystems.rearBiased], 15);
    car.input.throttle = 1;
    run(car, 0.6);
    expect(car.drivetrain.frontShare).toBeGreaterThan(0.15);
    car.input.throttle = 0;
    car.input.brake = 1;
    run(car, 0.3);
    const [fl, , rl] = car.wheels;
    expect(car.drivetrain.isDriven(fl) && car.drivetrain.isDriven(rl)).toBe(true);
    expect((car.save()['drivetrain'] as { centerTorque: number }).centerTorque).toBeLessThan(1);
  });

  it('drive on with the rear when the clutch or the front breaks', () => {
    for (const broken of ['center', 'front'] as const) {
      const car = build([awdSystems.rearBiased]);
      car.breakDifferential(broken);
      car.input.throttle = 0.5;
      run(car, 3);
      expect(car.forwardSpeed).toBeGreaterThan(5);
      expect(car.drivetrain.frontShare).toBe(0);
      expect(car.drivetrain.isDriven(car.wheels[0])).toBe(false);
    }
  });

  it('can drive the front first', () => {
    const car = build([awdSystems.rearBiased, { drivetrain: { frontTorqueSplit: 1 } }]);
    car.input.throttle = 1;
    run(car, 1);
    expect(car.drivetrain.frontShare).toBeWithin(0.3, 0.9);
  });

  it('continue exactly from a save, and load older ones', () => {
    const config = resolveCarConfig(awdSystems.slipDriven),
      [car, copy] = [simulate(config), simulate(config)];
    car.input.throttle = 1;
    run(car, 0.8);
    const save = JSON.parse(JSON.stringify(car.save())) as { drivetrain: Record<string, unknown> } & CarSave;
    copy.load(save);
    for (const each of [car, copy]) {
      each.input.throttle = 1;
      run(each, 2);
    }
    expect(copy.body.position.toArray()).toEqual(car.body.position.toArray());
    delete save.drivetrain['centerTorque'];
    expect(() => copy.load(save)).not.toThrow();
  });

  it('do not fight tires of different sizes', () => {
    const lost = (radius: number): number => {
      const car = build(
        [{ drivetrain: { layout: 'awd', centerDifferential: { type: 'locked' } }, tires: { rear: { radius } } }],
        20,
      );
      car.drivetrain.selectGear(0);
      run(car, 3);
      return 20 - car.forwardSpeed;
    };
    expect(lost(0.37)).toBeLessThan(1.25 * lost(0.33));
  });
});

describe('the position of the engine', () => {
  it('sets weight and inertia for the layout, under what the same layer says', () => {
    const weight = (...layers: CarConfigInput[]): number => resolveCarConfig(...layers).chassis.frontWeight;
    expect(weight({ engine: { position: 'middle' } })).toBe(0.43);
    expect(weight({ engine: { position: 'rear' } })).toBeLessThan(0.43);
    expect(weight({ engine: { position: 'front' }, drivetrain: { layout: 'fwd' } })).toBe(0.61);
    expect(weight({ drivetrain: { layout: 'fwd' } }, { engine: { position: 'front' } })).toBe(0.61);
    expect(weight({ engine: { position: 'middle' }, chassis: { frontWeight: 0.47 } })).toBe(0.47);
    // Cars that do not mention it keep theirs.
    expect(weight(presets.muscle)).toBe(0.55);
  });

  it('goes back to the default car and through JSON', () => {
    const middle = resolveCarConfig({ engine: { position: 'middle' } });
    expect(extendCarConfig(middle, { engine: { position: 'front' } })).toEqual(defaultCarConfig);
    expect(parseCarConfig(JSON.parse(JSON.stringify(middle)))).toEqual(middle);
    expect(() => parseCarConfig({ engine: { position: 'back' } })).toThrow(/engine\.position/);
  });

  it('keeps every combination in line with the driver aids on', () => {
    for (const layout of ['rwd', 'fwd', 'awd'] as const)
      for (const position of ['front', 'middle', 'rear'] as const) {
        const car = build([{ drivetrain: { layout }, engine: { position } }], 28);
        car.input.steer = 0.5;
        car.input.throttle = 0.4;
        run(car, 1.2);
        car.input.throttle = 1;
        let most = 0;
        run(car, 1.5, () => void (most = Math.max(most, sideways(car))));
        expect(most).toBeLessThan(10);
      }
  });

  it('decides which crash harms the engine', () => {
    const crash = (position: 'front' | 'rear', way: 1 | -1): number => {
      const wall = new Mesh(new BoxGeometry(40, 4, 2));
      wall.position.set(0, 2, 14 * way);
      const world = new MeshWorld(new Group().add(new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2)), wall)),
        car = simulate({ engine: { position }, mechanicalDamage: { engine: true } }, { speed: 30 * way }, world);
      // In reverse, the engine would break from too many revs.
      car.drivetrain.selectGear(0);
      run(car, 1);
      return car.drivetrain.health;
    };
    expect(crash('front', 1)).toBeLessThan(1);
    expect(crash('front', -1)).toBe(1);
    expect(crash('rear', -1)).toBeLessThan(1);
    expect(crash('rear', 1)).toBe(1);
  });
});

describe('brake balance', () => {
  it('moves torque between the axles and keeps the sum', () => {
    const torques = (balance?: number): number[] => {
      const car = build([balance === undefined ? {} : { brakes: { balance } }], 20);
      return [car.wheels[0].maxBrakeTorque, car.wheels[2].maxBrakeTorque];
    };
    const { front, rear } = defaultCarConfig.brakes;
    expect(torques()).toEqual([front.maxTorque, rear.maxTorque]);
    const [f, r] = torques(0.5);
    expect(f).toBe(r);
    expect(f! + r!).toBe(front.maxTorque + rear.maxTorque);
  });

  it('locks the axle with too much of it first, and changes while driving', () => {
    const locked = (balance: number): string => {
      const car = build([{ ...BARE, assists: { ...BARE.assists, abs: false } }], 30);
      car.configure(extendCarConfig(car.config, { brakes: { balance } }));
      car.input.brake = 0.75;
      let first = 'none';
      run(car, 2, () => {
        const [fl, , rl] = car.wheels;
        if (fl.spin < 1) first = 'front';
        else if (rl.spin < 1) first = 'rear';
        return first !== 'none';
      });
      return first;
    };
    expect(locked(0.85)).toBe('front');
    expect(locked(0.35)).toBe('rear');
  });
});
