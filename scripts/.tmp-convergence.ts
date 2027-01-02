import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';

const make = (rate: number, input: CarConfigInput = {}, pose: {speed?:number} = {}) => {
  const car = new CarSimulation(resolveCarConfig(input, { simulation: { rate } }), new FlatWorld());
  car.reset({ position: new Vector3(), quaternion: new Quaternion(), ...pose });
  return car;
};
const run = (car: CarSimulation, sec: number, each?: (t:number)=>boolean|void) => {
  const dt = 1 / car.config.simulation.rate, n = Math.round(sec / dt);
  for (let i=1;i<=n;i++) { car.step(dt); if (each?.(i*dt)) return i*dt; }
  return n*dt;
};
const sprint = (rate: number, sub: number) => {
  const car = make(rate, { simulation: { tireSubsteps: sub } } as any);
  run(car, 0.5); car.input.throttle = 1;
  return run(car, 20, () => car.forwardSpeed >= 100/3.6);
};
const stopping = (rate: number, sub: number) => {
  const car = make(rate, { simulation: { tireSubsteps: sub } } as any, {speed: 100/3.6});
  run(car, 0.2); const z0 = car.body.position.z, v0 = car.forwardSpeed;
  car.input.brake = 1;
  run(car, 10, () => car.forwardSpeed < 0.3);
  return (car.body.position.z - z0) * (100/3.6/v0)**2;
};
const circle = (rate: number, sub: number) => {
  const speed = 80/3.6;
  const car = make(rate, { ...presets.gt, assists: { stabilityControl: false }, simulation: { tireSubsteps: sub } } as any, {speed});
  let grip = 0, lock = 0;
  run(car, 16, () => {
    lock = Math.min(1, lock + 0.07 / rate);
    Object.assign(car.input, { steer: lock, throttle: Math.max(0, Math.min(1, (speed - car.forwardSpeed)*0.8 + 0.15))});
    const yaw = Math.abs(car.body.angularVelocity.y);
    const g = yaw * car.body.velocity.length() / 9.81;
    if (g > grip) grip = g;
  });
  return {grip, speed: car.forwardSpeed};
};
const coast = (rate: number, sub: number) => {
  const car = make(rate, { ...presets.gt, transmission: { mode: 'manual' }, simulation: { tireSubsteps: sub } } as any, {speed: 100/3.6});
  run(car, 0.5); car.drivetrain.selectGear(0); run(car,0.3);
  const v0 = car.forwardSpeed;
  run(car, 5);
  return { v0, v1: car.forwardSpeed, ratio: car.forwardSpeed/v0, slip: car.wheels.map(w=>w.tire.slipRatio) };
};
for (const [rate, sub] of [[240,4],[480,4],[960,4],[2000,4],[240,8],[240,16],[960,8]] as const) {
  const t0 = performance.now();
  console.log(JSON.stringify({rate, sub, sprint: +sprint(rate,sub).toFixed(4), stop:+stopping(rate,sub).toFixed(4), circle: circle(rate,sub), coast: coast(rate,sub), ms: +(performance.now()-t0).toFixed(0)}));
}
