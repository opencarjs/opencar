import { Quaternion, Vector3 } from 'three';

import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { CarSimulation, type Pose } from '../src/physics/CarSimulation.js';
import { FlatWorld, type VehicleWorld } from '../src/world/VehicleWorld.js';

export const STEP = 1 / 240;
export const kmh = (v: number): number => v * 3.6;

export function simulate(
  config: CarConfigInput = {},
  pose: Pose = {},
  world: VehicleWorld = new FlatWorld(),
): CarSimulation {
  const car = new CarSimulation(resolveCarConfig(config), world);
  car.reset({ position: new Vector3(), quaternion: new Quaternion(), ...pose });
  return car;
}

/** Steps the car, until `each` returns true. Returns the time simulated. */
export function run(car: CarSimulation, seconds: number, each?: (time: number) => boolean | void): number {
  const steps = Math.round(seconds / STEP);
  for (let i = 1; i <= steps; i++) {
    car.step(STEP);
    if (each?.(i * STEP)) return i * STEP;
  }
  return steps * STEP;
}
