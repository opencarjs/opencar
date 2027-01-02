import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
for(const beamMass of [0,75,250,400]){
  const input:CarConfigInput={chassis:{mass:1690,frontWeight:0.55},suspension:{rear:{type:'leafSpring',beamMass}},tires:{front:{mass:36},rear:{mass:36}}};
  let cfg; try{cfg=resolveCarConfig(input);}catch(e){console.log('beam',beamMass,'invalid',String(e).slice(0,80));continue;}
  const car=new CarSimulation(cfg,new FlatWorld()); car.reset({position:new Vector3(),quaternion:new Quaternion()});
  for(let i=0;i<480;i++)car.step(1/240);
  const front=car.wheels[0].load+car.wheels[1].load, rear=car.wheels[2].load+car.wheels[3].load;
  console.log('beam',beamMass,'spec frontWeight',cfg.chassis.frontWeight,'actual',(front/(front+rear)).toFixed(4),'rel error %',(((front/(front+rear))/cfg.chassis.frontWeight-1)*100).toFixed(1),'front loads',car.wheels.slice(0,2).map(w=>w.load.toFixed(0)),'rear',car.wheels.slice(2).map(w=>w.load.toFixed(0)));
}
