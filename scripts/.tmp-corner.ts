import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const make = (input: CarConfigInput = {}, speed=0) => {
  const car = new CarSimulation(resolveCarConfig(input), new FlatWorld());
  car.reset({ position: new Vector3(), quaternion: new Quaternion(), speed });
  return car;
};
const run = (car: CarSimulation, sec: number, each?: (t:number)=>boolean|void) => {
  const dt = 1/240, n=Math.round(sec/dt);
  for(let i=1;i<=n;i++){car.step(dt); if(each?.(i*dt)) return i*dt;}
  return n*dt;
};
// Hold a steady turn with speed and steer controller, report last state
for (const preset of ['gt','hotHatch','muscle'] as const) {
  const speed = 80/3.6;
  const car = make({...presets[preset], assists:{stabilityControl:false}} as CarConfigInput, speed);
  let lock=0;
  run(car, 14, () => {
    lock=Math.min(1,lock+0.07/240);
    Object.assign(car.input,{steer:lock, throttle: Math.max(0,Math.min(1,(speed-car.forwardSpeed)*0.8+0.15))});
  });
  console.log('\nPRESET', preset, 'speed', car.forwardSpeed, 'lock', lock, 'steer', car.steerAngle, 'yaw', car.body.angularVelocity.y, 'g', car.body.angularVelocity.y*car.body.velocity.length()/9.81);
  for (const w of car.wheels) {
    const t=w.tire;
    console.log(w.index, w.axle, 'load',w.load.toFixed(0),'gripFactor', (w.load? Math.hypot(t.forceX,t.forceY)/w.load:0).toFixed(3), 'Fx',t.forceX.toFixed(0),'Fy',t.forceY.toFixed(0),'slipRatio',t.slipRatio.toFixed(4),'slipAngleDeg',(t.slipAngle*180/Math.PI).toFixed(2),'slip',t.slip.toFixed(3),'camberDeg',(w.camber*180/Math.PI).toFixed(2),'comp',w.compression.toFixed(4),'spin',w.spin.toFixed(2),'vx', w.hit.distance?.toFixed(2));
  }
  console.log('body roll deg', Math.asin(new Vector3(1,0,0).applyQuaternion(car.body.quaternion).y)*180/Math.PI, 'pitch', Math.asin(new Vector3(0,0,1).applyQuaternion(car.body.quaternion).y)*180/Math.PI);
}
