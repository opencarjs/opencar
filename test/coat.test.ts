import { describe, expect, it } from 'bun:test';

import { Color, MeshStandardMaterial, ShaderLib, Vector3, type WebGLProgramParametersWithUniforms } from 'three';

import { Pieces } from '../src/extras/Pieces.js';
import { SkidMarks } from '../src/extras/SkidMarks.js';
import { Car, type CarConfigInput, type CarSave, FlatWorld, HeightWorld, presets, TireEffects } from '../src/index.js';
import { packCar, RemoteCar } from '../src/net/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { TireMesh } from '../src/view/wheelModel.js';
import { run, simulate, STEP } from './helpers.js';

const FRAME = 1 / 60;
/** Loose ground up to z = 40, and a road after that. */
const leaving = (ground: string): HeightWorld =>
  new HeightWorld(() => 0, { surface: (_, z) => (z < 40 ? ground : 'asphalt') });
const coatOf = (car: CarSimulation, wheel = 2) => car.wheels[wheel]!.tire.coat;
const cruise = (speed: number) => (car: CarSimulation) => {
  car.input.throttle = car.forwardSpeed < speed ? 0.4 : 0.03;
};
/** Drives on until the rear axle is there. */
const driveTo = (car: CarSimulation, z: number, speed: number): void => {
  const go = cruise(speed);
  run(car, 60, () => {
    go(car);
    return car.wheels[2].contactPoint.z >= z;
  });
};
/** Covers all tires as if the car came from there. */
const soil = (car: CarSimulation, of: string, amount = 0.8): void => {
  for (const { tire } of car.wheels) Object.assign(tire.coat, { of, amount });
};

