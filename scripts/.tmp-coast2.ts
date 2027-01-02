import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const car = new CarSimulation(resolveCarConfig({transmission:{mode:'manual'},assists:{autoReverse:false},surfaces:{asphalt:{roughness:0}}}), new FlatWorld());
car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:40});
car.drivetrain.selectGear(0);
for(let i=0;i<240;i++) car.step(1/240);
const v0=car.forwardSpeed;
const fx=car.wheels.map(w=>w.tire.forceX);
const Fx=fx.reduce((a,b)=>a+b,0);
const sr=car['sprungRatio'];
const before=car.body.velocity.clone();
car.step(1/240);
const a=(car.body.velocity.z-before.z)*240;
console.log({v0, airDrag:car.air.drag, fx, Fx, sprungRatio:sr, expectedA:(Fx*sr + car.air.drag)/1380, actualA:a, loads:car.wheels.map(w=>w.load), spins:car.wheels.map(w=>w.spin), slips:car.wheels.map(w=>w.tire.slipRatio), dt:1/240});
// check body force after one step components? can't since integrate zeroes.
