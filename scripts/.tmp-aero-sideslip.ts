import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const speed=50;
for(const betaDeg of [0,5,10,20,30,45,90]){
  const car=new CarSimulation(resolveCarConfig({}),new FlatWorld());
  const q=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),betaDeg*Math.PI/180);
  car.reset({position:new Vector3(),quaternion:q,speed}); car.body.velocity.set(0,0,speed);
  // step once to fill air with body velocity rotated by q: velocity world +z, body yawed beta => relative body vx,vz
  car.step(1/240);
  const V=car.air.speed, expected=0.5*1.2*V*V*(car.config.aero.downforceAreaFront+car.config.aero.downforceAreaRear);
  const actual=car.air.downforceFront+car.air.downforceRear;
  console.log(`beta=${betaDeg}° speed=${V.toFixed(1)} downforce=${actual.toFixed(1)}N expected=${expected.toFixed(1)}N ratio=${(actual/expected).toFixed(3)} error=${((actual/expected-1)*100).toFixed(1)}%`);
}
