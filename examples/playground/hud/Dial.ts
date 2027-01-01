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
  private limiter = 0;

  constructor() {
    this.element = svg(
      'svg',
      { id: 'dial', viewBox: '-104 -104 208 208', role: 'img', 'aria-label': 'Rev counter, gear and speed' },
      this.scale,
      ...this.lights,
      this.boost,
      this.needle,
      this.gearbox,
      this.unit,
      this.speed,
    );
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
    this.gearbox.dataset['state'] = car.rpm > limiterRpm * 0.95 ? 'red' : car.gear > 0 ? 'drive' : 'idle';
    this.speed.textContent = Math.abs(car.speed * (units === 'mph' ? 2.23694 : 3.6)).toFixed(0);
    this.unit.textContent = units === 'mph' ? 'MPH' : 'KM/H';
    const working = [absWorks(car), tractionLimit < 0.97, car.input.handbrake > 0.05];
    this.lights.forEach((light, i) => light.classList.toggle('on', working[i]));
  }
}
