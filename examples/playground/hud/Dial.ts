import type { Car } from '../../../src/index.js';
import { arc, polar, svg } from './svg.js';

export type Units = 'km/h' | 'mph';

/** The scale runs from lower left, over the top, to the right. */
const FROM = -150,
  TO = 82,
  RADIUS = 96;

/** Where the scale ends: the next full thousand that leaves some red above the limiter. */
export const scaleEnd = (limiterRpm: number): number => Math.ceil((limiterRpm + 400) / 1000) * 1000;
export const dialAngle = (rpm: number, end: number): number => FROM + (TO - FROM) * Math.max(0, Math.min(1, rpm / end));

/** Is ABS easing a brake right now? It has no say over the handbrake, so that part does not count. */
export function absWorks({ simulation, input, config }: Car): boolean {
  return simulation.wheels.some((w) => {
    const hand = w.axle === 'rear' ? Math.min(1, input.handbrake) * config.brakes.handbrakeTorque * w.brakeFade : 0;
    return w.absRelease < 0.97 && w.brakeTorque - hand > 1;
  });
}

/** A lamp seen from the side with rays in front of it: level for the high beam, falling for the others. */
const beamSign = (fall: number, rays: number): string =>
  'M-1-5C-9-5-9 5-1 5Z' + Array.from({ length: rays }, (_, i) => `M2 ${-4 + (i * 8) / (rays - 1)}l7 ${fall}`).join('');
const fogSign = (way: 1 | -1): string =>
  `M${-way} -5C${-9 * way} -5 ${-9 * way} 5 ${-way} 5Z` +
  [-4, 0, 4].map((y) => `M${2 * way} ${y}h${7 * way}`).join('') +
  `M${5.5 * way} -6.5q-2.4 2.2 0 4.3t0 4.3t0 4.3`;
/** Warning symbols above the gear, drawn about their own middle. */
const SIGNS = {
  left: { at: [-30, -38], path: 'M-7 0 0-6v3.4h6.5v5.2H0V6Z' },
  right: { at: [30, -38], path: 'M7 0 0-6v3.4h-6.5v5.2H0V6Z' },
  low: { at: [0, -38], path: beamSign(2.4, 4) },
  high: { at: [0, -38], path: beamSign(0, 4) },
  frontFog: { at: [-22, -57], path: fogSign(1) },
  rearFog: { at: [22, -57], path: fogSign(-1) },
  rain: { at: [22, -57], path: 'M0-7C4-2 5 .5 5 2.2A5 5 0 0 1-5 2.2C-5 .5-4-2 0-7ZM-2.4 2.6A2.6 2.6 0 0 0 0 5' },
  tire: {
    at: [0, -57],
    path: 'M-4.5-6C-8-1-7 3-5 5.5h10C7 3 8-1 4.5-6M-4.5 5.5v2M-1.5 5.5v2M1.5 5.5v2M4.5 5.5v2M0-5v5M0 2.2v.6',
  },
  engine: {
    at: [46, -20],
    path: 'M-5-3h2l1.5-2H3L5-3h1.5v1.5H8v5H6.5L5 5h-7l-2-2h-1ZM-5-1.5h-2.5M-7.5-4v5M-1.5-5v-2M-3.5-7h4',
  },
  fuel: {
    at: [46, 2],
    path: 'M-5.5 6.5v-13h7v13M-7 6.5h10M-3.5-4.5h3v3.5h-3ZM1.5-.5h1.4q1 0 1 1v3.2q0 1.3 1.2 1.3t1.2-1.3v-6l-2.4-2.6',
  },
} as const;
type SignName = keyof typeof SIGNS;

/** Rev counter with gear, speed and warning lights. */
export class Dial {
  readonly element: SVGSVGElement;
  private readonly scale = svg('g');
  private readonly needle = svg('line', { class: 'needle', y1: -25, y2: -(RADIUS - 5) });
  private readonly boost = svg('path', { class: 'boost' });
  private readonly gear = svg('text', { class: 'gear', y: 7.6 });
  private readonly gearbox = svg('g', { class: 'gearbox' }, svg('circle', { r: 16.5 }), this.gear);
  private readonly speed = svg('text', { class: 'speed', x: 97, y: 83 });
  private readonly unit = svg('text', { class: 'unit', x: 96, y: 27 });
  private readonly lights = (['ABS', 'TCS', 'HBK'] as const).map((name, i) =>
    svg('text', { class: 'light', x: -48, y: -7 + i * 13 }, name),
  );
  private readonly signs = (Object.keys(SIGNS) as SignName[]).map((name) => {
    const { at, path } = SIGNS[name];
    return [name, svg('path', { class: `sign ${name}`, d: path, transform: `translate(${at[0]} ${at[1]})` })] as const;
  });
  private limiter = 0;

  constructor() {
    this.element = svg(
      'svg',
      { id: 'dial', viewBox: '-104 -104 208 208', role: 'img', 'aria-label': 'Rev counter, gear and speed' },
      this.scale,
      ...this.lights,
      ...this.signs.map(([, sign]) => sign),
      this.boost,
      this.needle,
      this.gearbox,
      this.unit,
      this.speed,
    );
  }

