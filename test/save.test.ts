import { describe, expect, it } from 'bun:test';

import { BoxGeometry, type BufferGeometry, Group, Mesh, PlaneGeometry, Vector3 } from 'three';

import { Car } from '../src/Car.js';
import { CarGroup } from '../src/CarGroup.js';
import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { activeAero } from '../src/parts/activeAero.js';
import { popUpLights } from '../src/parts/popUpLights.js';
import { type CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { Rewind } from '../src/Rewind.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const DAMAGE: CarConfigInput = {
  tireDamage: { flatSpots: true, wear: true, blowouts: true },
  mechanicalDamage: { leaks: true, engine: true, gears: true, clutch: true, differentials: true, rate: 3 },
  fuel: { consumption: true, rate: 20 },
};
const walled = (): VehicleWorld => {
  const wall = new Mesh(new BoxGeometry(20, 4, 2)),
    level = new Group().add(new Mesh(new PlaneGeometry(800, 800).rotateX(-Math.PI / 2)), wall);
  wall.position.set(1.2, 2, 30);
  level.updateMatrixWorld(true);
  return new MeshWorld(level);
};
const dents = (car: CarSimulation): number => car.softBody!.maxDamage;
const json = (save: CarSave): CarSave => JSON.parse(JSON.stringify(save)) as CarSave;
const build = (config: CarConfigInput, world: VehicleWorld): CarSimulation =>
  new CarSimulation(resolveCarConfig(config, DAMAGE), world, [activeAero(), ...popUpLights()]);
const drive = (car: CarSimulation, from: number, seconds: number, steer = 0.4): void => {
  for (let i = 0; i < seconds * 60; i++) {
    const t = from + i / 60;
    Object.assign(car.input, {
      throttle: t % 5 < 3.5 ? 1 : 0,
      brake: t % 5 > 4 ? 0.8 : 0,
      steer: Math.sin(t * 1.3) * steer,
      handbrake: t % 7 > 6.5 ? 1 : 0,
    });
    // Uneven frames, so that a part of a step is always left over.
    car.advance(i % 2 ? 0.0151 : 0.0177);
  }
};

describe('save and load', () => {
  const places: Record<
    string,
    [CarConfigInput, () => VehicleWorld, seconds: number, prepare?: (car: CarSimulation) => void]
  > = {
    'on the road': [{}, () => new FlatWorld(), 6],
    'in an all-wheel drive on gravel': [presets.rally, () => new FlatWorld(0, 'gravel'), 7],
    'in the middle of a crash': [{}, walled, 0],
    'long after a crash': [{}, walled, 8],
    'with everything broken': [
      presets.muscle,
      () => new FlatWorld(),
      3,
      (car) => {
        car.blowTire(1);
        car.leak('coolant');
        car.leak('fuel');
        car.damageEngine(0.5);
        car.breakGear(3);
        car.wearClutch(0.7);
        car.wearTires(0.5);
        car.setFuel(4);
        for (const command of [
          'wing.break',
          'popUpLeft.break',
          'indicators.left',
          'headlights.high',
          'rainLight.on',
        ] as const)
          car.send(command);
        car.emit('wind', { velocity: [9, 0, 3], gusts: 0.5 });
        car.emit('draft', { strength: 0.4 });
      },
    ],
  };
  for (const [name, [config, world, seconds, prepare]] of Object.entries(places))
    it(`drives on exactly the same ${name}`, () => {
      const steer = world === walled ? 0.02 : 0.4,
        original = build(config, world());
      prepare?.(original);
      let time = seconds;
      drive(original, 0, seconds, steer);
      // Zero stands for the moment after the first dent.
      if (seconds === 0) for (; dents(original) < 0.06; time += 0.05) drive(original, time, 0.05, steer);
      if (world === walled) expect(original.softBody!.maxDamage).toBeGreaterThan(0.05);
      const save = json(original.save()),
        copy = build(config, world());
      // Somewhere else, and in another state.
      drive(copy, 3, 2);
      copy.load(save);
      expect(json(copy.save())).toEqual(json(original.save()));
      expect(copy.position.toArray()).toEqual(original.position.toArray());
      for (const car of [original, copy]) drive(car, time, 6, steer);
      expect(json(copy.save())).toEqual(json(original.save()));
      expect(copy.body.position.toArray()).toEqual(original.body.position.toArray());
      expect(copy.body.mass).toBe(original.body.mass);
    });

  it('tells listeners, and shows in the state', () => {
    const car = simulate(),
      fresh = car.save(),
      heard: string[] = [];
    car.blowTire(0);
    car.onAny(({ name }) => heard.push(name));
    let tires = '';
    car.state.subscribe(
      (s) => s.tires,
      (t) => (tires = t.join(' ')),
    );
    car.load(fresh);
    expect(heard).toEqual(['load']);
    expect(tires).toBe('intact intact intact intact');
    expect(car.wheels[0]!.tire.pressure).toBe(1);
  });

  it('changes nothing if the save does not fit', () => {
    const car = simulate({}, { speed: 20 });
    run(car, 1);
    const before = car.save(),
      broken = (change: (save: Record<string, object>) => void): CarSave => {
        const save = json(car.save()) as unknown as Record<string, object>;
        change(save);
        return save as unknown as CarSave;
      };
    const cases: [CarSave, string][] = [
      [broken((s) => Object.assign(s, { format: 99 })), 'format 99'],
      [broken((s) => Object.assign(s, { drivetrain: null })), 'drivetrain'],
      [broken((s) => Object.assign(s['body']!, { position: [0, null, 1] })), 'body.position'],
      [broken((s) => Object.assign(s['state']!, { tires: ['intact'] })), 'state.tires'],
      [broken((s) => Object.assign(s, { wheels: [] })), 'wheels'],
      [null as unknown as CarSave, 'the save'],
    ];
    for (const [save, message] of cases) {
      expect(() => car.load(save)).toThrow(message);
      expect(car.save()).toEqual(before);
    }
    const coarse = simulate({ softBody: { resolution: [3, 3, 5] } });
    const bent = build({}, walled());
    drive(bent, 0, 4, 0.02);
    expect(() => coarse.load(bent.save())).toThrow('softBody');
  });

  it('fits cars with other parts', () => {
    const plain = simulate(),
      fitted = build({}, new FlatWorld());
    fitted.send('wing.break');
    plain.load(fitted.save());
    expect(plain.state.getState().parts).toEqual({});
    fitted.load(simulate().save());
    expect(fitted.state.getState().parts).toMatchObject({ wing: 'broken' });
  });

  it('makes a car look the way it did, tires and all', () => {
    const car = new Car({ tireDamage: { flatSpots: true } });
    const shape = (): number[] => {
      const all: number[] = [];
      car.render(0);
      car.updateMatrixWorld(true);
      car.traverse((object) => {
        if (!(object instanceof Mesh) || !object.visible) return;
        const { array } = (object.geometry as BufferGeometry).getAttribute('position');
        let sum = 0;
        for (let i = 0; i < array.length; i++) sum += Math.abs(array[i]!) * ((i % 7) + 1);
        all.push(Math.round(sum * 100) / 100);
      });
      return all;
    };
    for (let i = 0; i < 30; i++) car.update(1 / 60);
    const save = car.save(),
      whole = shape();
    car.blowTire(0);
    car.simulation.wheels[1]!.tire.flatSpots.grind(0, 0.01);
    for (let i = 0; i < 1800; i++) {
      car.input.throttle = 0.5;
      car.update(1 / 60);
    }
    expect(shape()).not.toEqual(whole);
    car.load(save);
    const again = shape();
    expect(again.length).toBe(whole.length);
    for (const [i, sum] of again.entries()) expect(sum / whole[i]!).toBeCloseTo(1, 4);
    car.dispose();
  });

  it('moves the model of a car along', () => {
    const car = new Car();
    car.reset({ position: new Vector3(5, 0, 7) });
    const save = car.save();
    car.reset({ position: new Vector3() });
    car.load(save);
    expect(car.position.x).toBeCloseTo(5, 6);
    car.dispose();
  });
});

