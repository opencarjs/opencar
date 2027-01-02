import { describe, expect, it } from 'bun:test';

import { Vector3 } from 'three';

import type { CarConfigInput } from '../src/config/index.js';
import { type PresetName, presets } from '../src/config/presets.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { run, simulate } from './helpers.js';

/**
 * Keeps the presets close to what magazines measured for comparable cars: a 3.0 turbo coupe, a front-drive hot
 * hatch, a 6.2 V8 and a homologation special. Wide on purpose: these catch accidents, not fine tuning.
 */
const sprint = (preset: PresetName): number => {
  const car = simulate(presets[preset]);
  run(car, 0.5);
  car.input.throttle = 1;
  return run(car, 12, () => car.forwardSpeed >= 100 / 3.6);
};
const stop = (config: CarConfigInput): number => {
  const car = simulate(config, { speed: 100 / 3.6 });
  run(car, 0.2);
  const { z } = car.body.position,
    v = car.forwardSpeed;
  car.input.brake = 1;
  run(car, 8, () => car.forwardSpeed < 0.3);
  // As if it had been exactly 100.
  return (car.body.position.z - z) * (100 / 3.6 / v) ** 2;
};
/** Drives a circle at 80 km/h with more and more lock. Returns grip in g, and how much the car runs wide, in deg/g. */
const circle = (preset: PresetName): { grip: number; understeer: number } => {
  const speed = 80 / 3.6,
    car = simulate({ ...presets[preset], assists: { stabilityControl: false } }, { speed }),
    { wheelbase } = car.config.chassis;
  const samples: [g: number, extra: number][] = [];
  let grip = 0,
    lock = 0;
  run(car, 16, () => {
    lock = Math.min(1, lock + 0.07 / 240);
    Object.assign(car.input, {
      steer: lock,
      throttle: Math.max(0, Math.min(1, (speed - car.forwardSpeed) * 0.8 + 0.15)),
    });
    const yaw = Math.abs(car.body.angularVelocity.y),
      g = (yaw * car.body.velocity.length()) / 9.81;
    grip = Math.max(grip, g);
    const turned = (-(car.wheels[0].steerAngle + car.wheels[1].steerAngle) / 2) * (180 / Math.PI),
      needed = ((wheelbase * yaw) / Math.max(1, car.forwardSpeed)) * (180 / Math.PI);
    if (g > 0.1 && g < 0.4) samples.push([g, turned - needed]);
  });
  const n = samples.length,
    mx = samples.reduce((s, [g]) => s + g, 0) / n,
    my = samples.reduce((s, [, e]) => s + e, 0) / n;
  const slope =
    samples.reduce((s, [g, e]) => s + (g - mx) * (e - my), 0) / samples.reduce((s, [g]) => s + (g - mx) ** 2, 0);
  return { grip, understeer: slope };
};

describe('the presets perform like real cars', () => {
  it('from 0 to 100 km/h', () => {
    expect(sprint('gt')).toBeWithin(4.4, 5.8);
    expect(sprint('hotHatch')).toBeWithin(5, 6.5);
    expect(sprint('muscle')).toBeWithin(4, 5.5);
    expect(sprint('rally')).toBeWithin(3.3, 5);
    expect(sprint('pickup')).toBeWithin(6, 8.5);
  });

  it('from 100 km/h to a stop, in a shorter distance with ABS than without', () => {
    for (const preset of ['gt', 'hotHatch', 'muscle'] as const) {
      const metres = stop(presets[preset]);
      expect(metres).toBeWithin(33, 40);
      expect(metres).toBeLessThan(stop({ ...presets[preset], assists: { abs: false } }) - 3);
    }
  });

  it('on a skidpad, and push gently before they let go', () => {
    for (const preset of Object.keys(presets) as PresetName[]) {
      const { grip, understeer } = circle(preset);
      // Magazines measure 0.75 to 0.85 g with pickups.
      if (preset === 'pickup') expect(grip).toBeWithin(0.74, 0.88);
      else expect(grip).toBeWithin(0.9, 1.1);
      expect(understeer).toBeWithin(0.8, 4);
    }
  });
});

it('gives enough lock to catch a slide at speed', () => {
  const car = simulate({}, { speed: 30 });
  run(car, 0.1);
  const straight = (() => {
    car.input.steer = -1;
    run(car, 0.4);
    return car.steerAngle;
  })();
  const sliding = simulate({}, { speed: 30 });
  run(sliding, 0.1);
  // The car moves 25 degrees further to the left than it points.
  sliding.body.velocity.set(30 * Math.sin(0.44), 0, 30 * Math.cos(0.44));
  sliding.input.steer = -1;
  run(sliding, 0.15);
  expect(sliding.steerAngle).toBeGreaterThan(straight * 1.3);
});

it('keeps the nose up under braking with sloped links', () => {
  const dive = (antiPitch: number): number => {
    const car = simulate({ suspension: { front: { antiPitch }, rear: { antiPitch } } }, { speed: 30 });
    run(car, 0.3);
    car.input.brake = 0.6;
    run(car, 0.8);
    return car.wheels[0].compression - car.wheels[2].compression;
  };
  expect(dive(0.2)).toBeLessThan(dive(0) - 0.004);
});