  /** Says in words what the symbols show. Uses the switches, because the lamps blink. */
  private describe(car: Car): void {
    const {
      lights,
      tires,
      baldTires,
      leaks,
      engineCondition,
      gearboxCondition,
      brokenGears,
      clutchCondition,
      brokenDifferentials,
      fuelLevel,
    } = car.state.getState();
    const notes = [
      lights.headlights !== 'off' && `${lights.headlights} beam on`,
      lights.indicators !== 'off' &&
        (lights.indicators === 'hazard' ? 'hazard lights on' : `indicating ${lights.indicators}`),
      lights.frontFog === 'on' && 'front fog lamps switched on',
      lights.rearFog === 'on' && 'rear fog lamp switched on',
      lights.rainLight === 'on' && 'rain light on',
      tires.includes('gone')
        ? 'a tire has come off'
        : tires.includes('blown')
          ? 'a tire has burst'
          : tires.includes('flatSpotted') && 'a tire has a flat spot',
      baldTires.length > 0 && 'a tire is bald',
      engineCondition !== 'healthy' && `engine ${engineCondition}`,
      Object.values(leaks).includes(true) && 'a fluid is leaking',
      fuelLevel !== 'ok' && (fuelLevel === 'low' ? 'fuel is low' : 'out of fuel'),
      gearboxCondition !== 'healthy' && `gearbox ${gearboxCondition}`,
      brokenGears.includes(car.gear) && 'this gear is broken',
      clutchCondition !== 'healthy' && `clutch ${clutchCondition}`,
      brokenDifferentials.length > 0 && 'a differential is broken',
    ].filter((note) => note !== false);
    const label = ['Rev counter, gear and speed', ...notes].join(', ');
    if (this.element.getAttribute('aria-label') !== label) this.element.setAttribute('aria-label', label);
  }

  private draw(limiter: number): void {
    this.limiter = limiter;
    const end = scaleEnd(limiter),
      red = dialAngle(limiter * 0.95, end);
    const ticks: SVGElement[] = [];
    for (let rpm = 0; rpm <= end; rpm += 250) {
      const angle = dialAngle(rpm, end),
        whole = rpm % 1000 === 0;
      const [x1, y1] = polar(angle, RADIUS),
        [x2, y2] = polar(angle, RADIUS - (whole ? 7 : rpm % 500 === 0 ? 4.5 : 2.5));
      ticks.push(svg('line', { x1, y1, x2, y2, class: angle >= red ? 'tick red' : 'tick' }));
      if (!whole) continue;
      const [x, y] = polar(angle, RADIUS - 15);
      ticks.push(svg('text', { x, y: y + 3.2, class: 'number' }, String(rpm / 1000)));
    }
    this.scale.replaceChildren(
      svg('path', { class: 'rim', d: arc(FROM, red, RADIUS) }),
      svg('path', { class: 'redline', d: arc(red, TO, RADIUS - 2) }),
      ...ticks,
    );
  }

  update(car: Car, units: Units): void {
    const { limiterRpm } = car.config.engine,
      { drivetrain, tractionLimit } = car.simulation;
    if (limiterRpm !== this.limiter) this.draw(limiterRpm);
    this.needle.setAttribute('transform', `rotate(${dialAngle(car.rpm, scaleEnd(limiterRpm)).toFixed(2)})`);
    this.boost.setAttribute('d', drivetrain.boost > 0.02 ? arc(-130, -130 + 260 * drivetrain.boost, 21.5) : '');
    this.gear.textContent = car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    this.gearbox.dataset['state'] =
      car.rpm > limiterRpm * 0.95 || drivetrain.isBroken(car.gear) ? 'red' : car.gear > 0 ? 'drive' : 'idle';
    this.speed.textContent = Math.abs(car.speed * (units === 'mph' ? 2.23694 : 3.6)).toFixed(0);
    this.unit.textContent = units === 'mph' ? 'MPH' : 'KM/H';
    const working = [absWorks(car), tractionLimit < 0.97, car.input.handbrake > 0.05];
    const {
      lamps,
      tires,
      baldTires,
      leaks,
      engineCondition,
      gearboxCondition,
      clutchCondition,
      brokenDifferentials,
      fuelLevel,
    } = car.state.getState();
    const shown: Readonly<Record<SignName, boolean>> = {
      left: lamps.left,
      right: lamps.right,
      low: lamps.lowBeam && !lamps.highBeam,
      high: lamps.highBeam,
      frontFog: lamps.frontFog,
      rearFog: lamps.rearFog,
      rain: lamps.rainLight,
      tire: tires.some((t) => t !== 'intact') || baldTires.length > 0,
      fuel: fuelLevel !== 'ok',
      engine:
        engineCondition !== 'healthy' ||
        gearboxCondition !== 'healthy' ||
        clutchCondition !== 'healthy' ||
        brokenDifferentials.length > 0 ||
        Object.values(leaks).includes(true),
    };
    for (const [name, sign] of this.signs) sign.classList.toggle('on', shown[name]);
    this.element.classList.toggle('burst', tires.includes('blown') || tires.includes('gone'));
    this.describe(car);
    this.lights.forEach((light, i) => light.classList.toggle('on', working[i]));
  }
}
