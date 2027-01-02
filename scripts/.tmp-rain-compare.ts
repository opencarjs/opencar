import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA } from '../src/config/index.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-rain/config/index.js';
import { CarSimulation as CarB } from '../.audit-rain/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
type Car = CarA | CarB;
const make=(C:any,resolve:any,speed:number,water:number)=>{const car=new C(resolve({transmission:{mode:'manual'},assists:{autoReverse:false}}),new FlatWorld()) as Car; car.reset({position:new Vector3(),quaternion:new Quaternion(),speed}); car.emit('rain',{water}); car.drivetrain.selectGear(0); return car;};
const run=(car:Car,sec:number)=>{for(let i=0;i<Math.round(sec*240);i++)car.step(1/240);};
for (const speed of [25,30,35]) for (const water of [1,3,5,10,20]) {
  const out:any=[];
  for (const [name,C,resolve] of [['base',CarA,resolveA],['noWheelDrag',CarB,resolveB]] as const) {
    const car=make(C,resolve,speed,water); run(car,2);
    out.push({name, v:car.forwardSpeed, decel:(speed-car.forwardSpeed)/2, spins:car.wheels.map(w=>+w.spin.toFixed(1)), vx:+(car.forwardSpeed/car.config.tires.front.radius).toFixed(1), floating:+car.wheels[0].wet.floating.toFixed(2), drag:+car.wheels[0].wet.drag.toFixed(0)});
  }
  const rel=((out[1].decel/out[0].decel-1)*100).toFixed(1);
  console.log(`v0=${speed} water=${water}mm baseDecel=${out[0].decel.toFixed(2)} noWheelDecel=${out[1].decel.toFixed(2)} change=${rel}% spinBase=${out[0].spins[0]} spinNo=${out[1].spins[0]} idealRoll=${out[0].vx} float=${out[0].floating} drag=${out[0].drag}N`);
}
