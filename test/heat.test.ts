import { describe, expect, it } from 'bun:test';

import { Color } from 'three';

import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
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
    const car = simulate({ assists: { tractionControl: false }, tires: { rear: { wear: { rate: 0.2 } } } });
    Object.assign(car.input, { throttle: 1, brake: 0.3 });
    run(car, 5);
    expect(car.wheels[2]!.tire.temperature).toBeGreaterThan(car.wheels[0]!.tire.temperature + 5);
    expect(car.wheels[2]!.tire.wear).toBeGreaterThan(0);
    expect(car.wheels[0]!.tire.wear).toBe(0);
  });
});
