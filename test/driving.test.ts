import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { extendCarConfig, sprungFrontWeight } from '../src/config/index.js';
import { type PresetName, presets } from '../src/config/presets.js';
import { FlatWorld, type RayHit, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { kmh, run, simulate, STEP } from './helpers.js';

const names = Object.keys(presets) as PresetName[];

describe.each(names)('%s', (name) => {
  it('settles at its design height and stays put', () => {
    const car = simulate(presets[name]);
    run(car, 3);
    expect(car.body.velocity.length()).toBeLessThan(1e-3);
    const load = car.wheels.reduce((sum, w) => sum + w.load, 0);
    for (const w of car.wheels) expect(Math.abs(w.compression + w.suspension.rideHeight)).toBeLessThan(0.004);
    const { front, rear } = car.config.suspension;
    // That of the body, which has to stand for the wheels as well.
    const { mass, centerOfMassHeight } = car.config.chassis;
    const height = (centerOfMassHeight * mass) / car.body.mass + (front.rideHeight + rear.rideHeight) / 2;
    expect(Math.abs(car.body.position.y - height)).toBeLessThan(0.004);
    expect(load / (car.config.chassis.mass * 9.81)).toBeCloseTo(1, 1);
    expect(
      Math.hypot(
        car.body.position.x,
        car.body.position.z - car.config.chassis.wheelbase * (sprungFrontWeight(car.config) - 0.5),
      ),
    ).toBeLessThan(0.01);
  });

  it('accelerates and brakes like a road car, in a straight line', () => {
    const car = simulate(presets[name]);
    run(car, 0.5);
    car.input.throttle = 1;
    const time = run(car, 15, () => kmh(car.forwardSpeed) >= 100);
    expect(time).toBeGreaterThan(3);
    expect(time).toBeLessThan(8);
    expect(Math.abs(car.body.position.x)).toBeLessThan(2);
    Object.assign(car.input, { throttle: 0, brake: 1 });
    const from = car.body.position.z;
    run(car, 8, () => car.forwardSpeed < 0.3);
    expect(car.body.position.z - from).toBeGreaterThan(30);
    expect(car.body.position.z - from).toBeLessThan(50);
  });
});

describe('handling', () => {
  it('steers right for positive input and leans outwards', () => {
    const car = simulate({}, { speed: 18 });
    car.input.steer = 0.3;
    run(car, 1.5);
    expect(car.body.angularVelocity.y).toBeLessThan(-0.1);
    expect(car.body.position.x).toBeLessThan(-1);
    expect(car.wheels[0].load).toBeGreaterThan(car.wheels[1].load * 1.3);
  });

  it('loses cornering grip on ice', () => {
    const turn = (surface: string): number => {
      const car = simulate({}, { speed: 15 }, new FlatWorld(0, surface));
      car.input.steer = 0.5;
      run(car, 2);
      return Math.abs(car.body.angularVelocity.y);
    };
    expect(turn('ice')).toBeLessThan(turn('asphalt') * 0.5);
  });

  it('holds still on a slope with the handbrake on', () => {
    const normal = new Vector3(0, 1, -0.2).normalize();
    const slope: VehicleWorld = {
      raycast(origin: Vector3, direction: Vector3, max: number, hit: RayHit): boolean {
        const d = -origin.dot(normal) / direction.dot(normal);
        if (!(d >= 0 && d <= max)) return false;
        hit.distance = d;
        hit.normal.copy(normal);
        return true;
      },
    };
    const car = simulate({}, { quaternion: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), normal) }, slope);
    car.input.handbrake = 1;
    run(car, 2);
    const from = car.body.position.clone();
    run(car, 4);
    expect(car.body.position.distanceTo(from)).toBeLessThan(0.02);
  });

  it('reverses when the brake is held at a standstill, then drives off again', () => {
    const car = simulate();
    car.input.brake = 1;
    run(car, 3);
    expect(car.forwardSpeed).toBeLessThan(-2);
    Object.assign(car.input, { brake: 0, throttle: 1 });
    run(car, 5);
    expect(car.forwardSpeed).toBeGreaterThan(3);
  });

  it('shifts up through the gears and announces each one', () => {
    const car = simulate(),
      gears: number[] = [];
    car.on('shift', ({ to }) => void gears.push(to));
    car.input.throttle = 1;
    run(car, 14);
    expect(gears.slice(0, 3)).toEqual([2, 3, 4]);
    expect(car.drivetrain.rpm).toBeLessThan(car.config.engine.limiterRpm * 1.05);
  });

  it('stalls without a clutch when the automatic clutch is off', () => {
    const car = simulate({ transmission: { mode: 'manual', autoClutch: false } });
    let stalled = false;
    car.on('stall', () => void (stalled = true));
    car.input.brake = 1;
    car.drivetrain.selectGear(1);
    run(car, 2);
    expect(stalled).toBe(true);
    car.input.clutch = 1;
    car.drivetrain.startEngine();
    run(car, 2);
    expect(car.drivetrain.rpm).toBeGreaterThan(700);
  });

  it('gives the same result every time and at any frame rate', () => {
    const drive = (fps: number): number[] => {
      const car = simulate();
      Object.assign(car.input, { throttle: 0.8, steer: 0.2 });
      for (let i = 0; i < fps * 4; i++) car.advance(1 / fps);
      const { position, quaternion, body, drivetrain } = car;
      return [...position, ...quaternion, ...body.velocity, ...body.angularVelocity, drivetrain.rpm / 1000];
    };
    const reference = drive(60);
    expect(drive(60)).toEqual(reference);
    for (const fps of [30, 75, 120]) {
      const other = drive(fps);
      // Rounding may leave one fixed step more or less in the accumulator: 1/240 s at about 15 m/s.
      reference.forEach((value, i) =>
        expect(Math.abs(value - other[i]!), `value ${i} at ${fps} fps`).toBeLessThan(0.1),
      );
    }
  });

  it('retunes while driving without a jolt', () => {
    const car = simulate({}, { speed: 25 });
    run(car, 1);
    const before = car.body.velocity.length(),
      y = car.body.position.y;
    car.configure({
      ...car.config,
      suspension: { ...car.config.suspension, front: { ...car.config.suspension.front, springRate: 70_000 } },
    });
    run(car, 0.5);
    expect(Math.abs(car.body.velocity.length() - before)).toBeLessThan(1);
    expect(Math.abs(car.body.position.y - y)).toBeLessThan(0.02);
  });

  it('stays finite under absurd input', () => {
    const car = simulate(presets.rally, {
      position: new Vector3(0, 6, 0),
      quaternion: new Quaternion(0.5, 0.5, 0.5, 0.5),
      speed: 90,
    });
    Object.assign(car.input, { throttle: 9, steer: -40, brake: 3, handbrake: 2 });
    run(car, 6);
    expect(Number.isFinite(car.body.position.length() + car.body.angularVelocity.length())).toBe(true);
    expect(car.body.position.y).toBeGreaterThan(-0.5);
  });

  it('survives losing the gear it is shifting into', () => {
    const car = simulate({}, { speed: 40 });
    car.drivetrain.selectGear(6);
    car.step(STEP);
    car.configure(extendCarConfig(car.config, { transmission: { gears: [3.6, 2.2, 1.5] } }));
    run(car, 1);
    expect(car.drivetrain.gear).toBeLessThanOrEqual(3);
    expect(Number.isFinite(car.drivetrain.rpm + car.body.velocity.length())).toBe(true);
  });

  it('stability control cannot outbrake faded discs', () => {
    const torque = (temperature: number): number => {
      const car = simulate({ assists: { stabilityControl: true } }, { speed: 25 });
      for (const w of car.wheels) w.brakeTemperature = temperature;
      car.step(STEP);
      car.body.angularVelocity.y = 1.5;
      car.step(STEP);
      return Math.max(...car.wheels.map((w) => w.brakeTorque));
    };
    const fresh = torque(200);
    expect(fresh).toBeGreaterThan(500);
    expect(torque(900) / fresh).toBeCloseTo(0.32, 1);
  });
});

