import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, Vector3 } from 'three';

import type { CarConfigInput } from '../src/config/index.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import type { Fluid } from '../src/state/carState.js';
import type { CarEvent } from '../src/state/events.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

const ALL: CarConfigInput = { mechanicalDamage: { leaks: true, engine: true, gears: true } };
const MANUAL: CarConfigInput = { transmission: { mode: 'manual' } };
const FULL = { coolant: 1, engineOil: 1, transmissionFluid: 1, brakeFluid: 1, fuel: 1 };
const stateOf = (car: CarSimulation) => car.state.getState();
const eventsOf = (car: CarSimulation): CarEvent[] => {
  const events: CarEvent[] = [];
  car.onAny((e) => {
    if (e.name !== 'shift' && e.name !== 'collision') events.push(structuredClone(e));
  });
  return events;
};
/** Drives with the pedal down and this much of a fluid already gone. */
const drained = (fluid: Fluid, config: CarConfigInput = {}, speed = 0): CarSimulation => {
  const car = simulate({ ...config, mechanicalDamage: { leakRate: 100, ...config.mechanicalDamage } }, { speed });
  car.leak(fluid);
  run(car, 0.1);
  expect(car.fluids).toEqual({ ...FULL, [fluid]: 0 });
  return car;
};
const crash = (speed: number, config: CarConfigInput): { car: CarSimulation; events: CarEvent[] } => {
  const level = new Group(),
    ground = new Mesh(new BoxGeometry(200, 1, 200)),
    wall = new Mesh(new BoxGeometry(20, 4, 2));
  ground.position.y = -0.5;
  wall.position.set(0, 2, 8);
  level.add(ground, wall);
  const car = simulate(config, { speed }, new MeshWorld(level)),
    events = eventsOf(car);
  run(car, 1.5);
  return { car, events };
};

describe('leaks', () => {
  it('drain a fluid until it is sealed and filled up', () => {
    const car = simulate(),
      events = eventsOf(car);
    car.leak('coolant');
    car.leak('coolant');
    run(car, 10);
    expect(car.fluids.coolant).toBeCloseTo(0.8, 2);
    expect(stateOf(car).leaks).toMatchObject({ coolant: true, engineOil: false });
    car.refill('coolant');
    run(car, 1);
    expect(car.fluids).toEqual(FULL);
    expect(stateOf(car).leaks.coolant).toBe(false);
    expect(events).toEqual([
      { name: 'leak', event: { fluid: 'coolant', cause: 'command' } },
      { name: 'refill', event: { fluid: 'coolant' } },
    ]);
  });

  it('come from hard hits at the nose, but only if turned on', () => {
    const { car, events } = crash(16, ALL);
    expect(stateOf(car).leaks.coolant).toBe(true);
    expect(events).toContainEqual({ name: 'leak', event: { fluid: 'coolant', cause: 'impact' } });
    expect(stateOf(crash(6, ALL).car).leaks.coolant).toBe(false);
    expect(crash(30, {}).events).toEqual([]);
  });

  it('stop at a rate of 0', () => {
    const car = simulate({ mechanicalDamage: { rate: 0 } });
    car.leak('engineOil');
    run(car, 5);
    expect(car.fluids).toEqual(FULL);
  });

  it('of brake fluid leave only the handbrake', () => {
    const roll = (car: CarSimulation, pedal: 'brake' | 'handbrake'): number => {
      car.input[pedal] = 1;
      run(car, 1);
      return car.forwardSpeed;
    };
    expect(roll(simulate({}, { speed: 20 }), 'brake')).toBeLessThan(13);
    expect(roll(drained('brakeFluid', {}, 20), 'brake')).toBeGreaterThan(18);
    expect(roll(drained('brakeFluid', {}, 20), 'handbrake')).toBeLessThan(17);
  });

  it('of coolant overheat the engine until it seizes', () => {
    const car = drained('coolant', ALL);
    const events = eventsOf(car);
    car.input.throttle = 1;
    run(car, 90, () => car.drivetrain.seized);
    expect(events.map((e) => e.event)).toEqual([
      { condition: 'damaged', cause: 'heat' },
      { condition: 'seized', cause: 'heat' },
    ]);
  });

  it('of coolant never melt an engine that cannot be damaged', () => {
    const car = drained('coolant');
    car.input.throttle = 1;
    let hottest = 0;
    run(car, 400, () => void (hottest = Math.max(hottest, car.temperatures.engine)));
    expect(hottest).toBeGreaterThan(150);
    expect(hottest).toBeLessThan(215);
    expect(stateOf(car).engineCondition).toBe('healthy');
  });

  it.each(['engineOil', 'transmissionFluid'] as const)('of %s cost speed', (fluid) => {
    const speed = (car: CarSimulation): number => {
      car.input.throttle = 1;
      run(car, 15);
      return car.forwardSpeed;
    };
    expect(speed(drained(fluid))).toBeLessThan(speed(simulate()) - 1);
  });
});