describe('dirt and snow in the tread', () => {
  it('fills up on loose ground, and comes off on the road', () => {
    for (const ground of ['dirt', 'gravel', 'grass', 'snow']) {
      const car = simulate({}, { speed: 14 }, leaving(ground)),
        { sticks } = car.config.surfaces[ground]!;
      driveTo(car, 39, 14);
      const full = coatOf(car).amount;
      expect(coatOf(car)).toMatchObject({ of: ground, excess: 0, grip: 1 });
      expect(full).toBeWithin(0.75 * sticks!, sticks!);
      driveTo(car, 90, 14);
      expect(coatOf(car).amount).toBeWithin(0.2 * full, 0.7 * full);
      expect(coatOf(car).grip).toBeLessThan(1);
      driveTo(car, 500, 14);
      expect(coatOf(car)).toMatchObject({ amount: 0, excess: 0, grip: 1 });
    }
  });

  it('leaves tires alone that stay on the road', () => {
    for (const ground of ['asphalt', 'concrete', 'wet', 'ice']) {
      const car = simulate({}, { speed: 20 }, new FlatWorld(0, ground));
      car.input.throttle = 0.5;
      run(car, 3);
      expect(coatOf(car)).toEqual({ amount: 0, of: '', excess: 0, grip: 1 });
    }
  });

  it('is mud in the rain, which wet roads soon wash off', () => {
    const [dry, wet] = [0, 0.6].map((water) => {
      const car = simulate({}, { speed: 14 }, leaving('dirt'));
      car.emit('rain', { water });
      driveTo(car, 39, 14);
      const full = coatOf(car).amount;
      driveTo(car, 65, 14);
      return { full, left: coatOf(car).amount / full };
    }) as [{ full: number; left: number }, { full: number; left: number }];
    expect(wet.full).toBeGreaterThan(1.3 * dry.full);
    expect(wet.left).toBeLessThan(0.5 * dry.left);
  });

  it('flies off a wheel that spins, in the air as well', () => {
    const left = (spin: number): number => {
      const car = simulate({}, { position: new Vector3(0, 50, 0) });
      soil(car, 'dirt');
      run(car, 0.5, () => {
        car.wheels[2].spin = spin;
      });
      return coatOf(car).amount;
    };
    expect(left(0)).toBe(0.8);
    expect(left(100)).toBeLessThan(0.6);
  });

  it('melts if it is snow', () => {
    const waiting = (of: string): number => {
      const car = simulate();
      soil(car, of);
      run(car, 20);
      return coatOf(car).amount;
    };
    expect(waiting('dirt')).toBeCloseTo(0.8, 2);
    expect(waiting('snow')).toBeWithin(0.2, 0.6);
  });

  it('gives way to that of other ground', () => {
    const car = simulate({}, { speed: 10 }, new FlatWorld(0, 'gravel'));
    soil(car, 'snow');
    run(car, 0.1);
    expect(coatOf(car).of).toBe('snow');
    run(car, 8, () => cruise(10)(car));
    expect(coatOf(car).of).toBe('gravel');
    expect(coatOf(car).amount).toBeLessThan(0.36);
  });

  it('sticks as `surfaces` says, or as loose as the ground is', () => {
    const on = (mud: object): number => {
      const car = simulate({ surfaces: { mud } }, { speed: 10 }, new FlatWorld(0, 'mud'));
      run(car, 8, () => cruise(10)(car));
      return coatOf(car).amount;
    };
    expect(on({ looseness: 1 })).toBeWithin(0.6, 0.7);
    expect(on({ looseness: 1, sticks: 0 })).toBe(0);
    expect(on({ sticks: 1 })).toBeGreaterThan(0.9);
  });

  const stopping = (from: string | null, ground = 'asphalt', config: CarConfigInput = {}): number => {
    const car = simulate({ ...config, assists: { autoReverse: false } }, { speed: 22 }, new FlatWorld(0, ground));
    if (from) soil(car, from, car.config.surfaces[from]!.sticks);
    car.input.brake = 1;
    run(car, 20, () => car.forwardSpeed < 0.3);
    return car.body.position.z;
  };

  it('costs grip on the road, but not on the ground that it is from', () => {
    const clean = stopping(null);
    for (const from of ['dirt', 'grass', 'snow']) expect(stopping(from)).toBeWithin(1.08 * clean, 1.3 * clean);
    expect(stopping('dirt', 'dirt')).toBeCloseTo(stopping(null, 'dirt'), 1);
    const coat = { gripLoss: 0 };
    expect(stopping('snow', 'asphalt', { tires: { front: { coat }, rear: { coat } } })).toBeCloseTo(clean, 6);
  });

  it('is gone with new tires, and with the tire', () => {
    const car = simulate();
    soil(car, 'dirt');
    car.repairTires(0);
    expect(car.wheels.map(({ tire }) => tire.coat.amount)).toEqual([0, 0.8, 0.8, 0.8]);
    car.wheels[1].tire.bare = 1;
    car.blowTire(1);
    car.step(STEP);
    expect(coatOf(car, 2).amount).toBeGreaterThan(0.79);
  });

  it('is part of a save, and old saves load without it', () => {
    const car = simulate({}, { speed: 14 }, leaving('dirt'));
    driveTo(car, 50, 14);
    const save = JSON.parse(JSON.stringify(car.save())) as CarSave,
      other = simulate({}, {}, leaving('dirt'));
    other.load(save);
    expect(coatOf(other)).toEqual(coatOf(car));
    for (const each of [car, other]) {
      each.input.throttle = 0.2;
      run(each, 1);
    }
    expect(coatOf(other)).toEqual(coatOf(car));
    const old = JSON.parse(JSON.stringify(simulate().save())) as { wheels: { tire: Record<string, unknown> }[] };
    for (const { tire } of old.wheels) delete tire['coat'];
    other.load(old as unknown as CarSave);
    expect(coatOf(other)).toEqual({ amount: 0, of: '', excess: 0, grip: 1 });
  });

  it('gathers on remote cars by itself', () => {
    const car = simulate({}, { speed: 14 }, leaving('snow')),
      remote = new RemoteCar(),
      amounts: number[] = [];
    let clock = 0;
    for (const z of [39, 120]) {
      while (car.wheels[2].contactPoint.z < z) {
        cruise(14)(car);
        for (let i = 0; i < 12; i++) car.step(STEP);
        remote.receive(packCar(car, (clock += 1 / 20)));
        for (let i = 0; i < 3; i++) remote.update(FRAME);
      }
      amounts.push(coatOf(remote.simulation).amount);
      expect(Math.abs(amounts.at(-1)! - coatOf(car).amount)).toBeLessThan(0.15);
    }
    expect(coatOf(remote.simulation).of).toBe('snow');
    expect(amounts[1]).toBeLessThan(0.5 * amounts[0]!);
  });
});

