import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { type PresetName, presets } from '../src/config/presets.js';
import { FlatWorld, type RayHit, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { kmh, run, simulate } from './helpers.js';

const names = Object.keys(presets) as PresetName[];

describe.each(names)('%s', (name) => {
  it('settles at its design height and stays put', () => {
    const car = simulate(presets[name]);
    run(car, 3);
    expect(car.body.velocity.length()).toBeLessThan(1e-3);
    const load = car.wheels.reduce((sum, w) => sum + w.load, 0);
    expect(load / (car.config.chassis.mass * 9.81)).toBeCloseTo(1, 1);
    expect(
      Math.hypot(
        car.body.position.x,
        car.body.position.z - car.config.chassis.wheelbase * (car.config.chassis.frontWeight - 0.5),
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
    expect(car.wheels[0]!.load).toBeGreaterThan(car.wheels[1]!.load * 1.3);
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
    const drive = (fps: number): number => {
      const car = simulate();
      Object.assign(car.input, { throttle: 0.8, steer: 0.2 });
      for (let i = 0; i < fps * 4; i++) car.advance(1 / fps);
      return car.position.length();
    };
    expect(drive(60)).toBe(drive(60));
    expect(drive(30)).toBeCloseTo(drive(120), 0);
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
});