describe('reset', () => {
  it('reports the speed it was given at once, in a fitting gear', () => {
    const car = simulate({}, { speed: 40 });
    expect(car.forwardSpeed).toBe(40);
    expect(car.drivetrain.gear).toBeGreaterThan(2);
    run(car, 0.5);
    expect(car.forwardSpeed).toBeGreaterThan(38);
  });

  it('rolls backwards in reverse', () => {
    const car = simulate({}, { speed: -5 });
    expect(car.forwardSpeed).toBe(-5);
    expect(car.drivetrain.gear).toBe(-1);
    expect(car.drivetrain.rpm).toBeGreaterThan(1500);
    run(car, 0.3);
    expect(car.forwardSpeed).toBeLessThan(-4);
  });

  it.each([-0.05, 0, 0.1])('puts the wheels on the ground with a ride height of %d m', (rideHeight) => {
    const car = simulate({ suspension: { front: { rideHeight }, rear: { rideHeight } } });
    car.step(STEP);
    for (const w of car.wheels) expect(w.load / (w.staticLoad + w.tireConfig.mass * 9.81)).toBeCloseTo(1, 0);
  });

  it('forgets everything about the drive before it', () => {
    const car = simulate({}, { speed: 45 });
    Object.assign(car.input, { throttle: 1, steer: 0.4 });
    run(car, 2);
    for (const w of car.wheels) w.brakeTemperature = 900;
    car.step(STEP);
    Object.assign(car.input, { throttle: 0, steer: 0 });
    car.reset({ position: new Vector3(0, 30, 0), quaternion: new Quaternion() });
    expect([car.drivetrain.shaftSpeed, car.drivetrain.clutchEngagement]).toEqual([0, 0]);
    for (const w of car.wheels) {
      expect([w.deflection, w.grounded]).toEqual([0, false]);
      expect(w.brakeFade).toBeCloseTo(0.9, 1);
    }
  });
});
