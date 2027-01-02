import { Quaternion, Vector3 } from 'three';
import { resolveCarConfig as resolveA, type CarConfigInput } from '../src/config/index.js';
import { presets as presetsA } from '../src/config/presets.js';
import { CarSimulation as CarA } from '../src/physics/CarSimulation.js';
import { resolveCarConfig as resolveB } from '../.audit-src/config/index.js';
import { presets as presetsB } from '../.audit-src/config/presets.js';
import { CarSimulation as CarB } from '../.audit-src/physics/CarSimulation.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';

type Car = CarA | CarB;
const make = (C: typeof CarA | typeof CarB, cfg: any, speed=0) => {
  const car = new C(cfg, new FlatWorld() as any);
  car.reset({position:new Vector3(), quaternion:new Quaternion(), speed});
  return car as Car;
};
const run = (car: Car, sec:number, each?: (t:number)=>boolean|void) => {
  const dt=1/240,n=Math.round(sec/dt);
  for(let i=1;i<=n;i++){car.step(dt); if(each?.(i*dt)) return i*dt;}
  return n*dt;
};
const metrics = (C: any, resolve:any, base:any) => {
  const cfg = resolve(base);
  // static weights
  const s = make(C,cfg); run(s,2);
  const front = s.wheels[0].load+s.wheels[1].load, rear=s.wheels[2].load+s.wheels[3].load;
  const staticShare = front/(front+rear);
  // sprint 0-100
  const sp = make(C,cfg); run(sp,.5); sp.input.throttle=1; const sprint = run(sp,15,()=>sp.forwardSpeed>=100/3.6);
  // 100-0
  const st = make(C,cfg,100/3.6); run(st,.2); const z0=st.body.position.z, v0=st.forwardSpeed; st.input.brake=1; run(st,8,()=>st.forwardSpeed<.3); const stop=(st.body.position.z-z0)*(100/3.6/v0)**2;
  // skidpad
  const speed=80/3.6;
  const c = make(C,resolve({...base, assists:{stabilityControl:false}}, {simulation:{rate:240}}),speed);
  let grip=0,lock=0; let samples:[number,number][]=[]; let speedEnd=0;
  run(c,16,()=>{
    lock=Math.min(1,lock+0.07/240);
    Object.assign(c.input,{steer:lock, throttle:Math.max(0,Math.min(1,(speed-c.forwardSpeed)*.8+.15))});
    const yaw=Math.abs(c.body.angularVelocity.y), g=yaw*c.body.velocity.length()/9.81;
    grip=Math.max(grip,g);
    const turned=(-(c.wheels[0].steerAngle+c.wheels[1].steerAngle)/2)*180/Math.PI, needed=(c.config.chassis.wheelbase*yaw/Math.max(1,c.forwardSpeed))*180/Math.PI;
    if(g>.1&&g<.4) samples.push([g,turned-needed]);
  });
  const n=samples.length,mx=samples.reduce((a,[g])=>a+g,0)/n,my=samples.reduce((a,[,e])=>a+e,0)/n;
  const understeer=samples.reduce((a,[g,e])=>a+(g-mx)*(e-my),0)/samples.reduce((a,[g])=>a+(g-mx)**2,0);
  speedEnd=c.forwardSpeed;
  // max yaw rate trajectory / steady cornering maybe
  return {staticShare:+staticShare.toFixed(4), sprint:+sprint.toFixed(3), stop:+stop.toFixed(2), grip:+grip.toFixed(3), understeer:+understeer.toFixed(2), speedEnd:+speedEnd.toFixed(2)};
};
for (const name of Object.keys(presetsA) as (keyof typeof presetsA)[]) {
  const a=metrics(CarA,resolveA,presetsA[name]); const b=metrics(CarB,resolveB,presetsB[name]);
  const rel=(x:number,y:number)=>(((y-x)/x)*100).toFixed(2)+'%';
  console.log(name, 'A', JSON.stringify(a), 'B', JSON.stringify(b), 'dStaticShare',rel(a.staticShare,b.staticShare),'dSprint',rel(a.sprint,b.sprint),'dStop',rel(a.stop,b.stop),'dGrip',rel(a.grip,b.grip),'dUnder',rel(a.understeer,b.understeer));
}
