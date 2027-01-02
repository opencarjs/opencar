import { describe, expect, it } from 'bun:test';

import { MeshStandardMaterial } from 'three';

import { AT, nothing, slideOf, type Thrown, thrownBy } from '../src/extras/slides.js';
import { TireEffects } from '../src/extras/TireEffects.js';
import { Car, type CarConfigInput, FlatWorld, resolveCarConfig } from '../src/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { TireMesh } from '../src/view/wheelModel.js';
import { run, simulate } from './helpers.js';

const WEAR: CarConfigInput = { tireDamage: { wear: true } };
const stopping = (ground: string, wear: number): number => {
  const car = simulate({ assists: { autoReverse: false } }, { speed: 22 }, new FlatWorld(0, ground));
  car.wearTires(wear);
  car.input.brake = 1;
  run(car, 40, () => car.forwardSpeed < 0.3);
  return car.body.position.z;
};

describe('tread', () => {
  const donuts = (config: CarConfigInput, seconds = 15): CarSimulation => {
    const car = simulate({ ...config, assists: { tractionControl: false } });
    Object.assign(car.input, { throttle: 1, steer: 1 });
    run(car, seconds);
    return car;
  };

  it('wears off where tires slide, but only if turned on', () => {
    const car = donuts(WEAR);
    expect(car.wheels[2].tire.wear).toBeGreaterThan(0.01);
    expect(car.wheels[2].tire.wear).toBeGreaterThan(2 * car.wheels[1].tire.wear);
    expect(donuts({}).wheels[2].tire.wear).toBe(0);
    expect(donuts({ tireDamage: { wear: true, rate: 0 } }).wheels[2].tire.wear).toBe(0);
  });

  it('hardly wears when cruising', () => {
    const car = simulate(WEAR, { speed: 25 });
    car.input.throttle = 0.15;
    run(car, 60);
    expect(car.wheels[2].tire.wear).toBeLessThan(0.002);
  });

  it('wears more on the edge that a corner presses down', () => {
    const car = simulate({ ...WEAR, suspension: { front: { camber: 0 } } }, { speed: 20 });
    Object.assign(car.input, { throttle: 0.4, steer: 0.6 });
    run(car, 15);
    // Turning right leans on the left tires, and on their outer edges.
    const [inner, middle, outer] = car.wheels[0].tire.tread;
    expect(outer).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(inner);
  });

  it('wears on the inner edge with a lot of negative camber', () => {
    const car = simulate({ ...WEAR, suspension: { rear: { camber: -8 } }, assists: { tractionControl: false } });
    car.input.throttle = 1;
    run(car, 4);
    for (const i of [2, 3]) {
      const [inner, , outer] = car.wheels[i]!.tire.tread;
      expect(inner).toBeGreaterThan(outer * 1.3);
    }
  });

  it('is missed most on wet ground', () => {
    const longer = (ground: string): number => stopping(ground, 0.8) / stopping(ground, 0);
    expect(longer('asphalt')).toBeLessThan(1.3);
    expect(longer('wet')).toBeGreaterThan(1.8);
    expect(longer('snow')).toBeGreaterThan(1.5);
    expect(stopping('wet', 0.4)).toBeLessThan(stopping('wet', 0) * 1.3);
  });
});

describe('bald tires', () => {
  it('are reported once, until new ones are fitted', () => {
    const car = simulate(),
      seen: number[] = [];
    car.on('bald', ({ wheel }) => seen.push(wheel));
    car.wearTires(0.5);
    run(car, 0.1);
    expect(car.state.getState().baldTires).toEqual([]);
    car.wearTires(0.85, 3, 0);
    run(car, 0.1);
    expect(car.state.getState().baldTires).toEqual([0, 3]);
    car.repairTires(0);
    run(car, 0.1);
    expect(car.state.getState().baldTires).toEqual([3]);
    car.repair();
    run(car, 0.1);
    expect(car.state.getState().baldTires).toEqual([]);
    expect(seen).toEqual([0, 3]);
  });

  it('never get newer by wearing them', () => {
    const car = simulate();
    car.wearTires(0.6);
    car.wearTires(0.2);
    for (const w of car.wheels) expect(w.tire.wear).toBeCloseTo(0.6, 9);
  });

  it('burst once an edge is worn through', () => {
    const car = simulate({ tireDamage: { blowouts: true } });
    car.wheels[1].tire.tread[0] = 1;
    run(car, 0.1);
    expect(car.state.getState().tires).toEqual(['intact', 'blown', 'intact', 'intact']);
  });
});

