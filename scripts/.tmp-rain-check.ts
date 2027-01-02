import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA } from '../src/config/index.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-rain/config/index.js';
import { CarSimulation as CarB } from '../.audit-rain/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
type Car = CarA | CarB;
const mk=(C:any,resolve:any,v0:number,water:number)=>{const car=new C(resolve({transmission:{mode:'manual'},assists:{autoReverse:false},surfaces:{asphalt:{roughness:0}}}),new FlatWorld()) as Car; car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:v0}); car.emit('rain',{water}); car.drivetrain.selectGear(0); return car;};
for (const [v0,water] of [[25,5],[30,3],[30,5],[30,10],[35,5]] as const) {
  console.log(`\n--- v0=${v0} m/s, water=${water}mm ---`);
  const rows:any[]=[];
  for (const [name,C,resolve] of [['base',CarA,resolveA],['noWheelWaterTorque',CarB,resolveB]] as const) {
    const car=mk(C,resolve,v0,water);
    // settle gears/water one step? step unchanged tiny; measure over 0.25s
    const vBefore=car.forwardSpeed;
    for(let i=0;i<60;i++) car.step(1/240);
    const dt=0.25, a=(car.forwardSpeed-vBefore)/dt;
    let ballast=0; // water body drag force and wheel torque computed at after state
    const w=car.wheels[0];
    const directWater = car.wheels.reduce((s,ww)=> s + ww.wet.drag,0)*car['sprungRatio'];
    // moment of inertia torque at start? use current water torque approximate
    rows.push({name, a, speed:+car.forwardSpeed.toFixed(2), spin:+w.spin.toFixed(1), rollSpin:+(car.forwardSpeed/w.tireConfig.radius).toFixed(1), floating:+w.wet.floating.toFixed(2), tireFy: w.tire.forceY, slipRatio:+w.tire.slipRatio.toFixed(4), directWater:+directWater.toFixed(0), drag:+w.wet.drag.toFixed(0)});
  }
  for(const r of rows) console.log(JSON.stringify(r));
  const direct=rows[0].directWater;
  const aero=0.5*1.2*0.66*v0*v0;
  const m=1380;
  console.log({expectedWaterAeroDecel:(direct+aero)/m, baseDecel:rows[0].a, noWheelDecel:rows[1].a, baseVsExpectedPct:((rows[0].a/((direct+aero)/m)-1)*100).toFixed(1), noWheelVsExpectedPct:((rows[1].a/((direct+aero)/m)-1)*100).toFixed(1)});
}
