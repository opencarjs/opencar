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
const times:Record<string,number[]> = Object.fromEntries(variants.map(([n])=>[n,[]]));
for(let round=0;round<12;round++){
  for(const [name,C,resolve] of variants){
    // alternate order to cancel thermal drift
    const order = round%2===0 ? variants : [...variants].reverse();
    for(const [n,Cc,res] of order){
      const car=new Cc(res({}),new FlatWorld()); car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:20});
      const t0=performance.now(); const steps= n===name? 8000: 0;
    }
  }
}
// simpler per-round all variants, alternating direction
for(let round=0;round<10;round++){
  const order = round%2===0 ? variants : [...variants].reverse();
  for(const [name,C,resolve] of order){
    const car=new C(resolve({}),new FlatWorld()); car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:20});
    const t0=performance.now();
    for(let i=0;i<8000;i++){Object.assign(car.input,{throttle:.5,steer:.35}); car.step(1/240);}
    if(round>=2) times[name]!.push(performance.now()-t0);
  }
}
const median=(a:number[])=>a.toSorted((x,y)=>x-y)[a.length>>1]!;
for(const [name] of variants) console.log(name, median(times[name]!).toFixed(2), times[name]!.map(x=>x.toFixed(1)).join(','));