describe('burst tires', () => {
  it('come off after a while, and leave the wheel on its rim', () => {
    const car = simulate({}, { speed: 25 }),
      lost: number[] = [];
    car.on('tireLost', ({ wheel }) => lost.push(wheel));
    car.blowTire(0);
    run(car, 3);
    expect(lost).toEqual([]);
    const sunk = car.wheels[0].compression;
    run(car, 30, () => lost.length > 0);
    run(car, 1);
    expect(lost).toEqual([0]);
    expect(car.state.getState().tires[0]).toBe('gone');
    const wheel = car.wheels[0];
    expect(wheel.rollingRadius).toBeCloseTo(wheel.tireConfig.rimRadius, 1);
    expect(wheel.grounded).toBe(true);
    expect(wheel.load).toBeGreaterThan(500);
    // It rolls on the smaller radius instead of sliding along.
    expect(wheel.spin * wheel.rollingRadius).toBeCloseTo(car.forwardSpeed, 0);
    expect(sunk).toBeLessThan(0.1);
  });

  it('stay on if told to, and while the car stands still', () => {
    const on = simulate({ tires: { front: { blowout: { staysOnFor: 0 } } } }, { speed: 30 });
    on.blowTire(0);
    on.input.throttle = 0.5;
    run(on, 20);
    expect(on.state.getState().tires[0]).toBe('blown');
    const parked = simulate();
    parked.blowTire(0);
    run(parked, 20);
    expect(parked.wheels[0].tire.shredded).toBeLessThan(0.05);
  });

  it('are replaced on the move without a jolt, even from the bare rim', () => {
    const car = simulate({}, { speed: 20 });
    car.blowTire(2);
    car.wheels[2].tire.shredded = 1;
    run(car, 1);
    expect(car.wheels[2].tire.bare).toBe(1);
    car.repairTires(2);
    let hardest = 0;
    run(car, 1, () => void (hardest = Math.max(hardest, car.wheels[2].load)));
    expect(hardest).toBeLessThan(2 * car.wheels[2].staticLoad);
    expect(car.wheels[2].tire.bare).toBe(0);
    expect(car.state.getState().tires[2]).toBe('intact');
  });
});

describe('worn tires on screen', () => {
  const tire = resolveCarConfig().tires.front;
  const lowestGroove = (mesh: TireMesh): number => {
    const p = mesh.geometry.getAttribute('position');
    let least = Infinity;
    for (let i = 0; i < p.count; i++)
      if (Math.abs(p.getX(i)) < tire.width * 0.3) least = Math.min(least, Math.hypot(p.getY(i), p.getZ(i)));
    return tire.radius - least;
  };
  const picture = (mesh: TireMesh): number[] => Array.from((mesh.material.map!.image as { data: Uint8Array }).data);
  /** How much the brightness of the tread varies. */
  const contrast = (mesh: TireMesh): number => {
    const red = picture(mesh).filter((_, i) => i % 4 === 0),
      tread = red.slice(red.length * 0.25, red.length * 0.75);
    const mean = tread.reduce((a, b) => a + b, 0) / tread.length;
    return Math.sqrt(tread.reduce((a, b) => a + (b - mean) ** 2, 0) / tread.length) / mean;
  };
  const create = (wear: number): TireMesh => {
    const mesh = new TireMesh(tire, new MeshStandardMaterial({ color: '#141416' }));
    mesh.wearTo([wear, wear, wear], false);
    mesh.pose(0, 0, 0, 0);
    return mesh;
  };

  it('lose their grooves and pattern, and show cords in the end', () => {
    expect(lowestGroove(create(0))).toBeGreaterThan(0.007);
    expect(lowestGroove(create(0.4))).toBeCloseTo(0.004, 3);
    expect(lowestGroove(create(0.8))).toBeLessThan(1e-4);
    expect(contrast(create(0.8))).toBeLessThan(contrast(create(0)) / 2);
    const brightest = (wear: number): number => Math.max(...picture(create(wear)).filter((_, i) => i % 4 < 3));
    expect(brightest(0.95)).toBeGreaterThan(brightest(0.8) * 1.5);
  });

  it('only redraw when they have changed', () => {
    const mesh = create(0.4),
      { version } = mesh.material.map!;
    for (let i = 0; i < 20; i++) {
      mesh.wearTo([0.4001, 0.4, 0.4], false);
      mesh.pose(0, 0, 0, 0);
    }
    expect(mesh.material.map!.version).toBe(version);
  });

  it('smear their pattern when they turn too fast to see it', () => {
    const mesh = create(0),
      sharp = mesh.material.map;
    mesh.pose(0, 0, 0, 0.3);
    expect(mesh.material.map).not.toBe(sharp);
    mesh.pose(0, 0, 0, 0.301);
    expect(mesh.material.map).toBe(sharp);
  });

  it('disappear from the wheel when they come off, and return with a new one', () => {
    const car = new Car();
    const shown = (): number => {
      let count = 0;
      car.view.traverse((o) => void (count += +(o instanceof TireMesh && o.visible)));
      return count;
    };
    car.blowTire(1);
    car.simulation.wheels[1].tire.shredded = 1;
    for (let i = 0; i < 60; i++) car.update(1 / 60);
    // Standing still, it stays on.
    expect(shown()).toBe(4);
    car.reset({ speed: 20 });
    car.blowTire(1);
    car.simulation.wheels[1].tire.shredded = 1;
    for (let i = 0; i < 60; i++) car.update(1 / 60);
    expect(shown()).toBe(3);
    car.repairTires(1);
    for (let i = 0; i < 60; i++) car.update(1 / 60);
    expect(shown()).toBe(4);
    car.dispose();
  });
});