describe('engine damage', () => {
  it('costs torque, and ends with an engine that only a repair starts again', () => {
    const car = simulate(),
      events = eventsOf(car);
    car.damageEngine(0.4);
    expect(stateOf(car)).toMatchObject({ engineCondition: 'damaged', engine: 'running' });
    car.input.throttle = 1;
    run(car, 5);
    const healthy = simulate();
    healthy.input.throttle = 1;
    run(healthy, 5);
    expect(car.forwardSpeed).toBeLessThan(healthy.forwardSpeed - 1);

    car.damageEngine();
    car.damageEngine();
    expect(stateOf(car)).toMatchObject({ engineCondition: 'seized', engine: 'stalled' });
    const before = car.forwardSpeed;
    run(car, 1);
    expect(car.drivetrain.rpm).toBe(0);
    // The automatic clutch lets go, so the car rolls on.
    expect(car.forwardSpeed).toBeGreaterThan(before * 0.9);
    car.drivetrain.startEngine();
    expect(car.drivetrain.ignition).toBe(false);

    car.repair();
    car.input.throttle = 0;
    run(car, 3);
    expect(stateOf(car)).toMatchObject({ engineCondition: 'healthy', engine: 'running' });
    expect(car.drivetrain.rpm).toBeGreaterThan(600);
    expect(events.map((e) => e.name)).toEqual(['engineDamage', 'engineDamage', 'repair', 'start']);
  });

  it('comes from shifting down far too early', () => {
    const after = (config: CarConfigInput): CarSimulation => {
      const car = simulate({ ...MANUAL, ...config }, { speed: 55 });
      car.drivetrain.selectGear(1);
      run(car, 2);
      return car;
    };
    expect(after(ALL).drivetrain.health).toBeLessThan(0.7);
    expect(after({}).drivetrain.health).toBe(1);
  });

  it('comes from crashes, more from faster ones', () => {
    const health = (speed: number): number => crash(speed, ALL).car.drivetrain.health;
    expect(health(14)).toBe(1);
    const fast = health(28);
    expect(fast).toBeLessThan(1);
    expect(fast).toBeGreaterThan(0.4);
    expect(health(40)).toBeLessThan(fast);
  });

  it('does not come from hard but normal driving', () => {
    const car = simulate(ALL),
      events = eventsOf(car);
    for (let i = 0; i < 6; i++) {
      Object.assign(car.input, { throttle: 1, brake: 0 });
      run(car, 10);
      Object.assign(car.input, { throttle: 0, brake: 1 });
      run(car, 2.5);
    }
    expect(events).toEqual([]);
    expect(car.drivetrain.health).toBe(1);
  });
});

