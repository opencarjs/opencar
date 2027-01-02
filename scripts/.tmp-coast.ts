import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
for (const speed of [10,20,30,40]) {
  const car = new CarSimulation(resolveCarConfig({transmission:{mode:'manual'},assists:{autoReverse:false},surfaces:{asphalt:{roughness:0}}}), new FlatWorld());
  car.reset({position:new Vector3(),quaternion:new Quaternion(),speed});
  car.drivetrain.selectGear(0);
  for(let i=0;i<30;i++) car.step(1/240);
  const v0=car.forwardSpeed; const dt=0.25;
  for(let i=0;i<60;i++) car.step(1/240);
  const a=(car.forwardSpeed-v0)/dt;
  const drag=0.5*1.2*car.config.aero.dragArea*v0*v0;
  const roll=(car.config.tires.front.rollingResistance+car.config.tires.rear.rollingResistance)/2*car.body.mass*9.81; // approx
  const tireRoll=car.wheels.reduce((s,w)=>s+w.surface.rollingResistance*w.load,0);
  console.log(speed, 'a',a.toFixed(4),'expected aero',(-drag/1380).toFixed(4),'aero+CrrN',(-(drag+162)/1380).toFixed(4),'N',car.wheels.map(w=>w.load.toFixed(0)).join(','),'slip',car.wheels.map(w=>w.tire.slipRatio.toFixed(5)).join(','));
}
