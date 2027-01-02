import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { presets } from '../src/config/presets.js';
for(const [name,base] of [['gt',{}],['hotHatch',presets.hotHatch],['pickup',presets.pickup],['rally',presets.rally]] as const){
  const cfg=resolveCarConfig({...base,assists:{stabilityControl:false}} as CarConfigInput);
  const car=new CarSimulation(cfg,new FlatWorld());
  car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:25});
  for(let i=0;i<120;i++)car.step(1/240);
  car.input.steer=.5; car.input.throttle=.35;
  for(let i=0;i<480;i++)car.step(1/240); // settle
  // measure over one step
  const v0=car.body.velocity.clone(), q0=car.body.quaternion.clone(), av0=car.body.angularVelocity.clone();
  const leftQ=new Vector3(1,0,0).applyQuaternion(q0), fwd=new Vector3(0,0,1).applyQuaternion(q0), up=new Vector3(0,1,0).applyQuaternion(q0);
  car.step(1/240); const dt=1/240;
  const dv=car.body.velocity.clone().sub(v0).divideScalar(dt);
  const accel=car.body.velocity.clone().sub(v0).divideScalar(dt);
  const latAcc=accel.dot(leftQ), longAcc=accel.dot(fwd), yawAcc=(car.body.angularVelocity.y-av0.y)/dt;
  const left=car.wheels[0].load+car.wheels[2].load, right=car.wheels[1].load+car.wheels[3].load;
  const diff=left-right;
  const M=cfg.chassis.mass, h=cfg.chassis.centerOfMassHeight, t=(cfg.chassis.trackFront+cfg.chassis.trackRear)/2;
  const sr=car['sprungRatio'], Ms=car.body.mass, Mu=M-Ms;
  const uf=2*car.wheels[0].unsprung, ur=2*car.wheels[2].unsprung;
  const huf=cfg.tires.front.radius - (car.wheels[0].staticLoad+car.wheels[0].unsprung*9.81)/cfg.tires.front.verticalStiffness;
  const hur=cfg.tires.rear.radius - (car.wheels[2].staticLoad+car.wheels[2].unsprung*9.81)/cfg.tires.rear.verticalStiffness;
  // physical expected total lateral load difference (left-right) = 2*(Ms*latAcc*h + uf*latAcc*huf + ur*latAcc*hur)/t (assuming positive latAcc left? left turn gives positive yaw and latAcc left; diff left-right should positive)
  const expected=2*(Ms*latAcc*h + uf*latAcc*huf + ur*latAcc*hur)/t;
  const sprungOnly=2*(Ms*latAcc*h)/t;
  console.log(name,{speed:+car.forwardSpeed.toFixed(2), yaw:+car.body.angularVelocity.y.toFixed(3), yawAcc:+yawAcc.toFixed(2), latAcc:+latAcc.toFixed(2), longAcc:+longAcc.toFixed(2), loadDiff:+diff.toFixed(0), expectedPhysical:+expected.toFixed(0), sprungOnly:+sprungOnly.toFixed(0), errPct:+((diff/expected-1)*100).toFixed(1), errVsSprung:+((diff/sprungOnly-1)*100).toFixed(1), M,Ms,uf,ur,huf:+huf.toFixed(3),hur:+hur.toFixed(3),t});
}