describe('dirty tires on screen', () => {
  const create = (): TireMesh =>
    new TireMesh(new Car().config.tires.front, new MeshStandardMaterial({ color: '#141416' }));
  const shaderOf = ({ material }: TireMesh) => {
    const { fragmentShader, vertexShader } = ShaderLib.physical,
      shader = { uniforms: {} as Record<string, { value: unknown }>, fragmentShader, vertexShader };
    material.onBeforeCompile(shader as unknown as WebGLProgramParametersWithUniforms, undefined as never);
    return shader;
  };

  it('are painted by their own material, where three has the colour and the relief', () => {
    const { fragmentShader: shader } = shaderOf(create()),
      at = (text: string): number => shader.indexOf(text);
    expect(at('uniform float coat')).toBeGreaterThan(-1);
    expect(at('uniform float coat')).toBeLessThan(at('void main'));
    expect(at('#include <bumpmap_pars_fragment>')).toBeLessThan(at('void main'));
    expect(at('covered = ')).toBeGreaterThan(at('#include <color_fragment>'));
    expect(at('covered = ')).toBeLessThan(at('#include <lights_physical_fragment>'));
    // All tires share one program.
    expect(create().material.customProgramCacheKey()).toBe(create().material.customProgramCacheKey());
  });

  it('change without drawing their picture again', () => {
    const mesh = create(),
      { uniforms } = shaderOf(mesh),
      { version } = mesh.material.map!,
      relief = mesh.material.bumpScale;
    mesh.pose(0, 0, 0, 0);
    expect(uniforms['coat']!.value).toBe(0);
    mesh.cover(0.5, '#ffffff');
    mesh.pose(0, 0, 0, 0);
    expect(uniforms['coat']!.value).toBeWithin(0.5, 1);
    expect((uniforms['coatColor']!.value as Color).getHexString()).toBe('ffffff');
    expect(mesh.material.bumpScale).toBeLessThan(relief);
    expect(mesh.material.map!.version).toBe(version);
    // Other ground takes over as the wheel turns.
    mesh.cover(0.5, '#000000');
    mesh.pose(0, 0, 0, 1);
    expect((uniforms['coatColor']!.value as Color).r).toBeWithin(0.8, 0.99);
    for (let i = 0; i < 100; i++) mesh.pose(0, 0, 0, i);
    expect((uniforms['coatColor']!.value as Color).r).toBeLessThan(0.01);
    mesh.cover(0);
    mesh.pose(0, 0, 0, 100);
    expect(uniforms['coat']!.value).toBe(0);
  });

  it('leave tracks in the colour of what comes off, which fade away', () => {
    const car = new Car(presets.gt, { world: leaving('snow') }),
      effects = new TireEffects();
    effects.watch(car);
    car.reset({ position: new Vector3(0, 0, 15), speed: 14 });
    let bits = 0;
    for (let i = 0; i < 60 * 12; i++) {
      car.input.throttle = car.speed < 14 ? 0.3 : 0.03;
      car.update(FRAME);
      effects.update(FRAME);
      const { z } = car.position;
      if (z > 60 && z < 61) {
        const flying = effects.children.find((each) => each instanceof Pieces) as unknown as {
          bits: { age: number; life: number; position: Vector3 }[];
        };
        bits = flying.bits.filter(({ age, life, position }) => age < life && position.z > 45).length;
      }
    }
    expect(bits).toBeGreaterThan(5);
    const { geometry } = effects.children.find((each) => each instanceof SkidMarks)!,
      position = geometry.getAttribute('position'),
      tint = geometry.getAttribute('tint'),
      tracks: { z: number; white: number; strength: number }[] = [];
    for (let i = 0; i < geometry.drawRange.count / 1.5 && i < position.count; i++)
      if (tint.getW(i) > 0) tracks.push({ z: position.getZ(i), white: tint.getX(i), strength: tint.getW(i) });
    const strongest = (from: number, to: number): number =>
      Math.max(0, ...tracks.filter(({ z }) => z > from && z < to).map(({ strength }) => strength));
    const snow = new Color(car.config.surfaces['snow']!.color).r;
    for (const { z, white } of tracks) if (z > 45) expect(white).toBeCloseTo(snow, 2);
    expect(strongest(0, 36)).toBeLessThan(0.05);
    expect(strongest(45, 50)).toBeGreaterThan(0.3);
    expect(strongest(85, 90)).toBeWithin(0.03, 0.8 * strongest(45, 50));
    expect(strongest(150, 250)).toBe(0);
  });
});
