import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA } from '../src/config/index.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-slow/config/index.js';
import { CarSimulation as CarB } from '../.audit-slow/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
type Car=CarA|CarB;
const mk=(C:any,resolve:any,cfg:any={},speed=0)=>{const car=new C(resolve(cfg),new FlatWorld()) as Car; car.reset({position:new Vector3(),quaternion:new Quaternion(),speed}); return car;};
const run=(car:Car,sec:number,each?:(t:number)=>boolean|void)=>{const dt=1/240,n=Math.round(sec/dt); for(let i=1;i<=n;i++){car.step(dt); if(each?.(i*dt))return i*dt;} return n*dt;};
const launch20=(C:any,resolve:any,tc:boolean)=>{const car=mk(C,resolve,{assists:{tractionControl:tc,stabilityControl:false}}); run(car,.3); car.input.throttle=1; const t=run(car,8,()=>car.forwardSpeed>=20/3.6); return {t:+t.toFixed(3), spin:+car.wheels[2].spin.toFixed(1), v:+car.forwardSpeed.toFixed(2)};};
// steady low-speed circle: hold speed 20 km/h, gradually steer to 1 until stable, measure yaw rate
const circle=(C:any,resolve:any,speed:number)=>{const car=mk(C,resolve,{assists:{stabilityControl:false,abs:true,tractionControl:true}},speed); let lock=0; run(car,8,()=>{lock=Math.min(1,lock+0.2/240); Object.assign(car.input,{steer:lock,throttle:Math.max(0,Math.min(1,(speed-car.forwardSpeed)*.8+.15))});}); return {speed:+car.forwardSpeed.toFixed(2), yaw:+car.body.angularVelocity.y.toFixed(3), steer:+(car.steerAngle*180/Math.PI).toFixed(1), latG:+(car.body.angularVelocity.y*car.body.velocity.length()/9.81).toFixed(3), roll:+(Math.asin(new Vector3(1,0,0).applyQuaternion(car.body.quaternion).y)*180/Math.PI).toFixed(2)};};
// steer step at 3 m/s
const steerStep=(C:any,resolve:any,speed:number)=>{const car=mk(C,resolve,{assists:{stabilityControl:false}},speed); run(car,.5); car.input.steer=.5; let first=0; let trace:number[]=[]; run(car,1.5,()=>{trace.push(car.body.angularVelocity.y);}); return {yawEnd:+car.body.angularVelocity.y.toFixed(3), slideDeg:+(Math.atan2(car.body.velocity.dot(new Vector3(1,0,0).applyQuaternion(car.body.quaternion)),car.forwardSpeed)*180/Math.PI).toFixed(2), yawStd:+(Math.sqrt(trace.slice(-120).reduce((s,v)=>s+v*v,0)/120)).toFixed(3)};};
for(const [name,fn] of [['launch20_tcOn',(C:any,r:any)=>launch20(C,r,true)],['launch20_tcOff',(C:any,r:any)=>launch20(C,r,false)],['circle20kmh',(C:any,r:any)=>circle(C,r,20/3.6)],['circle40kmh',(C:any,r:any)=>circle(C,r,40/3.6)],['steerStep10kmh',(C:any,r:any)=>steerStep(C,r,10/3.6)]] as const){
  const a=fn(CarA,resolveA), b=fn(CarB,resolveB); console.log(name,'base',a,'noDamp',b);
}