describe('broken gears', () => {
  it('give no drive in a manual gearbox', () => {
    const car = simulate(MANUAL);
    car.breakGear(1);
    car.drivetrain.selectGear(1);
    car.input.throttle = 1;
    run(car, 3);
    expect(stateOf(car)).toMatchObject({ gear: 1, brokenGears: [1] });
    expect(Math.abs(car.forwardSpeed)).toBeLessThan(0.1);
    car.drivetrain.selectGear(2);
    run(car, 5);
    expect(car.forwardSpeed).toBeGreaterThan(5);
  });

  it('are skipped by an automatic gearbox', () => {
    const car = simulate(),
      gears: number[] = [];
    car.on('shift', ({ to }) => gears.push(to));
    car.breakGear(3);
    car.breakGear(1);
    car.breakGear(1);
    expect(stateOf(car).brokenGears).toEqual([1, 3]);
    car.input.throttle = 1;
    run(car, 20);
    expect(gears.slice(0, 2)).toEqual([2, 4]);
    expect(car.forwardSpeed).toBeGreaterThan(30);
  });

  it('do not make an automatic gearbox over-rev the engine', () => {
    const car = simulate(ALL, { speed: 65 });
    let fastest = 0;
    for (const gear of [3, 4, 5, 6]) car.breakGear(gear);
    run(car, 60, () => void (fastest = Math.max(fastest, car.drivetrain.rpm)));
    expect(fastest).toBeLessThan(car.config.engine.limiterRpm * 1.05);
    expect(car.drivetrain.health).toBe(1);
    expect(car.drivetrain.gear).toBeLessThan(3);
  });

  it('come from driving without gearbox fluid, one at a time', () => {
    const car = drained('transmissionFluid', ALL),
      events = eventsOf(car);
    car.input.throttle = 1;
    run(car, 60, () => events.length > 0);
    expect(events[0]).toMatchObject({ name: 'gearBreak', event: { cause: 'fluid' } });
    expect(stateOf(car).brokenGears).toHaveLength(1);
  });

  it('can take reverse away, and have to exist', () => {
    const car = simulate();
    car.breakGear(-1);
    car.input.brake = 1;
    run(car, 3);
    expect(Math.abs(car.forwardSpeed)).toBeLessThan(0.1);
    for (const gear of [0, 7, -2, 1.5, NaN]) expect(() => car.breakGear(gear)).toThrow('no gear');
  });
});

it('repair and reset mend all of it for good', () => {
  for (const mend of [(c: CarSimulation) => c.repair(), (c: CarSimulation) => c.reset({ position: new Vector3() })]) {
    const car = simulate(ALL);
    for (const fluid of ['coolant', 'engineOil', 'transmissionFluid', 'brakeFluid'] as const) car.leak(fluid);
    car.breakGear(2);
    run(car, 5);
    car.damageEngine();
    Object.assign(car.drivetrain.heat, { engine: 250, coolant: 250, transmission: 250 });
    for (const w of car.wheels) w.brakeLineTemperature = 300;
    mend(car);
    const events = eventsOf(car);
    run(car, 5);
    expect(stateOf(car)).toMatchObject({
      engine: 'running',
      engineCondition: 'healthy',
      brokenGears: [],
      leaks: { coolant: false, engineOil: false, transmissionFluid: false, brakeFluid: false },
    });
    expect(car.fluids).toEqual(FULL);
    expect(car.drivetrain).toMatchObject({ health: 1, heat: { torque: 1, efficiency: 1 } });
    expect(events).toEqual([]);
  }
});

it('recover leaves damage, leaks and heat as they were', () => {
  const car = simulate(ALL);
  car.leak('coolant');
  car.breakGear(2);
  run(car, 5);
  car.damageEngine();
  car.drivetrain.heat.engine = 150;
  for (const w of car.wheels) w.brakeLineTemperature = 120;
  const { coolant } = car.fluids;
  car.recover();
  run(car, 0.5);
  expect(stateOf(car)).toMatchObject({ engine: 'stalled', engineCondition: 'seized', brokenGears: [2] });
  expect(stateOf(car).leaks.coolant).toBe(true);
  expect(car.fluids.coolant).toBeLessThan(coolant);
  expect(car.drivetrain.rpm).toBe(0);
  expect(car.temperatures.engine).toBeGreaterThan(130);
  expect(car.temperatures.brakeLines[0]!).toBeGreaterThan(110);
});

it('a broken listener does not keep fluids from being filled up', () => {
  const car = simulate(ALL);
  car.on('refill', () => {
    throw new Error('broken listener');
  });
  for (const fluid of ['coolant', 'brakeFluid'] as const) car.leak(fluid);
  run(car, 2);
  expect(() => car.refill()).toThrow('broken listener');
  expect(car.fluids).toEqual(FULL);
});