describe('what tires throw around', () => {
  const named = (thrown: Thrown): Record<keyof typeof AT, number> =>
    Object.fromEntries(Object.entries(AT).map(([name, at]) => [name, thrown[at]!])) as Record<keyof typeof AT, number>;
  const debris = (ground: string, prepare: (car: Car) => void = () => {}, speed = 20) => {
    const car = new Car({}, { world: new FlatWorld(0, ground) });
    car.reset({ speed });
    prepare(car);
    for (let i = 0; i < 40; i++) car.update(1 / 60);
    const { wheels, body } = car.simulation,
      { tires } = car.state.getState();
    return wheels.map((w, i) => named(thrownBy(w, tires[i]!, body.velocity.length(), slideOf(w), nothing())));
  };
  const loseOne = (car: Car): void => {
    car.blowTire(2);
    car.simulation.wheels[2].tire.shredded = 1;
  };

  it('is nothing for tires that roll on dry ground', () => {
    for (const d of debris('asphalt')) expect(d).toEqual(named(nothing()));
  });

  it('depends on the ground', () => {
    expect(debris('gravel')[0]!).toMatchObject({ sparks: 0, drops: 0 });
    expect(debris('gravel')[0]!.dirt).toBeGreaterThan(5);
    expect(debris('wet')[0]!.drops).toBeGreaterThan(20);
  });

  it('is sparks once a tire is gone, but not on soft ground or standing still', () => {
    const hard = debris('asphalt', loseOne);
    expect(hard[2]!.sparks).toBeGreaterThan(50);
    expect(hard[2]!.chunks).toBe(0);
    expect(hard[3]!.sparks).toBe(0);
    expect(debris('gravel', loseOne)[2]!.sparks).toBe(0);
    expect(debris('asphalt', loseOne, 0.2)[2]!.sparks).toBe(0);
    const burst = debris('asphalt', (car) => car.blowTire(2))[2]!;
    expect(burst.sparks).toBe(0);
    expect(burst.chunks).toBeGreaterThan(1);
  });

  it('flies, lands and goes away again', () => {
    const car = new Car(),
      effects = new TireEffects();
    car.reset({ speed: 20 });
    effects.watch(car);
    loseOne(car);
    for (let i = 0; i < 120; i++) {
      car.update(1 / 60);
      effects.update(1 / 60);
    }
    effects.traverse((o) => {
      for (const v of [...o.position.toArray(), ...o.matrix.elements]) expect(Number.isFinite(v)).toBe(true);
    });
    car.dispose();
  });
});
