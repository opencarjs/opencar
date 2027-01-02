import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA } from '../src/config/index.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-radius/config/index.js';
import { CarSimulation as CarB } from '../.audit-radius/physics/CarSimulation.js';
import { presets as presetsA } from '../src/config/presets.js';
import { presets as presetsB } from '../.audit-radius/config/presets.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
type Car=CarA|CarB;
const mk=(C:any,resolve:any,cfg:any,speed=0)=>{const car=new C(resolve(cfg),new FlatWorld()) as Car; car.reset({position:new Vector3(),quaternion:new Quaternion(),speed}); return car;};
const run=(car:Car,sec:number,each?:(t:number)=>boolean|void)=>{const dt=1/240,n=Math.round(sec/dt); for(let i=1;i<=n;i++){car.step(dt); if(each?.(i*dt))return i*dt;} return n*dt;};
const sprint=(C:any,r:any,cfg:any)=>{const car=mk(C,r,cfg); run(car,.5); car.input.throttle=1; let t=run(car,20,()=>car.forwardSpeed>=100/3.6); return {t:+t.toFixed(3), rpmAt100:+car.drivetrain.rpm.toFixed(0)};};
const coast=(C:any,r:any,cfg:any)=>{const car=mk(C,r,{...cfg,transmission:{mode:'manual'}},100/3.6); run(car,.5); car.drivetrain.selectGear(0); run(car,.5); const rpmBefore=car.wheels[2].spin; run(car,2); return {v:+car.forwardSpeed.toFixed(2), decel:+((100/3.6-rpmBefore*car.config.tires.rear.radius)/2.5).toFixed(2), spin:+car.wheels[2].spin.toFixed(2), expectedSpin:+(car.forwardSpeed/car.config.tires.rear.radius).toFixed(2)};};
const cruise=(C:any,r:any,cfg:any,v:number)=>{const car=mk(C,r,cfg, v); // settle and hold speed with simple controller
 let t=0; run(car,5,()=>{car.input.throttle=Math.max(0,Math.min(1,(v-car.forwardSpeed)*0.5+0.2));}); return {speed:+car.forwardSpeed.toFixed(2), rpm:+car.drivetrain.rpm.toFixed(0), gear:car.drivetrain.gear};};
for(const [name,pa,pb] of [['gt',presetsA.gt,presetsB.gt],['pickup',presetsA.pickup,presetsB.pickup],['hotHatch',presetsA.hotHatch,presetsB.hotHatch]] as const){
 const a=sprint(CarA,resolveA,pa), b=sprint(CarB,resolveB,pb);
 const ca=coast(CarA,resolveA,pa), cb=coast(CarB,resolveB,pb);
 console.log(name,'sprint base',a,'effR',b,'dt%',((b.t/a.t-1)*100).toFixed(2),'rpmDelta%',((b.rpmAt100/a.rpmAt100-1)*100).toFixed(2));
 console.log(name,'coast base',ca,'effR',cb);
}
