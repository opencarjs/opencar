import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const stop=(rate:number,abs:boolean)=>{const car=new CarSimulation(resolveCarConfig({simulation:{rate},assists:{abs,autoReverse:false}}),new FlatWorld()); car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:100/3.6}); const dt=1/rate; for(let i=0;i<Math.round(.2*rate);i++)car.step(dt); const z0=car.body.position.z,v=car.forwardSpeed; car.input.brake=1; let n=0; for(;n<rate*12;n++){car.step(dt); if(car.forwardSpeed<.3)break;} return {dist:+((car.body.position.z-z0)*(100/3.6/v)**2).toFixed(2), time:+((n+1)*dt).toFixed(3)};};
for(const rate of [80,120,160,240,480,960,2000]) console.log(rate, 'ABS',stop(rate,true), 'noABS',stop(rate,false));
