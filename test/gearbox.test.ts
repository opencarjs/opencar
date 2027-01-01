import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry } from 'three';

import { describeSound } from '../src/audio/CarAudio.js';
import { CarSynth } from '../src/audio/worklet/CarSynth.js';
import type { CarConfigInput } from '../src/config/index.js';
import type { CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { run, simulate } from './helpers.js';

const ON = { mechanicalDamage: { gearbox: true } } as const satisfies CarConfigInput;
const MANUAL = { ...ON, transmission: { mode: 'manual' } } as const satisfies CarConfigInput;
const STICK = { ...ON, transmission: { mode: 'manual', autoClutch: false } } as const satisfies CarConfigInput;
const sprint = (car: CarSimulation): number => {
  car.input.throttle = 1;
  return run(car, 15, () => car.forwardSpeed > 27.78);
};

describe('the gearbox', () => {
  it('goes from healthy to damaged to broken, and can be repaired', () => {
    const car = simulate(),
      seen: string[] = [];
    car.on('gearboxDamage', ({ condition, cause }) => seen.push(`${condition} ${cause}`));
    car.damageGearbox(0.2);
    expect(car.state.getState().gearboxCondition).toBe('healthy');
    car.damageGearbox(0.3);
    car.damageGearbox();
    car.damageGearbox();
    expect(seen).toEqual(['damaged command', 'broken command']);
    car.input.throttle = 1;
    run(car, 2);
    expect(Math.abs(car.forwardSpeed)).toBeLessThan(0.1);
    car.repair();
    expect(car.state.getState().gearboxCondition).toBe('healthy');
    run(car, 2);
    expect(car.forwardSpeed).toBeGreaterThan(5);
  });

  it('gets slower the more it is worn', () => {
    const times = [0, 0.5, 0.9].map((harm) => {
      const car = simulate();
      car.damageGearbox(harm);
      return sprint(car);
    });
    expect(times[1]!).toBeGreaterThan(times[0]! + 0.2);
    expect(times[2]!).toBeGreaterThan(times[1]! + 0.2);
  });

  it('takes no harm unless that is turned on, nor from driving hard', () => {
    const forced = simulate({ transmission: { mode: 'manual' } }, { speed: 55 });
    forced.drivetrain.selectGear(1);
    run(forced, 1);
    expect(forced.drivetrain.gearboxHealth).toBe(1);

    const car = simulate(ON);
    for (let i = 0; i < 4; i++) {
      Object.assign(car.input, { throttle: 1, brake: 0 });
      run(car, 8);
      Object.assign(car.input, { throttle: 0, brake: 1 });
      run(car, 2.5);
    }
    expect(car.drivetrain.gearboxHealth).toBe(1);
  });

  it('suffers from botched shifts', () => {
    const shift = (speed: number, gear: number): number => {
      const car = simulate(MANUAL, { speed });
      run(car, 0.2);
      car.drivetrain.selectGear(gear);
      run(car, 0.5);
      return car.drivetrain.gearboxHealth;
    };
    expect(shift(25, 2)).toBe(1);
    expect(shift(30, 1)).toBeLessThan(0.95);
    expect(shift(55, 1)).toBeLessThan(0.7);
    expect(shift(15, -1)).toBeLessThan(0.95);
  });

  it('wants the clutch pedal if nobody else works it', () => {
    const shifting = (clutch: number): number => {
      const car = simulate(STICK, { speed: 20 });
      for (let i = 0; i < 10; i++) {
        car.input.clutch = clutch;
        run(car, 0.15);
        car.drivetrain.selectGear(i % 2 ? 3 : 2);
        run(car, 0.25);
        car.input.clutch = 0;
        run(car, 0.3);
      }
      return car.drivetrain.gearboxHealth;
    };
    expect(shifting(1)).toBe(1);
    expect(shifting(0)).toBeLessThan(0.95);
  });

  it('suffers from fast crashes, more so next to the engine, but not from slow ones', () => {
    const crash = (speed: number, layout: 'rwd' | 'fwd'): number => {
      const wall = new Mesh(new BoxGeometry(40, 4, 2));
      wall.position.set(0, 2, 14);
      const world = new MeshWorld(new Group().add(new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2)), wall)),
        car = simulate({ ...ON, drivetrain: { layout } }, { speed }, world);
      run(car, 1.2);
      return car.drivetrain.gearboxHealth;
    };
    expect(crash(12, 'rwd')).toBe(1);
    expect(crash(35, 'rwd')).toBeLessThan(0.95);
    expect(crash(35, 'fwd')).toBeLessThan(crash(35, 'rwd'));
  });

  it('dies without its fluid, after warning', () => {
    const car = simulate(ON),
      seen: string[] = [];
    car.on('gearboxDamage', ({ condition, cause }) => seen.push(`${condition} ${cause}`));
    car.leak('transmissionFluid');
    for (let i = 0; i < 40 && seen.length < 2; i++) {
      Object.assign(car.input, { throttle: 1, brake: 0 });
      run(car, 7);
      Object.assign(car.input, { throttle: 0, brake: 1 });
      run(car, 2);
    }
    expect(seen).toEqual(['damaged fluid', 'broken fluid']);
  });

  it('is part of a save, and saves from before it existed still load', () => {
    const car = simulate(ON, { speed: 20 });
    car.damageGearbox(0.5);
    run(car, 0.5);
    const save = JSON.parse(JSON.stringify(car.save())) as Record<string, Record<string, unknown>>,
      copy = simulate(ON);
    copy.load(save as unknown as CarSave);
    expect(copy.drivetrain.gearboxHealth).toBe(0.5);
    for (const each of [car, copy]) {
      each.input.throttle = 1;
      run(each, 3);
    }
    expect(copy.body.position.toArray()).toEqual(car.body.position.toArray());

    delete save['state']!['gearboxCondition'];
    delete save['drivetrain']!['gearboxHealth'];
    delete save['drivetrain']!['axleSpeed'];
    delete save['car']!['gearboxHit'];
    copy.load(save as unknown as CarSave);
    expect(copy.drivetrain.gearboxHealth).toBe(1);
    expect(copy.state.getState().gearboxCondition).toBe('healthy');
  });
});

