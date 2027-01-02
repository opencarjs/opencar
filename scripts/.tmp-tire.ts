import { resolveCarConfig, type CarConfigInput } from '../src/config/index.js';
import { Tire } from '../src/physics/Tire.js';
const cfg = resolveCarConfig();
for (const axle of ['front','rear'] as const) {
  const tc = cfg.tires[axle];
  for (const load of [tc.nominalLoad, 1800, 5400]) {
    // lateral sweep
    const lat = new Tire(tc);
    let bestY=0, bestAlpha=0;
    for (let i=0;i<=1000;i++) {
      const ang = i/1000*0.4;
      const t = new Tire(tc);
      for (let k=0;k<2000;k++) t.update(load, 20, Math.tan(ang)*20, 0, 0, 0, cfg.surfaces.asphalt!, 1/960);
      if (-t.forceY>bestY){bestY=-t.forceY;bestAlpha=ang;}
    }
    // long sweep
    let bestX=0,bestS=0;
    for (let i=0;i<=1000;i++) {
      const s = i/1000*0.5;
      const t = new Tire(tc);
      for (let k=0;k<2000;k++) t.update(load, 20, 0, s*20, 0, 0, cfg.surfaces.asphalt!, 1/960);
      if (t.forceX>bestX){bestX=t.forceX;bestS=s;}
    }
    const expectedY = load * tc.lateralGrip * Math.max(.3, Math.min(1.5, 1 - tc.loadSensitivity*(load/tc.nominalLoad-1)));
    const expectedX = load * tc.longitudinalGrip * Math.max(.3, Math.min(1.5, 1 - tc.loadSensitivity*(load/tc.nominalLoad-1)));
    console.log(axle, 'load', load, 'LatPeak', bestY.toFixed(1), 'expected*noTempFalloff', expectedY.toFixed(1), 'ratio', (bestY/expectedY).toFixed(4), 'alphaDeg',(bestAlpha*180/Math.PI).toFixed(2), 'LongPeak', bestX.toFixed(1), 'expected', expectedX.toFixed(1), 'ratio',(bestX/expectedX).toFixed(4), 'slip', bestS.toFixed(3));
  }
}
