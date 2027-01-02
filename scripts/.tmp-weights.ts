import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, unsprungMass } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
for (const name of Object.keys(presets) as (keyof typeof presets)[]) {
  const car = new CarSimulation(resolveCarConfig(presets[name]), new FlatWorld());
  car.reset({ position: new Vector3(), quaternion: new Quaternion() });
  for (let i=0;i<240*2;i++) car.step(1/240);
  const front = car.wheels[0].load + car.wheels[1].load, rear = car.wheels[2].load + car.wheels[3].load;
  const muf = unsprungMass(car.config,'front'), mur = unsprungMass(car.config,'rear');
  console.log(name, 'spec', car.config.chassis.frontWeight, 'actual', (front/(front+rear)).toFixed(4), 'rel err %', (((front/(front+rear))/car.config.chassis.frontWeight-1)*100).toFixed(2), 'loads', car.wheels.map(w=>w.load.toFixed(0)).join(','), 'unsprung f/r', muf, mur);
}
