import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { type AwdSystemName, awdSystems, type CarConfigInput, presets, resolveCarConfig } from '../src/index.js';
import type { CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

/** What a fourth review found, before 0.4.0. */
const CLUTCHES = ['rearBiased', 'fullyVariable', 'slipDriven', 'launchReady'] as const satisfies AwdSystemName[];

describe('stability control', () => {
  it.each(['wet', 'gravel', 'grass', 'snow', 'ice'])('does not pull the car into a slide on %s', (surface) => {
    const slide = (config: CarConfigInput, stabilityControl: boolean): number => {
      const car = simulate(
        { ...config, assists: { ...config.assists, stabilityControl } },
        { speed: 20 },
        new FlatWorld(0, surface),
      );
      let most = 0;
      Object.assign(car.input, { steer: 0.6, throttle: 0.3 });
      run(car, 3, () => {
        const side = new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion);
        most = Math.max(most, Math.abs(Math.atan2(car.body.velocity.dot(side), car.forwardSpeed)));
      });
      return (most * 180) / Math.PI;
    };
    for (const config of [presets.gt, presets.hotHatch, awdSystems.rearBiased])
      expect(slide(config, true)).toBeLessThan(slide(config, false) + 4);
  });
});

describe('light cars', () => {
  it('need no room for a beam that they do not have', () => {
    expect(() => resolveCarConfig({ chassis: { mass: 150 } })).not.toThrow();
    expect(() => resolveCarConfig({ chassis: { mass: 300 }, suspension: { rear: { type: 'solidAxle' } } })).toThrow(
      /beamMass/,
    );
  });
});

describe('a clutch between the axles', () => {
  const start = (...layers: CarConfigInput[]): CarSimulation => simulate(resolveCarConfig(...layers));

  it('carries on with the axle that is left', () => {
    for (const name of CLUTCHES)
      for (const broken of ['front', 'rear'] as const)
        for (const frontTorqueSplit of [0, 1]) {
          const car = start(awdSystems[name], { drivetrain: { frontTorqueSplit } });
          car.breakDifferential(broken);
          car.input.throttle = 1;
          run(car, 4);
          expect(car.forwardSpeed).toBeGreaterThan(8);
          expect(car.drivetrain.frontShare).toBe(broken === 'rear' ? 1 : 0);
        }
    const stranded = start(awdSystems.rearBiased);
    stranded.breakDifferential('center');
    stranded.breakDifferential('rear');
    stranded.input.throttle = 1;
    run(stranded, 2);
    expect(stranded.forwardSpeed).toBeLessThan(0.1);
  });

  it('starts over with a reset', () => {
    for (const name of CLUTCHES) {
      const [used, fresh] = [start(awdSystems[name]), start(awdSystems[name])];
      used.input.throttle = 1;
      run(used, 1.3);
      for (const car of [used, fresh]) {
        car.reset({ position: new Vector3(), quaternion: new Quaternion() });
        car.input.throttle = 1;
        run(car, 2);
      }
      expect(used.body.position.z).toBeCloseTo(fresh.body.position.z, 9);
    }
  });

  it('tells its share right after loading', () => {
    const [car, copy] = [start(awdSystems.rearBiased), start(awdSystems.rearBiased)];
    car.input.throttle = 1;
    run(car, 1);
    const save = JSON.parse(JSON.stringify(car.save())) as { drivetrain: Record<string, unknown> } & CarSave;
    copy.load(save);
    expect(copy.drivetrain.frontShare).toBe(car.drivetrain.frontShare);
    delete save.drivetrain['moved'];
    expect(() => copy.load(save)).not.toThrow();
  });
});
