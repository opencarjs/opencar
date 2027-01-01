import { describe, expect, it } from 'bun:test';

import { Color } from 'three';

import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { brakeGlow } from '../src/view/glow.js';
import { run, simulate } from './helpers.js';

const stop = (config: CarConfigInput, temperature: number): number => {
  const car = simulate(config, { speed: 30 });
  for (const w of car.wheels) w.brakeTemperature = temperature;
  car.input.brake = 1;
  const from = car.body.position.z;
  run(car, 12, () => car.forwardSpeed < 0.3);
  return car.body.position.z - from;
};

describe('brakes', () => {
  it('turn the kinetic energy of a stop into disc heat', () => {
    const car = simulate({}, { speed: 30 });
    const energy = 0.5 * car.config.chassis.mass * 30 ** 2;
    car.input.brake = 1;
    run(car, 8, () => car.forwardSpeed < 0.3);
    const heat = car.wheels.reduce(
      (sum, w) => sum + (w.brakeTemperature - 22) * w.brake.discMass * w.brake.specificHeat,
      0,
    );
    expect(heat / energy).toBeGreaterThan(0.5);
    expect(heat / energy).toBeLessThan(1);
  });

  it('fade when hot, unless fade is off', () => {
    // The brakes have torque to spare over the tires, so only severe fade lengthens the stop.
    const cool = stop({}, 200),
      hot = stop({}, 950);
    expect(hot).toBeGreaterThan(cool * 1.3);
    expect(stop({ brakes: { fade: { enabled: false } } }, 950)).toBeLessThan(cool * 1.1);
  });

  it('cool down again, faster when moving', () => {
    const cool = (speed: number): number => {
      const car = simulate({}, { speed });
      car.wheels[0]!.brakeTemperature = 500;
      run(car, 5);
      return car.wheels[0]!.brakeTemperature;
    };
    expect(cool(30)).toBeLessThan(cool(0));
    expect(cool(0)).toBeLessThan(500);
  });

  it('glow from dark red towards yellow', () => {
    const { glow } = resolveCarConfig().brakes,
      a = new Color(),
      b = new Color();
    expect(brakeGlow(glow.startTemperature - 1, glow, a)).toBe(0);
    const dim = brakeGlow(600, glow, a),
      bright = brakeGlow(1000, glow, b);
    expect(bright).toBeGreaterThan(dim);
    expect(b.g / b.r).toBeGreaterThan(a.g / a.r);
  });
});

describe('tires', () => {
  it('heat up and wear when sliding', () => {
    const car = simulate({
      assists: { tractionControl: false },
      tires: { rear: { wear: { rate: 0.2 } }, front: { wear: { rate: 0 } } },
      tireDamage: { wear: true },
    });
    Object.assign(car.input, { throttle: 1, brake: 0.3 });
    run(car, 5);
    expect(car.wheels[2]!.tire.temperature).toBeGreaterThan(car.wheels[0]!.tire.temperature + 5);
    expect(car.wheels[2]!.tire.wear).toBeGreaterThan(0);
    expect(car.wheels[0]!.tire.wear).toBe(0);
  });
});

const cold = (temperature: number): CarConfigInput => ({
  simulation: { ambientTemperature: temperature },
  engine: { thermal: { initialTemperature: temperature } },
  transmission: { thermal: { initialTemperature: temperature } },
});

