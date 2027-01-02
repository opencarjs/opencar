import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const car = new CarSimulation(resolveCarConfig({transmission:{mode:'manual'},assists:{autoReverse:false},surfaces:{asphalt:{roughness:0}}}), new FlatWorld());
car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:40});
car.drivetrain.selectGear(0);
for(let i=0;i<240;i++) car.step(1/240);
const v0=car.forwardSpeed;
for(let k=0;k<5;k++){
  const s0=car.wheels[0].spin, f0=car.wheels[0].tire.forceX, r0=car.wheels[0].rotation, sl0=car.wheels[0].tire.slipRatio;
  const before=car.body.velocity.clone();
  car.step(1/240);
  console.log(k,{bodyDecel:(before.z-car.body.velocity.z)*240, spinDelta:car.wheels[0].spin-s0, fxBefore:f0, fxAfter:car.wheels[0].tire.forceX, rotDelta:car.wheels[0].rotation-r0, sl0, slAfter:car.wheels[0].tire.slipRatio, air:car.air.drag, load:car.wheels[0].load, compression:car.wheels[0].compression, hubSpeed:car.wheels[0].hubSpeed});
}
// print config moment
console.log({inertia:car.config.tires.front.inertia,radius:car.config.tires.front.radius,crr:car.config.tires.front.rollingResistance});
