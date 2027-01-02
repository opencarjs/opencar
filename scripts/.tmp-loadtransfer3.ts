import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { presets } from '../src/config/presets.js';
for(const [name,base] of [['gt',{}],['hotHatch',presets.hotHatch],['pickup',presets.pickup]] as const){
  const cfg=resolveCarConfig({...base,assists:{stabilityControl:false},surfaces:{asphalt:{roughness:0}}} as CarConfigInput);
  const car=new CarSimulation(cfg,new FlatWorld());
  const speed=24; car.reset({position:new Vector3(),quaternion:new Quaternion(),speed});
  for(let i=0;i<240;i++)car.step(1/240);
  car.input.steer=.5;
  for(let i=0;i<240*3;i++){
    car.input.throttle=Math.max(0,Math.min(1,(speed-car.forwardSpeed)*1.0+0.25));
    car.step(1/240);
  }
  const v0=car.body.velocity.clone(), q0=car.body.quaternion.clone(); const leftQ=new Vector3(1,0,0).applyQuaternion(q0);
  car.step(1/240); const acc=car.body.velocity.clone().sub(v0).multiplyScalar(240);
  const latAcc=acc.dot(leftQ);
  const fl=car.wheels[0].load,fr=car.wheels[1].load,rl=car.wheels[2].load,rr=car.wheels[3].load;
  const diff=(fl+rl)-(fr+rr), front=fl+fr, rear=rl+rr;
  const M=cfg.chassis.mass,h=cfg.chassis.centerOfMassHeight,t=(cfg.chassis.trackFront+cfg.chassis.trackRear)/2;
  const Ms=car.body.mass, uf=2*car.wheels[0].unsprung, ur=2*car.wheels[2].unsprung;
  const huf=cfg.tires.front.radius-(car.wheels[0].staticLoad+car.wheels[0].unsprung*9.81)/cfg.tires.front.verticalStiffness;
  const hur=cfg.tires.rear.radius-(car.wheels[2].staticLoad+car.wheels[2].unsprung*9.81)/cfg.tires.rear.verticalStiffness;
  const expected=2*(Ms*latAcc*h+uf*latAcc*huf+ur*latAcc*hur)/t;
  const roll=Math.asin(new Vector3(1,0,0).applyQuaternion(car.body.quaternion).y)*180/Math.PI;
  const rc=(car.config.suspension.front.rollCenterHeight+car.config.suspension.rear.rollCenterHeight)/2;
  const expectedRoll=Math.atan((Ms*latAcc*(h-rc))/((cfg.suspension.front.springRate+cfg.suspension.front.antiRollBar)*cfg.chassis.trackFront**2/2 + (cfg.suspension.rear.springRate+cfg.suspension.rear.antiRollBar)*cfg.chassis.trackRear**2/2))*180/Math.PI;
  console.log(name, {speed:+car.forwardSpeed.toFixed(2), yaw:+car.body.angularVelocity.y.toFixed(3), latAcc:+latAcc.toFixed(2), loadDiff:+diff.toFixed(0), expected:+expected.toFixed(0), errPct:+((diff/expected-1)*100).toFixed(1), sprungOnly:+(2*Ms*latAcc*h/t).toFixed(0), roll:+roll.toFixed(2), expectedRoll:+expectedRoll.toFixed(2), loads:[fl,fr,rl,rr].map(x=>+x.toFixed(0)), totalLoad:+(front+rear).toFixed(0), weight:+(M*9.81).toFixed(0), aeroDF:+(car.air.downforceFront+car.air.downforceRear).toFixed(0)});
}