describe('engine and gearbox', () => {
  it('warm up from cold, and then the thermostat holds the coolant', () => {
    const car = simulate(cold(5)),
      { heat } = car.drivetrain;
    expect(car.temperatures).toMatchObject({ engine: 5, coolant: 5, transmission: 5 });
    expect(heat.torque).toBeLessThan(0.95);
    car.input.throttle = 0.5;
    run(car, 240);
    expect(heat.coolant).toBeGreaterThan(80);
    expect(heat.coolant).toBeLessThan(100);
    expect(heat.engine).toBeGreaterThan(heat.coolant);
    expect(heat.transmission).toBeGreaterThan(30);
    expect(heat.torque).toBe(1);
  });

  it('keep all of their torque in normal driving, whatever the preset', () => {
    for (const preset of Object.values(presets)) {
      const car = simulate(preset);
      car.input.throttle = 1;
      run(car, 60);
      expect(car.drivetrain.heat).toMatchObject({ torque: 1, efficiency: 1 });
    }
  });

  it('overheat without a radiator, which costs torque', () => {
    const speedAfter = (coolingPerSpeed: number): { speed: number; coolant: number } => {
      const car = simulate({ engine: { thermal: { radiator: { coolingAtRest: 0, coolingPerSpeed } } } });
      car.input.throttle = 1;
      run(car, 90);
      return { speed: car.forwardSpeed, coolant: car.temperatures.coolant };
    };
    const good = speedAfter(45),
      broken = speedAfter(0);
    expect(good.coolant).toBeLessThan(100);
    expect(broken.coolant).toBeGreaterThan(120);
    expect(broken.speed).toBeLessThan(good.speed - 5);
  });

  it('cool down to the air and no further once the engine is off', () => {
    const car = simulate({ transmission: { mode: 'manual', autoClutch: false } });
    car.drivetrain.ignition = false;
    car.drivetrain.engineSpeed = 0;
    for (let i = 0; i < 2000; i++) car.drivetrain.updateHeat(22, 0, 60);
    const { engine, coolant, transmission } = car.temperatures;
    for (const t of [engine, coolant, transmission]) {
      expect(t).toBeGreaterThanOrEqual(22);
      expect(t).toBeLessThan(23);
    }
  });

  it('keep the energy they are given', () => {
    const { heat } = simulate({
      engine: { thermal: { airContact: 0, radiator: { coolingAtRest: 0, coolingPerSpeed: 0 } } },
      transmission: { thermal: { coolingAtRest: 0, coolingPerSpeed: 0 } },
    }).drivetrain;
    const { engine: e, transmission: t } = resolveCarConfig();
    const energy = (): number =>
      heat.engine * e.thermal.heatCapacity +
      heat.coolant * e.thermal.coolantHeatCapacity +
      heat.transmission * t.thermal.heatCapacity;
    const before = energy();
    for (let i = 0; i < 240 * 20; i++) heat.step(400, 50, 22, 30, 1 / 240);
    expect((energy() - before) / (450 * 240 * 20)).toBeCloseTo(1, 2);
  });

  it('stay as they are with heat turned off', () => {
    const car = simulate({ engine: { thermal: { enabled: false } }, transmission: { thermal: { enabled: false } } });
    car.input.throttle = 1;
    run(car, 10);
    expect(car.temperatures).toMatchObject({ engine: 90, coolant: 90, transmission: 80 });
  });

  it('start over after a reset, while a repair only takes excess heat away', () => {
    const car = simulate();
    Object.assign(car.drivetrain.heat, { coolant: 130, transmission: 40 });
    car.repair();
    expect(car.temperatures).toMatchObject({ coolant: 90, transmission: 40 });
    car.reset();
    expect(car.temperatures).toMatchObject({ coolant: 90, transmission: 80 });
    expect(car.drivetrain.heat.torque).toBe(1);
  });
});

describe('brake fluid', () => {
  const stopWithLines = (temperature: number, config: CarConfigInput = {}): number => {
    const car = simulate(config, { speed: 30 });
    for (const w of car.wheels) w.brakeLineTemperature = temperature;
    car.input.brake = 1;
    const from = car.body.position.z;
    run(car, 15, () => car.forwardSpeed < 0.3);
    return car.body.position.z - from;
  };

  it('heats up long after the disc did', () => {
    const car = simulate({}, { speed: 40 });
    car.input.brake = 1;
    run(car, 4);
    const [disc, line] = [car.temperatures.brakes[0]!, car.temperatures.brakeLines[0]!];
    expect(disc).toBeGreaterThan(80);
    expect(line).toBeGreaterThan(22);
    expect(line).toBeLessThan(30);
    car.input.brake = 0;
    run(car, 30);
    expect(car.temperatures.brakeLines[0]!).toBeGreaterThan(line);
  });

  it('boils, which leaves little of the pedal, unless fade is off', () => {
    const normal = stopWithLines(150);
    expect(stopWithLines(300)).toBeGreaterThan(normal * 2);
    const noFade = { brakes: { fade: { enabled: false } } };
    expect(stopWithLines(300, noFade)).toBe(stopWithLines(150, noFade));
  });

  it('does not matter to the handbrake, which pulls a cable', () => {
    const torque = (temperature: number): number => {
      const car = simulate({}, { speed: 20 });
      for (const w of car.wheels) w.brakeLineTemperature = temperature;
      car.input.handbrake = 1;
      run(car, 0.05);
      return car.wheels[2]!.brakeTorque;
    };
    expect(torque(300)).toBeGreaterThan(1000);
    expect(torque(300)).toBeCloseTo(torque(22), 3);
  });
});

it('heat stays stable with absurd settings', () => {
  const car = simulate({
    engine: { thermal: { heatCapacity: 1e-3, coolantHeatCapacity: 1e-3, coolantContact: 1e9 } },
    transmission: { thermal: { heatCapacity: 1e-3, coolantContact: 1e9 } },
    brakes: { lines: { heatCapacity: 1e-3, discContact: 1e9 } },
  });
  car.input.throttle = 1;
  run(car, 5);
  const { engine, coolant, transmission, brakeLines } = car.temperatures;
  for (const t of [engine, coolant, transmission, ...brakeLines]) expect(Number.isFinite(t)).toBe(true);
});
