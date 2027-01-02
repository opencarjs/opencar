import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA } from '../src/config/index.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-aero2/config/index.js';
import { CarSimulation as CarB } from '../.audit-aero2/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
for(const wind of [10,15,20]) for(const speed of [30,40,50]){
  const rows:any[]=[];
  for(const [name,C,resolve] of [['base',CarA,resolveA],['aeroScaled',CarB,resolveB]] as const){
    const car=new C(resolve({assists:{stabilityControl:false}}),new FlatWorld()) as any;
    car.reset({position:new Vector3(),quaternion:new Quaternion(),speed,}); car.emit('wind',{velocity:[wind,0,0]}); 
    const x0=car.body.position.x; for(let i=0;i<240*1.5;i++){car.input.throttle=0.4; car.step(1/240);} 
    rows.push({name,x:car.body.position.x-x0, headingY: Math.atan2(new Vector3(0,0,1).applyQuaternion(car.body.quaternion).x,new Vector3(0,0,1).applyQuaternion(car.body.quaternion).z)});
  }
  console.log(`wind=${wind} v=${speed}`, rows, 'dx%',((rows[0].x/rows[1].x-1)*100).toFixed(1));
}
