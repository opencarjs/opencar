import { Color, Vector3 } from 'three';

import type { Car } from '../../../src/index.js';

export const TELEMETRY_PAGES = ['Off', 'Friction', 'Suspension', 'Tires', 'Heat', 'Fluids', 'Body', 'Air'] as const;

const WHEELS = ['Front left', 'Front right', 'Rear left', 'Rear right'] as const;
const PINK = '#ff4f97',
  GREEN = '#3ee08f',
  DIM = 'rgb(255 255 255 / 0.66)',
  FAINT = 'rgb(255 255 255 / 0.3)';
const WIDTH = 320,
  HEIGHT = 250;

/** Cold blue, working green, hot pink-red. */
function heatColor(value: number, cold: number, good: number, hot: number): string {
  const stops = [new Color('#4aa8ff'), new Color(GREEN), new Color('#ff3b4e')] as const;
  const mixed =
    value < good
      ? stops[0].lerp(stops[1], Math.max(0, (value - cold) / (good - cold)))
      : stops[1].lerp(stops[2], Math.min(1, (value - good) / (hot - good)));
  return `#${mixed.getHexString()}`;
}

/** What the car feels, one page at a time. */
export class Telemetry {
  readonly element = document.createElement('section');
  private readonly title = document.createElement('h2');
  private readonly canvas = document.createElement('canvas');
  private readonly c = this.canvas.getContext('2d')!;
  private readonly velocity = new Vector3();
  /** Smoothed acceleration in g: x to the right, y ahead. */
  private readonly force = { x: 0, y: 0 };
  private current = 0;

  constructor() {
    this.element.id = 'telemetry';
    this.element.hidden = true;
    this.element.append(this.title, this.canvas);
  }

  get page(): number {
    return this.current;
  }
  set page(page: number) {
    this.current = (page + TELEMETRY_PAGES.length) % TELEMETRY_PAGES.length;
    this.element.hidden = this.current === 0;
    this.title.textContent = TELEMETRY_PAGES[this.current]!;
  }

