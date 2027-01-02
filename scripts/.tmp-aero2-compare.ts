import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-aero2/config/index.js';
import { CarSimulation as CarB } from '../.audit-aero2/physics/CarSimulation.js';
import { presets as presetsA } from '../src/config/presets.js';
import { presets as presetsB } from '../.audit-aero2/config/presets.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
type Car = CarA | CarB;
const mk=(C:any,resolve:any,cfg:any,speed=0)=>{const car=new C(resolve(cfg),new FlatWorld()) as Car; car.reset({position:new Vector3(),quaternion:new Quaternion(),speed}); return car;};
const run=(car:Car,sec:number,each?:(t:number)=>boolean|void)=>{const dt=1/240,n=Math.round(sec/dt); for(let i=1;i<=n;i++){car.step(dt); if(each?.(i*dt))return i*dt;} return n*dt;};
const coastDecel=(C:any,resolve:any,v0:number)=>{const car=mk(C,resolve,{transmission:{mode:'manual'},assists:{autoReverse:false},surfaces:{asphalt:{roughness:0}}},v0); car.drivetrain.selectGear(0); run(car,0.5); const before=car.forwardSpeed; run(car,0.25); return {a:(car.forwardSpeed-before)/0.25, air:+car.air.drag.toFixed(1), bodyMass:+car.body.mass.toFixed(1)};};
const topSpeed=(C:any,resolve:any,base:any,seconds=45)=>{const car=mk(C,resolve,{...base,assists:{tractionControl:false,stabilityControl:false},fuel:{consumption:false}},0); run(car,0.3); car.input.throttle=1; let max=0; run(car,seconds,()=>{max=Math.max(max,car.forwardSpeed);}); return {v:+max.toFixed(2), kmh:+(max*3.6).toFixed(1), gear:car.drivetrain.gear, rpm:+car.drivetrain.rpm.toFixed(0)};};
const brakeHigh=(C:any,resolve:any,v0:number)=>{const car=mk(C,resolve,{assists:{autoReverse:false}},v0); run(car,0.15); const z0=car.body.position.z, v=car.forwardSpeed; car.input.brake=1; run(car,20,()=>car.forwardSpeed<0.3); return {dist:+((car.body.position.z-z0)*v0/v).toFixed(1)};};
for(const v of [20,30,40,50,60]){const a=coastDecel(CarA,resolveA,v), b=coastDecel(CarB,resolveB,v); console.log(`coast v=${v} base=${a.a.toFixed(3)} fixed=${b.a.toFixed(3)} currentVsFixed=${((a.a/b.a-1)*100).toFixed(1)}%`);}
for(const [name,baseA,baseB] of [['gt',presetsA.gt,presetsB.gt],['pickup',presetsA.pickup,presetsB.pickup],['muscle',presetsA.muscle,presetsB.muscle]] as const){
  const a=topSpeed(CarA,resolveA,baseA, 60), b=topSpeed(CarB,resolveB,baseB,60);
  console.log(`${name} top base=${a.kmh}km/h(${a.gear}g ${a.rpm}rpm) fixed=${b.kmh}km/h`, 'ratio', (b.v/a.v).toFixed(4));
  for(const v of [50,70,90]) console.log(`${name} brake from ${v} base=${brakeHigh(CarA,resolveA,v).dist} fixed=${brakeHigh(CarB,resolveB,v).dist}`);
}
