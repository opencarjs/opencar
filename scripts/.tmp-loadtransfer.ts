import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { presets } from '../src/config/presets.js';
for(const [name,base] of [['gt',{}],['hotHatch',presets.hotHatch],['pickup',presets.pickup]] as const){
  const settle=(car:CarSimulation)=>{for(let i=0;i<480;i++)car.step(1/240);};
  const run=(car:CarSimulation,s:number)=>{for(let i=0;i<Math.round(s*240);i++)car.step(1/240);};
  const st=new CarSimulation(resolveCarConfig(base as CarConfigInput),new FlatWorld()); st.reset({position:new Vector3(),quaternion:new Quaternion()}); settle(st);
  const staticFront=st.wheels[0].load+st.wheels[1].load, staticLeft=st.wheels[0].load+st.wheels[2].load;
  const car=new CarSimulation(resolveCarConfig({...base,assists:{stabilityControl:false}} as CarConfigInput),new FlatWorld());
  car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:35}); run(car,.5); car.input.brake=0.8; run(car,1.0);
  const v1=car.forwardSpeed; run(car,.1); const v2=car.forwardSpeed;
  const aLong=(v2-v1)/.1;
  const front=car.wheels[0].load+car.wheels[1].load;
  console.log(name,'brake','aLong',aLong.toFixed(2),'frontLoad',front.toFixed(0),'staticFront',staticFront.toFixed(0),'delta',(front-staticFront).toFixed(0));
  const tc=new CarSimulation(resolveCarConfig({...base,assists:{stabilityControl:false}} as CarConfigInput),new FlatWorld());
  tc.reset({position:new Vector3(),quaternion:new Quaternion(),speed:25}); run(tc,.5); tc.input.steer=0.5; tc.input.throttle=0.4; run(tc,1.5);
  const left=tc.wheels[0].load+tc.wheels[2].load, right=tc.wheels[1].load+tc.wheels[3].load;
  const yaw=tc.body.angularVelocity.y, latAcc=-yaw*tc.forwardSpeed;
  console.log(name,'turn','yaw',yaw.toFixed(3),'v',tc.forwardSpeed.toFixed(2),'latAcc',latAcc.toFixed(2),'left',left.toFixed(0),'right',right.toFixed(0),'deltaRminusL',(right-left).toFixed(0),'static delta',(st.wheels[1].load+st.wheels[3].load-staticLeft).toFixed(0));
  console.log('   geometry', {M:car.config.chassis.mass,h:car.config.chassis.centerOfMassHeight,wb:car.config.chassis.wheelbase,trackR:car.config.chassis.trackRear,trackF:car.config.chassis.trackFront,unsprungF:2*car.wheels[0].unsprung,unsprungR:2*car.wheels[2].unsprung,sprungRatio:car['sprungRatio'],bodyMass:car.body.mass});
}
