import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const car = new CarSimulation(resolveCarConfig({assists:{autoReverse:false}}), new FlatWorld());
car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:100/3.6});
for(let i=0;i<48;i++) car.step(1/240);
car.input.brake=1;
let minSlip=0,maxSlip=0,sumSlip=0,n=0, lockedFrames=0, absMin=1;
let tStop=0; const z0=car.body.position.z;
for(let i=0;i<240*8;i++){
  car.step(1/240);
  const w=car.wheels[0];
  if(car.forwardSpeed>1){
    const sl=w.tire.slipRatio;
    minSlip=Math.min(minSlip,sl); maxSlip=Math.max(maxSlip,sl); sumSlip+=sl; n++;
    if(w.spin*car.config.tires.front.radius < 0.04*car.forwardSpeed) lockedFrames++;
    absMin=Math.min(absMin,w.absRelease);
  }
  if(car.forwardSpeed<0.3 && !tStop){tStop=(i+1)/240;break;}
}
console.log({stopDist:car.body.position.z-z0,tStop,minSlip,maxSlip,avgSlip:sumSlip/n,lockedFrames,absMin, decel:(100/3.6)/tStop/9.81});
// trace around 1.5s
const c2 = new CarSimulation(resolveCarConfig({assists:{autoReverse:false}}), new FlatWorld());
c2.reset({position:new Vector3(),quaternion:new Quaternion(),speed:100/3.6});
for(let i=0;i<48;i++) c2.step(1/240); c2.input.brake=1;
for(let i=0;i<240*2;i++){ c2.step(1/240); if(i%24===0){const w=c2.wheels[0]; console.log((i/240).toFixed(2), 'v',c2.forwardSpeed.toFixed(1),'slip',w.tire.slipRatio.toFixed(3),'abs',w.absRelease.toFixed(3),'spin',w.spin.toFixed(1),'Fx',w.tire.forceX.toFixed(0));}}
