import { describe, expect, it } from 'bun:test';

import { Mesh, type MeshStandardMaterial } from 'three';

import { unpack } from '../examples/playground/share.js';
import { Car } from '../src/Car.js';
import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { activeAero } from '../src/parts/activeAero.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { run, simulate, STEP } from './helpers.js';

/** What a fifth review found, before the first release with rain and body styles. */
describe('links', () => {
  const encode = (data: unknown): string => btoa(JSON.stringify(data));

  it('leave out changes that do not go together with the car they are for', () => {
    // Lower than the pickup is off the ground. The default car could be that low.
    const low = { chassis: { height: 0.25 } };
    expect(unpack(encode({ car: 'pickup', tuning: low }))?.tuning).toEqual({});
    expect(unpack(encode({ car: 'gt', tuning: low }))?.tuning).toEqual(low);
    // And the other way round: below the idle speed of the default car, but not of this one.
    const lazy = { transmission: { launchRpm: 800 } };
    expect(unpack(encode({ car: 'muscle', tuning: lazy }))?.tuning).toEqual(lazy);
  });
});

describe('body styles', () => {
  it('drive exactly the same, also with a wing', () => {
    const drive = (body: NonNullable<CarConfigInput['visuals']>['body']): readonly number[] => {
      const car = new CarSimulation(resolveCarConfig({ visuals: { body } }), new FlatWorld(), [activeAero()]);
      car.reset({ speed: 50 });
      car.input.throttle = 1;
      run(car, 1);
      car.input.brake = 1;
      car.input.steer = 0.1;
      run(car, 1);
      return [...car.body.position.toArray(), ...car.body.velocity.toArray(), car.wheels[2].load];
    };
    const coupe = drive('coupe');
    for (const body of ['hatchback', 'muscle', 'rally', 'pickup'] as const) expect(drive(body), body).toEqual(coupe);
  });
});

describe('rain', () => {
  it('shows in the temperature of the road', () => {
    const car = simulate({ simulation: { roadTemperature: 50, ambientTemperature: 15 } }, { speed: 10 });
    expect(car.temperatures.road).toEqual([50, 50, 50, 50]);
    car.emit('rain', { water: 1 });
    run(car, 0.1);
    expect(car.temperatures.road).toEqual([15, 15, 15, 15]);
    expect(car.wheels[0].roadTemperature).toBe(15);
  });

  it('does not reach wheels in the air', () => {
    const car = simulate({}, { speed: 20 });
    car.emit('rain', { water: 3 });
    run(car, 0.2);
    expect(car.wheels[0].wet.drag).toBeGreaterThan(50);
    car.body.position.y += 0.2;
    car.body.velocity.y = 1;
    let floated = 0;
    car.on('aquaplaning', () => floated++);
    let flying = 0;
    run(car, 0.15, () => {
      flying = car.wheels.some((w) => w.load > 0) ? 0 : flying + 1;
      // It notices one step later.
      if (flying < 2) return;
      for (const w of car.wheels) expect(w.waterDepth + w.wet.drag + w.wet.floating).toBe(0);
    });
    expect(flying).toBeGreaterThan(20);
    expect(floated).toBe(0);
  });

  it('cannot throw a very light car about', () => {
    const tire = { mass: 2, radius: 0.3, rimRadius: 0.2, width: 0.3 },
      // To match its weight. With those of a real car it would not even stand still in the dry.
      strut = { springRate: 1800, bumpDamping: 110, reboundDamping: 180, antiRollBar: 500, bumpStopRate: 8000 },
      car = new CarSimulation(
        resolveCarConfig({
          chassis: { mass: 60 },
          simulation: { rate: 80 },
          tires: { front: tire, rear: tire },
          suspension: { front: strut, rear: strut },
        }),
        new FlatWorld(),
      );
    car.reset({ speed: 60 });
    car.emit('rain', { water: 100, puddles: 300 });
    let before = Infinity;
    for (let i = 0; i < 240; i++) {
      car.step(1 / 80);
      const speed = car.body.velocity.length();
      expect(speed).toBeLessThan(Math.min(61, before + 2));
      before = speed;
    }
  });
});

describe('a bumper on the road', () => {
  it('keeps its number plate when its car is repainted, and frees it with itself', () => {
    const car = new Car({ visuals: { body: 'pickup' } });
    car.update(STEP);
    const plateOf = (root: { traverse: Mesh['traverse'] }): MeshStandardMaterial => {
      let found: MeshStandardMaterial | undefined;
      root.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        const material = object.material as MeshStandardMaterial;
        if (material.map) found = material;
      });
      return found!;
    };
    const piece = plateOf(car.view.copyPiece('rearBumper')!),
      own = plateOf(car.view.bodywork);
    expect(piece.map).not.toBe(own.map);
    let freed = 0;
    piece.map!.addEventListener('dispose', () => freed++);
    car.configure({ visuals: { paint: '#123456' } });
    expect(freed).toBe(0);
    piece.dispose();
    expect(freed).toBe(1);
    car.dispose();
  });
});