describe('its sound', () => {
  const rate = 48_000;
  /** Loudness of the gearbox channel for a second of this state. */
  const loudness = (car: CarSimulation): number => {
    const synth = new CarSynth(rate);
    let sum = 0,
      count = 0;
    for (let i = 0; i < 75; i++) {
      synth.receive({ type: 'state', state: describeSound(car, 1 / 60) });
      const [left, right, gears, road] = Array.from({ length: 4 }, () => new Float32Array(rate / 60));
      synth.process(left!, right!, gears!, road!);
      if (i < 15) continue;
      for (const sample of gears!) sum += sample * sample;
      count += gears!.length;
    }
    return Math.sqrt(sum / count);
  };

  it('grinds when it is worn, and louder in a gear without teeth', () => {
    const drive = (prepare: (car: CarSimulation) => void): CarSimulation => {
      const car = simulate({ transmission: { mode: 'manual' } }, { speed: 15 });
      car.input.throttle = 0.6;
      run(car, 0.3);
      prepare(car);
      run(car, 0.3);
      return car;
    };
    const healthy = drive(() => undefined),
      worn = drive((car) => car.damageGearbox(0.8)),
      toothless = drive((car) => car.breakGear(car.drivetrain.gear));
    expect(healthy.drivetrain.grinding).toBe(0);
    expect(loudness(worn)).toBeGreaterThan(loudness(healthy) * 1.15);
    expect(loudness(toothless)).toBeGreaterThan(loudness(worn));
    expect(loudness(toothless)).toBeLessThan(0.5);
  });

  it('is quiet again a moment after a botched shift', () => {
    const car = simulate({ transmission: { mode: 'manual' } }, { speed: 50 });
    run(car, 0.2);
    car.drivetrain.selectGear(1);
    let loudest = 0;
    run(car, 0.3, () => {
      loudest = Math.max(loudest, car.drivetrain.grinding);
      return false;
    });
    expect(loudest).toBe(1);
    run(car, 1.5);
    expect(car.drivetrain.grinding).toBe(0);
  });
});