  update(car: Car, dt: number): void {
    const { velocity: v } = car.simulation.body;
    if (dt > 0) {
      const change = v
          .clone()
          .sub(this.velocity)
          .divideScalar(dt * 9.81),
        blend = 1 - Math.exp(-dt / 0.08);
      const along = (x: number, z: number): number => change.dot(new Vector3(x, 0, z).applyQuaternion(car.quaternion));
      this.force.x += (along(-1, 0) - this.force.x) * blend;
      this.force.y += (along(0, 1) - this.force.y) * blend;
    }
    this.velocity.copy(v);
    if (this.current === 0) return;

    const { c, canvas } = this,
      ratio = Math.min(devicePixelRatio, 2) * (canvas.clientWidth / WIDTH || 1);
    const width = Math.round(WIDTH * ratio);
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = Math.round(HEIGHT * ratio);
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, WIDTH, HEIGHT);
    c.lineCap = 'butt';
    const page = TELEMETRY_PAGES[this.current];
    if (page === 'Friction') this.friction(car);
    else if (page === 'Suspension') this.suspension(car);
    else if (page === 'Tires') this.tires(car);
    else if (page === 'Heat') this.heat(car);
    else if (page === 'Fluids') this.fluids(car);
    else if (page === 'Air') this.air(car);
    else this.body(car);
  }

  private text(text: string, x: number, y: number, size = 15, color = '#fff', align: CanvasTextAlign = 'left'): void {
    const { c } = this;
    c.font = `italic ${size > 18 ? 300 : 500} ${size}px 'Barlow Condensed', sans-serif`;
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(text, x, y);
  }

  /** Which wheel this is, or what is wrong with its tire. Its place already tells which one it is. */
  private wheelName(car: Car, i: number, x: number, y: number): void {
    const { tires, baldTires } = car.state.getState(),
      trouble = { intact: null, flatSpotted: 'Flat spot', blown: 'Burst', gone: 'Bare rim' }[tires[i]!];
    const wrong = trouble ?? (baldTires.some((w) => w === i) ? 'Bald' : null);
    this.text(wrong ?? WHEELS[i]!, x, y, 14, wrong ? PINK : DIM);
  }

  private circle(x: number, y: number, radius: number, color: string, width = 1.5): void {
    const { c } = this;
    c.beginPath();
    c.arc(x, y, radius, 0, 2 * Math.PI);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  /** Each ring is the grip a tire has. The dot is what it uses: outside the ring it slides. */
  private friction(car: Car): void {
    const { c } = this;
    car.simulation.wheels.forEach((w, i) => {
      const x = 44 + (i % 2) * 162,
        y = 54 + (i >> 1) * 116,
        radius = 38,
        sliding = w.tire.slip > 1;
      const peak = Math.tan((w.tireConfig.peakSlipAngle * Math.PI) / 180);
      let dx = Math.tan(w.tire.slipAngle) / peak,
        dy = -w.tire.slipRatio / w.tireConfig.peakSlipRatio;
      const far = Math.hypot(dx, dy);
      if (far > 1.1) {
        dx *= 1.1 / far;
        dy *= 1.1 / far;
      }
      this.circle(x, y, radius, FAINT);
      c.fillStyle = FAINT;
      c.fillRect(x - radius, y - 0.5, radius * 2, 1);
      c.fillRect(x - 0.5, y - radius, 1, radius * 2);
      // The pressure on the tire, as the size of the inner ring.
      this.circle(x, y, Math.min(1.15, w.load / (w.staticLoad * 2)) * radius, sliding ? PINK : GREEN, 2.5);
      c.beginPath();
      c.arc(x + dx * radius, y + dy * radius, 5, 0, 2 * Math.PI);
      c.fillStyle = '#fff';
      c.fill();
      this.wheelName(car, i, x + 57, y - 22);
      this.text(w.tire.slip.toFixed(1), x + 57, y + 8, 28, sliding ? PINK : '#fff');
      this.text('slip', x + 96, y + 8, 14, DIM);
      this.text(`${(w.load / 1000).toFixed(1)} kN`, x + 57, y + 28, 15);
    });
    if (car.config.drivetrain.layout !== 'awd') return;
    const front = Math.round(car.simulation.drivetrain.frontShare * 100);
    this.text(`Drive: ${front} % front, ${100 - front} % rear`, 20, 240, 15);
  }

  private suspension(car: Car): void {
    const { c } = this;
    car.simulation.wheels.forEach((w, i) => {
      const { bumpTravel, droopTravel, rideHeight } = w.suspension;
      const x = 20 + (i % 2) * 162,
        y = 14 + (i >> 1) * 116,
        height = 84,
        travel = w.compression + rideHeight;
      const at = (t: number): number =>
        y + height * (1 - Math.max(0, Math.min(1, (t + droopTravel) / (bumpTravel + droopTravel))));
      const atStop = travel >= bumpTravel || travel <= -droopTravel || !w.grounded;
      c.fillStyle = 'rgb(255 255 255 / 0.16)';
      c.fillRect(x, y, 14, height);
      c.fillStyle = atStop ? PINK : GREEN;
      c.fillRect(x, at(travel), 14, y + height - at(travel));
      c.fillStyle = '#fff';
      c.fillRect(x - 4, at(0) - 1, 22, 2);
      this.wheelName(car, i, x + 32, y + 12);
      this.text((travel * 100).toFixed(1), x + 32, y + 46, 28, atStop ? PINK : '#fff');
      this.text('cm', x + 86, y + 46, 14, DIM);
      this.text(w.grounded ? `${(w.load / 1000).toFixed(1)} kN` : 'in the air', x + 32, y + 68, 15);
    });
  }

  /** The tread that is left, from its left edge to its right one, as you would see it from behind. */
  private tires(car: Car): void {
    const { c } = this;
    car.simulation.wheels.forEach((w, i) => {
      const x = 20 + (i % 2) * 162,
        y = 14 + (i >> 1) * 116,
        height = 84,
        gone = w.tire.bare > 0.5,
        { baldAt } = w.tireConfig.wear;
      const { tread } = w.tire,
        across = w.side > 0 ? [tread[2], tread[1], tread[0]] : tread;
      across.forEach((worn, k) => {
        const left = gone ? 0 : Math.max(0, 1 - worn / baldAt);
        c.fillStyle = 'rgb(255 255 255 / 0.16)';
        c.fillRect(x + k * 13, y, 11, height);
        c.fillStyle = heatColor(1 - left, -1, 0, 1);
        c.fillRect(x + k * 13, y + height * (1 - left), 11, height * left);
      });
      const left = gone ? 0 : Math.max(0, 1 - w.tire.wear / baldAt);
      this.wheelName(car, i, x + 50, y + 12);
      this.text(`${Math.ceil(left * 100)}`, x + 50, y + 42, 28, left === 0 ? PINK : '#fff');
      this.text('% tread', x + 92, y + 42, 14, DIM);
      this.text((w.tire.flatSpots.depth * 1000).toFixed(1), x + 50, y + 72, 28);
      this.text('mm flat', x + 92, y + 72, 14, DIM);
    });
  }

  private heat(car: Car): void {
    const { c } = this,
      { glow } = car.config.brakes;
    car.simulation.wheels.forEach((w, i) => {
      const x = 20 + (i % 2) * 162,
        y = 14 + (i >> 1) * 116;
      c.fillStyle = heatColor(w.tire.temperature, 20, 90, 170);
      c.beginPath();
      c.roundRect(x, y, 26, 84, 7);
      c.fill();
      c.fillStyle =
        w.brakeTemperature > glow.startTemperature ? '#ff8a3c' : heatColor(w.brakeTemperature, 20, 250, 700);
      c.fillRect(x + 31, y + 18, 6, 48);
      this.wheelName(car, i, x + 50, y + 12);
      this.text(`${w.tire.temperature.toFixed(0)}°`, x + 50, y + 42, 28);
      this.text('tire', x + 92, y + 42, 14, DIM);
      this.text(`${w.brakeTemperature.toFixed(0)}°`, x + 50, y + 72, 28);
      this.text('disc', x + 98, y + 72, 14, DIM);
    });
    this.surroundings(car);
  }

  /** Engine, coolant and gearbox as bars, and the brake fluid at each wheel. Pink no longer works as it should. */
  private fluids(car: Car): void {
    const { c } = this,
      { engine, coolant, transmission, brakeLines } = car.temperatures,
      { fluids } = car,
      { leaks, engineCondition, gearboxCondition, clutchCondition, brokenDifferentials, fuelLevel } =
        car.state.getState(),
      { litres, per100km, perHour } = car.fuel,
      { clutch, differentials } = car.temperatures,
      { heat } = car.simulation.drivetrain,
      { radiator } = car.config.engine.thermal;
    const rows = [
      ['Engine', engine, 105, 160, engineCondition !== 'healthy', 'oil', 'engineOil'],
      ['Coolant', coolant, 90, 125, heat.torque < 1 && coolant > radiator.fullyOpen, '', 'coolant'],
      [
        'Gearbox',
        transmission,
        85,
        160,
        gearboxCondition !== 'healthy' || (heat.efficiency < 1 && transmission > 100),
        '',
        'transmissionFluid',
      ],
    ] as const;
    const level = (fluid: keyof typeof fluids, name: string, x: number, y: number): void =>
      this.text(
        `${leaks[fluid] ? 'Leaking, ' : ''}${Math.ceil(fluids[fluid] * 100)} % ${name}`,
        x,
        y,
        14,
        leaks[fluid] ? PINK : DIM,
      );
    rows.forEach(([name, value, good, hot, fading, filling, fluid], i) => {
      const y = 14 + i * 46,
        width = 176;
      this.text(name, 20, y + 12, 14, DIM);
      this.text(`${value.toFixed(0)}°`, 20, y + 38, 28, fading ? PINK : '#fff');
      level(fluid, filling, 120, y + 12);
      c.fillStyle = 'rgb(255 255 255 / 0.16)';
      c.fillRect(120, y + 18, width, 14);
      c.fillStyle = heatColor(value, 20, good, hot);
      c.fillRect(120, y + 18, width * Math.max(0, Math.min(1, value / hot)), 14);
    });
    this.text('Brake fluid', 20, 166, 14, DIM);
    level('brakeFluid', '', 120, 166);
    const use = per100km === null ? `${perHour.toFixed(1)} l/h` : `${Math.min(99, per100km).toFixed(0)} l/100 km`;
    this.text(
      `${leaks.fuel ? 'Fuel leaking,' : 'Fuel'} ${litres.toFixed(1)} l, ${use}`,
      20,
      245,
      15,
      fuelLevel === 'ok' && !leaks.fuel ? '#fff' : PINK,
    );
    car.simulation.wheels.forEach((w, i) => {
      const x = 20 + i * 74;
      this.text(`${brakeLines[i]!.toFixed(0)}°`, x, 190, 25, w.brakeLinePressure < 1 ? PINK : '#fff');
      this.text(WHEELS[i]!, x, 206, 14, DIM);
    });
    const hottest = Math.max(differentials.front, differentials.center, differentials.rear);
    this.text(`Clutch ${clutch.toFixed(0)}°`, 20, 227, 15, clutchCondition === 'healthy' ? '#fff' : PINK);
    this.text(`Differentials ${hottest.toFixed(0)}°`, 120, 227, 15, brokenDifferentials.length === 0 ? '#fff' : PINK);
  }

  private surroundings(car: Car): void {
    const { air, road } = car.temperatures,
      onRoad = road.reduce((sum, t) => sum + t, 0) / road.length;
    this.text(`Air ${air.toFixed(0)}°`, 20, 231, 15);
    this.text(`Road ${onRoad.toFixed(0)}°`, 98, 231, 15);
  }

  /** The car from its left side, as steep as it is, with the forces of the air on it. */
  private air(car: Car): void {
    const { c } = this,
      { air } = car,
      nose = new Vector3(0, 0, 1).applyQuaternion(car.quaternion),
      roof = new Vector3(0, 1, 0).applyQuaternion(car.quaternion);
    const pitch = Math.atan2(nose.y, Math.hypot(nose.x, nose.z) * (roof.y < 0 ? -1 : 1));
    c.save();
    c.translate(104, 118);
    // Down is positive on a canvas.
    c.rotate(-pitch);
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(-62, 12);
    c.lineTo(-64, -2);
    c.bezierCurveTo(-40, -6, -36, -20, -8, -20);
    c.bezierCurveTo(14, -20, 22, -6, 60, 0);
    c.lineTo(62, 12);
    c.closePath();
    c.fill();
    c.fillStyle = '#0d1117';
    for (const x of [-38, 38]) {
      c.beginPath();
      c.arc(x, 12, 10, 0, 2 * Math.PI);
      c.fill();
      c.strokeStyle = '#fff';
      c.lineWidth = 2.5;
      c.stroke();
    }
    // One pixel is 60 N, up to where the picture ends.
    const arrow = (x: number, force: number, color: string): void => {
      const length = Math.max(-62, Math.min(62, force / 60));
      if (Math.abs(length) < 2) return;
      const from = length > 0 ? 26 : -26,
        tip = Math.sign(length) * 6;
      c.fillStyle = color;
      c.fillRect(x - 2, -from, 4, length);
      c.beginPath();
      c.moveTo(x - 7, -from + length);
      c.lineTo(x + 7, -from + length);
      c.lineTo(x, -from + length + tip);
      c.fill();
    };
    arrow(38, air.downforceFront, GREEN);
    arrow(-38, air.downforceRear, GREEN);
    arrow(18, -air.lift, PINK);
    c.restore();
    const kilo = (force: number): string => `${(force / 1000).toFixed(2)} kN`;
    const rows = [
      ['Drag', kilo(air.drag)],
      ['Downforce', kilo(air.downforceFront + air.downforceRear)],
      ['Lift', kilo(air.lift)],
      ['Draft', `${(air.draft * 100).toFixed(0)} %`],
    ] as const;
    const wind = air.wind.clone().applyQuaternion(car.quaternion.clone().invert());
    if (wind.length() > 0.5) {
      const from =
        Math.abs(wind.x) > Math.abs(wind.z) ? (wind.x > 0 ? 'the right' : 'the left') : wind.z > 0 ? 'behind' : 'ahead';
      this.text(`Wind ${(wind.length() * 3.6).toFixed(0)} km/h from ${from}`, 20, 220, 15);
    }
    rows.forEach(([name, value], i) => {
      this.text(name, 212, 30 + i * 52, 14, DIM);
      this.text(value, 212, 54 + i * 52, 25);
    });
  }

  private body(car: Car): void {
    const { c, force } = this,
      x = 104,
      y = 112,
      radius = 84,
      full = 1.5;
    for (const g of [0.5, 1, 1.5]) this.circle(x, y, (radius * g) / full, FAINT);
    c.fillStyle = FAINT;
    c.fillRect(x - radius, y - 0.5, radius * 2, 1);
    c.fillRect(x - 0.5, y - radius, 1, radius * 2);
    const size = Math.hypot(force.x, force.y),
      shrink = Math.min(1, full / (size || 1));
    c.beginPath();
    // Bodies are thrown the other way, as you are in the seat.
    c.arc(x - (force.x * shrink * radius) / full, y + (force.y * shrink * radius) / full, 7, 0, 2 * Math.PI);
    c.fillStyle = PINK;
    c.fill();
    const { softBody, drivetrain } = car.simulation;
    const rows = [
      ['Force', `${size.toFixed(2)} g`],
      ['Engine', `${(Math.round(car.rpm / 10) * 10).toFixed(0)} rpm`],
      ['Torque', `${drivetrain.engineTorque.toFixed(0)} Nm`],
      ['Crushed', `${((softBody?.maxDamage ?? 0) * 100).toFixed(0)} cm`],
    ] as const;
    rows.forEach(([name, value], i) => {
      this.text(name, 212, 30 + i * 52, 14, DIM);
      this.text(value, 212, 54 + i * 52, 25);
    });
  }
}
