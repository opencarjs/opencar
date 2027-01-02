import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
for(const [rate,sub] of [[80,1],[80,2],[80,4],[240,1],[240,4],[2000,1]] as const){
  const results:any[]=[];
  for(const scenario of ['brake','launch','coast'] as const){
    const cfg=resolveCarConfig({simulation:{rate,tireSubsteps:sub},assists:{autoReverse:false}});
    const car=new CarSimulation(cfg,new FlatWorld());
    car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:scenario==='launch'?0:scenario==='brake'?100/3.6:30});
    if(scenario==='brake') car.input.brake=1; else if(scenario==='launch') car.input.throttle=1;
    let bad=false, maxSpin=0,minSpin=0, maxSlip=0,minSlip=0;
    const t=scenario==='coast'?4:8; const dt=1/rate;
    let stopDist=0, z0=car.body.position.z;
    for(let i=0;i<t*rate;i++){car.step(dt); const w=car.wheels[2]; maxSpin=Math.max(maxSpin,w.spin); minSpin=Math.min(minSpin,w.spin); maxSlip=Math.max(maxSlip,w.tire.slipRatio); minSlip=Math.min(minSlip,w.tire.slipRatio); if(!Number.isFinite(w.spin)||Math.abs(w.spin)>1000) bad=true;}
    results.push({scenario,bad,speed:+car.forwardSpeed.toFixed(2), spinRange:[+minSpin.toFixed(1),+maxSpin.toFixed(1)], slipRange:[+minSlip.toFixed(2),+maxSlip.toFixed(2)], z:+car.body.position.z.toFixed(2)});
  }
  console.log('rate',rate,'sub',sub,results);
}
