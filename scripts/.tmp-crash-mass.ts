import { BoxGeometry, Group, Mesh, Quaternion, Vector3 } from 'three';
import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
const wall = (): MeshWorld => {
  const ground = new Mesh(new BoxGeometry(1000,1,1000)); ground.position.set(0,-.5,0);
  const block = new Mesh(new BoxGeometry(20,3,0.3)); block.position.set(0,1.5,10);
  // move car starts at z=0, wall at z=9.85
  return new MeshWorld(new Group().add(ground, block));
};
const crash=(tireMass:number, speed:number, wallAt=0)=>{
  const w=wall();
  const cfg:CarConfigInput={chassis:{mass:1380}, tires:{front:{mass:tireMass},rear:{mass:tireMass}}, softBody:{enabled:true}};
  const car=new CarSimulation(resolveCarConfig(cfg), w);
  car.reset({position:new Vector3(0,0,wallAt-0),quaternion:new Quaternion(),speed});
  // Actually wall front face at z=10-0.15=9.85; car length 4.38, front at z+2.19. start z=0 -> gap 7.66
  let maxG=0, minZ=0, maxDamage=0, tContact=0, stoppedAt=0;
  for(let i=0;i<240*4;i++){
    car.step(1/240);
    const a=Math.hypot(car.body.force.x,car.body.force.z)/1380/9.81; // zero after integrate; can't
    if(car.softBody && car.softBody.maxDamage>maxDamage) maxDamage=car.softBody.maxDamage;
    if(car.softBody && car.softBody.damage>0 && !tContact) tContact=i/240;
    if(car.body.velocity.z<0.5 && !stoppedAt) stoppedAt=i/240;
  }
  return {tireMass, sr:car['sprungRatio'], bodyMass:car.body.mass, maxDamage:+maxDamage.toFixed(3), bodyDamage:+(car.softBody?.damage??0).toFixed(4), stoppedAt:+stoppedAt.toFixed(3), z:car.body.position.z.toFixed(2), tContact:+tContact.toFixed(3)};
};
for(const v of [10,15,20]) { console.log('speed',v,'light',crash(10,v),'normal',crash(36,v)); }