describe('calm steering', () => {
  const sideways = (car: CarSimulation): number => {
    const side = new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion),
      ahead = new Vector3(0, 0, 1).applyQuaternion(car.body.quaternion);
    return Math.abs(Math.atan2(car.body.velocity.dot(side), car.body.velocity.dot(ahead))) * (180 / Math.PI);
  };
  const hold = (car: CarSimulation, speed: number): void => {
    car.input.throttle = Math.max(0, Math.min(1, (speed - car.forwardSpeed) * 0.8 + 0.2));
  };
  const widest = (preset: PresetName, speed: number, steer: (time: number) => number): number => {
    const car = simulate({ ...presets[preset], assists: { stabilityControl: true } }, { speed });
    let most = 0;
    run(car, 3.5, (time) => {
      car.input.steer = steer(time);
      hold(car, speed);
      most = Math.max(most, sideways(car));
      return false;
    });
    return most;
  };

  it('does not spin from a quick flick to both sides, at any speed', () => {
    for (const preset of Object.keys(presets) as PresetName[])
      for (const speed of [25, 40, 55])
        expect(widest(preset, speed, (t) => (t < 0.5 ? 1 : t < 1 ? -1 : 0))).toBeLessThan(25);
  });

  it('keeps the default car in line through a fast corner, even without help', () => {
    for (const speed of [25, 40, 55]) {
      const car = simulate({ assists: { stabilityControl: false } }, { speed });
      let most = 0;
      run(car, 3, () => {
        car.input.steer = 0.6;
        hold(car, speed);
        most = Math.max(most, sideways(car));
        return false;
      });
      expect(most).toBeLessThan(12);
    }
  });

  it('bends the input as told', () => {
    const angle = (steer: number, curve?: readonly (readonly [number, number])[]): number => {
      const car = simulate(curve ? { steering: { curve } } : {});
      car.input.steer = steer;
      run(car, 1);
      return car.steerAngle;
    };
    const gentle = [
      [0, 0],
      [0.5, 0.2],
      [1, 1],
    ] as const;
    expect(angle(0.5, gentle)).toBeCloseTo(angle(0.2), 5);
    expect(angle(-0.5, gentle)).toBeCloseTo(-angle(0.5, gentle), 5);
    expect(angle(1, gentle)).toBeCloseTo(angle(1), 5);
    expect(angle(0, gentle)).toBeCloseTo(0, 9);
  });

  it('turns the wheels as fast as told, against speed', () => {
    const after = (speed: number, response: readonly (readonly [number, number])[]): number => {
      const car = simulate({ steering: { response, speedLimit: [[0, 0.2]] } }, { speed });
      car.input.steer = 1;
      run(car, 0.1);
      return Math.abs(car.steerAngle) / (35 * 0.2 * (Math.PI / 180));
    };
    const slower = [
      [0, 5],
      [40, 2],
    ] as const;
    expect(after(0, slower)).toBeCloseTo(0.5, 1);
    expect(after(40, slower)).toBeCloseTo(0.2, 1);
  });

  it('leaves the handbrake to whoever pulls it', () => {
    const turn = (stabilityControl: boolean): number => {
      const car = simulate({ assists: { stabilityControl } }, { speed: 18 });
      Object.assign(car.input, { steer: 1, handbrake: 1 });
      run(car, 1.2);
      return sideways(car);
    };
    expect(turn(true)).toBeGreaterThan(20);
    expect(turn(true)).toBeCloseTo(turn(false), 5);
  });
});

it('leans like a sporty road car, not like a boat', () => {
  for (const [preset, most] of [
    ['gt', 2.7],
    ['hotHatch', 2.7],
    ['muscle', 3.5],
  ] as const) {
    const car = simulate(presets[preset], { speed: 28 });
    let roll = 0;
    run(car, 3, () => {
      car.input.steer = 0.6;
      car.input.throttle = Math.max(0, Math.min(1, (28 - car.forwardSpeed) * 0.8 + 0.2));
      roll = Math.max(roll, Math.abs(Math.asin(new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion).y)));
      return false;
    });
    expect((roll * 180) / Math.PI).toBeWithin(1, most);
  }
});

it('answers to the steering without delay', () => {
  for (const [speed, most] of [
    [14, 0.11],
    [28, 0.09],
    [45, 0.075],
  ] as const) {
    const car = simulate({}, { speed });
    run(car, 0.3);
    car.input.steer = 0.4;
    const turning: number[] = [];
    run(car, 1.2, () => {
      car.input.throttle = Math.max(0, Math.min(1, (speed - car.forwardSpeed) * 0.8 + 0.2));
      turning.push(Math.abs(car.body.angularVelocity.y));
      return false;
    });
    const end = turning.at(-1)!;
    expect(turning.findIndex((rate) => rate >= end / 2) / 240).toBeLessThan(most);
  }
});

it('takes full throttle in a corner without going sideways', () => {
  for (const preset of ['gt', 'muscle', 'hotHatch'] as const)
    for (const speed of [12, 20, 30]) {
      const car = simulate({ ...presets[preset], assists: { stabilityControl: false } }, { speed });
      car.input.steer = 0.5;
      run(car, 1.2, () => {
        car.input.throttle = Math.max(0, Math.min(1, (speed - car.forwardSpeed) * 0.8 + 0.2));
        return false;
      });
      car.input.throttle = 1;
      const before = car.forwardSpeed;
      let most = 0;
      run(car, 1.5, () => {
        const side = new Vector3(1, 0, 0).applyQuaternion(car.body.quaternion);
        most = Math.max(most, Math.abs(Math.atan2(car.body.velocity.dot(side), car.forwardSpeed)));
        return false;
      });
      expect((most * 180) / Math.PI).toBeLessThan(8);
      // It still has to pull, if only a little where the corner needs nearly all the grip.
      expect(car.forwardSpeed).toBeGreaterThan(before + 0.6);
    }
});