describe('rewind', () => {
  it('goes back the way the car came, smoothly', () => {
    const car = simulate({}, { speed: 20 }),
      rewind = new Rewind(car),
      track: number[] = [];
    car.input.throttle = 1;
    for (let i = 0; i < 180; i++) {
      car.advance(1 / 60);
      rewind.record(1 / 60);
      track.push(car.position.z);
    }
    for (let i = 178; i >= 10; i--) {
      expect(rewind.back(1 / 60)).toBe(true);
      expect(Math.abs(car.position.z - track[i]!)).toBeLessThan(0.06);
    }
    // And on from there.
    const { z } = car.position;
    car.advance(1 / 60);
    expect(car.position.z - z).toBeWithin(0.2, 0.5);
  });

  it('undoes damage, for all cars together', () => {
    const cars = [new Car({}, { world: walled() }), new Car()] as const,
      group = new CarGroup(cars),
      rewind = new Rewind(cars);
    cars[0].reset({ speed: 20 });
    cars[1].reset({ position: new Vector3(20, 0, 0), speed: 10 });
    for (let i = 0; i < 150; i++) {
      group.update(1 / 60);
      rewind.record(1 / 60);
    }
    expect(cars[0].simulation.softBody!.maxDamage).toBeGreaterThan(0.1);
    const { z } = cars[1].position;
    rewind.back(2);
    expect(cars[0].simulation.softBody!.maxDamage).toBe(0);
    expect(cars[1].simulation.position.z).toBeLessThan(z - 10);
    for (const car of cars) car.dispose();
  });

  it('reaches back as far as it was told, and no further', () => {
    const car = simulate(),
      rewind = new Rewind(car, { seconds: 2 });
    expect(rewind.back(1)).toBe(false);
    for (let i = 0; i < 300; i++) rewind.record(1 / 60);
    expect(rewind.available).toBeWithin(1.9, 2.1);
    expect(rewind.back(10)).toBe(true);
    expect(rewind.available).toBe(0);
    expect(rewind.back(1)).toBe(false);
    for (let i = 0; i < 60; i++) rewind.record(1 / 60);
    rewind.clear();
    expect(rewind.back(1)).toBe(false);
  });
});
