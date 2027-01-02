import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as rA } from '../src/config/index.js';
import { CarSimulation as C0 } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as rW } from '../.audit-src/config/index.js';
import { CarSimulation as CW } from '../.audit-src/physics/CarSimulation.js';
import { resolveCarConfig as rR } from '../.audit-rain/config/index.js';
import { CarSimulation as CR } from '../.audit-rain/physics/CarSimulation.js';
import { resolveCarConfig as rE } from '../.audit-aero2/config/index.js';
import { CarSimulation as CE } from '../.audit-aero2/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const variants=[['base',C0,rA],['staticWeight',CW,rW],['rainNoDouble',CR,rR],['aeroScaled',CE,rE]] as const;
const median=(a:number[])=>a.toSorted((x,y)=>x-y)[a.length>>1]!;
for(const [name,C,resolve] of variants){
  const times:number[]=[];
  for(let rep=0;rep<9;rep++){
    const car=new C(resolve({}),new FlatWorld());
    car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:20});
    const t0=performance.now();
    for(let i=0;i<12000;i++){Object.assign(car.input,{throttle:.5,steer:.35}); car.step(1/240);}
    const ms=performance.now()-t0; if(rep>=2)times.push(ms);
  }
  console.log(name, median(times).toFixed(1),'ms for 50s simulated', times.map(x=>x.toFixed(1)).join(','));
}
