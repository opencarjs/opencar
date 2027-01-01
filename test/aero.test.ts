import { describe, expect, it } from 'bun:test';

import { Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';

import { type CarConfigInput, extendCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const events = (car: CarSimulation): string[] => {
  const seen: string[] = [];
  car.onAny(({ name, event }) => {
    if (name === 'blowover' || name === 'rollover') seen.push(name);
    if (name === 'attitude') seen.push(event.to);
  });
  return seen;
};
const roofUp = (car: CarSimulation): number => new Vector3(0, 1, 0).applyQuaternion(car.body.quaternion).y;

describe('air', () => {
  it('pushes as the config says while driving straight', () => {
    const car = simulate(
      { aero: { dragArea: 0.7, downforceAreaFront: 0.5, downforceAreaRear: 1, airDensity: 1.2 } },
      { speed: 50 },
    );
    run(car, 0.1);
    const pressure = 0.6 * car.forwardSpeed ** 2;
    expect(car.air.drag / pressure).toBeCloseTo(0.7, 1);
    expect(car.air.downforceFront / pressure).toBeCloseTo(0.5, 1);
    expect(car.air.downforceRear / pressure).toBeCloseTo(1, 1);
  });

  it('slows a car more when it slides sideways', () => {
    const drag = (x: number, z: number): number => {
      const car = simulate({}, {}, new FlatWorld(0, 'ice'));
      car.body.velocity.set(x, 0, z);
      car.step(1 / 240);
      return car.air.drag;
    };
    expect(drag(40, 0)).toBeGreaterThan(4 * drag(0, 40));
  });

  it('presses less once the floor is off the ground', () => {
    const wing: CarConfigInput = { aero: { downforceAreaFront: 1, downforceAreaRear: 1 } };
    const car = simulate(wing, { speed: 60 });
    run(car, 0.2);
    const onRoad = car.air.downforceFront / car.forwardSpeed ** 2;
    car.body.position.y += 1;
    run(car, 0.25);
    expect(car.air.exposure).toBeGreaterThan(0.8);
    expect(car.air.downforceFront / car.forwardSpeed ** 2).toBeLessThan(onRoad * 0.6);
  });
});

describe('draft', () => {
  it('is sent by the game, and takes drag and front downforce away', () => {
    const car = simulate({ aero: { downforceAreaFront: 0.5, downforceAreaRear: 0.5 } }, { speed: 60 }),
      heard: unknown[] = [];
    car.onAny((e) => {
      if (e.name === 'draft') heard.push(e.event);
    });
    run(car, 0.5);
    const { drag, downforceFront } = car.air;
    expect(car.emit('draft', { strength: 1 })).toBe(true);
    expect(car.emit('draft', { strength: 7 })).toBe(false);
    run(car, 1.5);
    expect(car.state.getState().draft).toBe(1);
    expect(car.air.drag).toBeLessThan(drag * 0.7);
    expect(car.air.downforceFront).toBeLessThan(downforceFront * 0.75);
    expect(car.air.downforceRear).toBeGreaterThan(car.air.downforceFront);
    car.emit('draft', { strength: 0.25 });
    car.reset();
    expect(car.state.getState().draft).toBe(0);
    expect(heard).toEqual([{ strength: 1 }, { strength: 0.25 }, { strength: 0 }]);
    expect(() => car.emit('draft', { strength: NaN })).toThrow('strength');
  });

  it('makes a car faster', () => {
    const after = (strength: number): number => {
      const car = simulate({}, { speed: 45 });
      car.emit('draft', { strength });
      car.input.throttle = 1;
      run(car, 8);
      return car.forwardSpeed;
    };
    expect(after(1)).toBeGreaterThan(after(0) + 1);
  });
});

describe('wind', () => {
  const blow = (velocity: readonly [number, number, number], speed: number, gusts = 0): CarSimulation => {
    const car = simulate({}, { speed });
    car.emit('wind', { velocity, gusts });
    run(car, 3);
    return car;
  };

  it('from ahead slows the car, from behind helps it', () => {
    const [against, calm, behind] = [-15, 0, 15].map((z) => blow([0, 0, z], 40).forwardSpeed) as [
      number,
      number,
      number,
    ];
    expect(against).toBeLessThan(calm - 0.5);
    expect(behind).toBeGreaterThan(calm + 0.3);
  });

  it('from the side pushes the car over and turns its nose away', () => {
    const car = blow([15, 0, 0], 40);
    expect(car.body.position.x).toBeGreaterThan(0.5);
    const nose = new Vector3(0, 0, 1).applyQuaternion(car.body.quaternion);
    expect(nose.x).toBeGreaterThan(0.002);
    expect(blow([-15, 0, 0], 40).body.position.x).toBeCloseTo(-car.body.position.x, 1);
  });

  it('does not move a parked car, but can be felt there', () => {
    const car = blow([20, 0, 0], 0);
    expect(car.body.position.length()).toBeLessThan(0.6);
    expect(car.air.speed).toBeCloseTo(20, 0);
  });

  it('comes and goes with gusts, around the same average', () => {
    const car = simulate();
    car.emit('wind', { velocity: [10, 0, 0], gusts: 0.5 });
    const felt: number[] = [];
    run(car, 40, () => void felt.push(car.air.wind.x));
    expect(Math.max(...felt)).toBeGreaterThan(12);
    expect(Math.min(...felt)).toBeLessThan(8);
    expect(Math.min(...felt)).toBeGreaterThanOrEqual(0);
    expect(felt.reduce((a, b) => a + b, 0) / felt.length).toBeCloseTo(10, -1);
  });

  it('is part of the state, survives a reset, and is only announced when it changes', () => {
    const car = simulate();
    let heard = 0;
    car.on('wind', () => heard++);
    expect(car.emit('wind', { velocity: [3, 0, 4] })).toBe(true);
    expect(car.emit('wind', { velocity: [3, 0, 4] })).toBe(false);
    car.reset();
    expect(car.state.getState().wind).toEqual({ velocity: [3, 0, 4], gusts: 0 });
    expect(heard).toBe(1);
    expect(() => car.emit('wind', { velocity: [NaN, 0, 0] })).toThrow('velocity');
  });
});

describe('blowovers', () => {
  /** A smooth crest across the road, 60 m long. */
  const crest = (height: number): MeshWorld => {
    const ground = new PlaneGeometry(40, 1600, 1, 1600).rotateX(-Math.PI / 2),
      p = ground.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const along = (p.getZ(i) - 80) / 60;
      p.setY(i, Math.abs(along) < 0.5 ? height * Math.cos(Math.PI * along) ** 2 : 0);
    }
    return new MeshWorld(new Mesh(ground));
  };
  const jump = (speed: number, height: number, config: CarConfigInput = {}): { seen: string[]; steepest: number } => {
    const car = simulate(config, { speed }, crest(height)),
      seen = events(car);
    let steepest = 1;
    run(car, 4, () => void (steepest = Math.min(steepest, roofUp(car))));
    return { seen, steepest };
  };

  it('happen over a crest at very high speed, and are reported once', () => {
    const { seen, steepest } = jump(78, 1.5);
    expect(seen.filter((name) => name === 'blowover')).toHaveLength(1);
    expect(seen).not.toContain('rollover');
    expect(steepest).toBeLessThan(0.3);
  });

  it('do not happen at normal speed, over small bumps, or without air under the floor', () => {
    expect(jump(40, 1.5).seen).toEqual([]);
    expect(jump(78, 0.6).seen).toEqual([]);
    expect(jump(78, 1.5, { aero: { floorArea: 0 } }).seen).toEqual([]);
  });
});

describe('rollovers', () => {
  const slide = (speed: number, ground: string): { car: CarSimulation; seen: string[] } => {
    const car = simulate({}, {}, new FlatWorld(0, ground));
    run(car, 0.3);
    const seen = events(car);
    car.body.velocity.set(speed, 0, 0);
    run(car, 6);
    return { car, seen };
  };

  it('come from sliding broadside on loose ground, fast enough', () => {
    const { seen } = slide(30, 'gravel');
    expect(seen[0]).toBe('rollover');
    expect(seen.filter((name) => name === 'rollover').length).toBe(1);
    expect(seen).toContain('onRoof');
    expect(slide(10, 'gravel').seen).toEqual([]);
    expect(slide(30, 'asphalt').seen).toEqual([]);
  });

  it('leave rally driving alone', () => {
    const car = simulate(presets.rally, { speed: 22 }, new FlatWorld(0, 'gravel')),
      seen = events(car);
    car.input.throttle = 0.8;
    for (const steer of [1, -1]) {
      car.input.steer = steer;
      run(car, 2.5);
      car.input.handbrake = 1;
      run(car, 1.2);
      car.input.handbrake = 0;
      run(car, 1);
    }
    expect(seen).toEqual([]);
  });

  it('say which way the car went', () => {
    const towards = (x: number): string => {
      const car = simulate({}, {}, new FlatWorld(0, 'gravel'));
      run(car, 0.3);
      let way = '';
      car.on('rollover', (e) => (way = e.towards));
      car.body.velocity.set(x, 0, 0);
      run(car, 2);
      return way;
    };
    // +x is to the left of the car.
    expect(towards(30)).toBe('left');
    expect(towards(-30)).toBe('right');
  });
});

describe('recover', () => {
  it('puts the car back on its wheels where it lies, facing the same way, damage and all', () => {
    const car = simulate(extendCarConfig(simulate().config, {}), {}, new FlatWorld(2));
    const heading = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1);
    car.reset({ position: new Vector3(5, 2, 7), quaternion: heading });
    car.blowTire(1);
    run(car, 0.5);
    car.wheels[0]!.tire.flatSpots.grind(0, 0.002);
    car.body.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI));
    car.body.position.y = 3.2;
    run(car, 3);
    expect(car.state.getState().attitude).toBe('onRoof');
    const { x, z } = car.body.position,
      dents = car.softBody!.maxDamage;
    expect(dents).toBeGreaterThan(0);
    car.recover();
    expect(car.state.getState().attitude).toBe('upright');
    run(car, 2);
    expect(roofUp(car)).toBeGreaterThan(0.98);
    expect(car.body.position.y).toBeCloseTo(2.45, 1);
    expect(Math.hypot(car.body.position.x - x, car.body.position.z - z)).toBeLessThan(0.3);
    const nose = new Vector3(0, 0, 1).applyQuaternion(car.body.quaternion);
    expect(Math.atan2(nose.x, nose.z)).toBeCloseTo(1, 1);
    expect(car.state.getState().tires[1]).toBe('blown');
    expect(car.wheels[1]!.tire.pressure).toBeLessThan(0.01);
    expect(car.wheels[0]!.tire.flatSpots.depth).toBe(0.002);
    expect(car.softBody!.maxDamage).toBeGreaterThanOrEqual(dents);
  });
});
