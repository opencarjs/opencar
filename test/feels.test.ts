import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PlaneGeometry, Vector3 } from 'three';

import { type FeelName, feels } from '../src/config/feels.js';
import { resolveCarConfig } from '../src/config/index.js';
import { type PresetName, presets } from '../src/config/presets.js';
import { CarSimulation, type Pose } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { run } from './helpers.js';

const make = (preset: PresetName, feel: FeelName | null, pose: Pose = {}, world: VehicleWorld = new FlatWorld()) => {
  const car = new CarSimulation(resolveCarConfig(presets[preset], feel ? feels[feel] : {}), world);
  car.reset(pose);
  return car;
};
const stop = (feel: FeelName | null): number => {
  const car = make('gt', feel, { speed: 28 });
  car.input.brake = 1;
  run(car, 6, () => car.forwardSpeed < 0.3);
  return car.body.position.z;
};
const crash = (feel: FeelName): { dent: number; lost: number } => {
  const wall = new Mesh(new BoxGeometry(30, 4, 2)),
    ground = new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2));
  wall.position.set(0, 2, 10);
  const car = make('gt', feel, { speed: 18 }, new MeshWorld(new Group().add(ground, wall)));
  run(car, 0.8);
  return {
    dent: car.softBody!.maxDamage,
    lost: Object.values(car.state.getState().body).filter((state) => state !== 'intact').length,
  };
};
/** Throws the car into a slide and tries to keep it at about 30 degrees. Returns for how many seconds that works. */
const slide = (preset: PresetName, feel: FeelName | null): number => {
  const car = make(preset, feel, { speed: 20 }),
    side = new Vector3(),
    ahead = new Vector3();
  let held = 0;
  run(car, 6, (time) => {
    const { quaternion, velocity, angularVelocity } = car.body,
      speed = velocity.length();
    side.set(1, 0, 0).applyQuaternion(quaternion);
    ahead.set(0, 0, 1).applyQuaternion(quaternion);
    const angle = Math.atan2(velocity.dot(side), velocity.dot(ahead));
    if (time < 0.7) {
      Object.assign(car.input, { steer: -1, handbrake: +(time > 0.15 && time < 0.55), throttle: time > 0.5 ? 1 : 0.3 });
      return false;
    }
    const turning = angularVelocity.y - 7 / Math.max(3, speed);
    Object.assign(car.input, {
      handbrake: 0,
      steer: Math.max(-1, Math.min(1, -1.1 * angle + 1.6 * (-0.55 - angle) + 0.45 * turning)),
      throttle: Math.max(0.15, Math.min(1, 0.65 + 1.6 * (0.55 - Math.abs(angle)))),
    });
    if (Math.abs(angle) > 0.2 && Math.abs(angle) < 1.15 && speed > 5) held += 1 / 240;
    // Spun.
    return Math.abs(angle) > 1.6;
  });
  return held;
};

describe('feels', () => {
  it('go on top of every car', () => {
    for (const preset of Object.keys(presets) as PresetName[])
      for (const feel of Object.keys(feels) as FeelName[]) {
        const car = make(preset, feel);
        expect(car.config.chassis.mass).toBe(make(preset, null).config.chassis.mass);
        car.input.throttle = 0.5;
        run(car, 1);
        expect(car.forwardSpeed).toBeGreaterThan(1);
      }
  });

  it('grip more the less serious they are', () => {
    const real = stop(null),
      simcade = stop('simcade'),
      arcade = stop('arcade');
    expect(simcade).toBeLessThan(real - 2);
    expect(arcade).toBeLessThan(simcade - 2);
    expect(stop('simulation')).toBeCloseTo(real, 1);
  });

  it('crumple as much as they promise', () => {
    const [arcade, simcade, simulation, soft] = [
      crash('arcade'),
      crash('simcade'),
      crash('simulation'),
      crash('crash'),
    ];
    expect(arcade.dent).toBeLessThan(0.15);
    expect(arcade.lost).toBe(0);
    expect(simcade.dent).toBeGreaterThan(arcade.dent);
    expect(simcade.lost).toBeGreaterThan(0);
    expect(simulation.dent).toBeGreaterThan(simcade.dent);
    expect(soft.dent).toBeGreaterThan(simulation.dent * 1.4);
    expect(soft.lost).toBeGreaterThan(simcade.lost);
  });

  it('drift for as long as the driver likes', () => {
    for (const preset of ['gt', 'muscle', 'rally'] as const) expect(slide(preset, 'drift')).toBeGreaterThan(4.3);
    expect(slide('gt', null)).toBeLessThan(2);
  });
});
