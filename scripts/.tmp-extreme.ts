import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
const input:CarConfigInput={
  chassis:{mass:1000,frontWeight:0.55},
  tires:{front:{mass:36},rear:{mass:36}},
  suspension:{rear:{type:'leafSpring',beamMass:327}},
};
let cfg;
try { cfg=resolveCarConfig(input); } catch(e){ console.log('invalid', String(e)); process.exit(0); }
const car=new CarSimulation(cfg,new FlatWorld());
car.reset({position:new Vector3(),quaternion:new Quaternion(),speed:0});
// settle and coast
for(let i=0;i<1200;i++) car.step(1/240);
const front=car.wheels[0].load+car.wheels[1].load, rear=car.wheels[2].load+car.wheels[3].load;
console.log({sr:car['sprungRatio'], bodyMass:car.body.mass, totalMass:cfg.chassis.mass, actualFrontShare:front/(front+rear), specFrontShare:cfg.chassis.frontWeight});
// aero decel check: coast neutral steady half-second
car.drivetrain.selectGear(0); // manual? automatic mode allows select gear 0; ratio 0
for(let i=0;i<120;i++)car.step(1/240);
const v0=car.forwardSpeed, before=car.body.velocity.clone();
const airBefore=car.air.drag;
for(let i=0;i<60;i++) car.step(1/240);
const decel=(v0-car.forwardSpeed)/0.25;
const expectedAero=0.5*1.2*cfg.aero.dragArea*v0*v0;
console.log({v0,decel,airDrag:airBefore, expectedAeroDecel:expectedAero/cfg.chassis.mass, currentAeroDecel:airBefore/car.body.mass, ratioCurrentToExpectedAero:(airBefore/car.body.mass)/(expectedAero/cfg.chassis.mass)});
