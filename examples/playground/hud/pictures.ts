import { Color, Vector3 } from 'three';

import { Motion } from './Motion.js';
import { fullTorque, type SectionName, type Source, treadLeft } from './readings.js';

/** The colours of the signs, for canvases, which cannot read them from the style sheet. */
export const INK = {
  white: '#ffffff',
  quiet: 'rgb(214 228 246 / 0.78)',
  faint: 'rgb(214 228 246 / 0.28)',
  well: 'rgb(214 228 246 / 0.14)',
  deep: '#04203f',
  good: '#4bd58a',
  watch: '#ffc917',
  bad: '#ff6b5e',
  cold: '#6db8ff',
} as const;
/** Where the columns of the four wheels begin, and how wide each is, as shares of the width. The tables use the same. */
const COLUMNS = { from: 0.36, each: 0.16 };

/** Blue when cold, green when it works best, red when too hot. */
export function heatColor(value: number, cold: number, good: number, hot: number): string {
  const between = (from: string, to: string, t: number): string =>
    `#${new Color(from).lerp(new Color(to), Math.max(0, Math.min(1, t))).getHexString()}`;
  return value < good
    ? between(INK.cold, INK.good, (value - cold) / (good - cold))
    : between(INK.good, INK.bad, (value - good) / (hot - good));
}

/** Draws into `width` by `height` units. A unit is a sixteenth of the font size, so that pictures grow with the text. */
type Draw = (c: CanvasRenderingContext2D, width: number, height: number, source: Source) => void;
export interface PictureOf {
  /** In units. */
  readonly height: number;
  readonly label: string;
  readonly draw: Draw;
}

function ring(c: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, width = 1.5): void {
  c.beginPath();
  c.arc(x, y, radius, 0, 2 * Math.PI);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
function dot(c: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  c.beginPath();
  c.arc(x, y, radius, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
}
function words(c: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign = 'left'): void {
  c.font = "600 12px 'Barlow Semi Condensed', sans-serif";
  c.fillStyle = INK.quiet;
  c.textAlign = align;
  c.fillText(text, x, y);
}
/** Calls back with the middle of each wheel's column. */
function eachWheel(
  width: number,
  { car }: Source,
  draw: (wheel: Source['car']['simulation']['wheels'][number], x: number) => void,
): void {
  car.simulation.wheels.forEach((wheel, i) => draw(wheel, width * (COLUMNS.from + COLUMNS.each * (i + 0.5))));
}

/** Throttle, brake and steering of the last seconds, newest on the right. */
const traces: Draw = (c, width, height, { motion }) => {
  const { samples } = motion,
    lane = height - 18,
    step = width / (Motion.kept - 1),
    from = width - (samples.length - 1) * step;
  c.fillStyle = INK.well;
  c.fillRect(0, 0, width, lane);
  c.fillStyle = INK.faint;
  c.fillRect(0, lane / 2 - 0.5, width, 1);
  const line = (color: string, of: (i: number) => number): void => {
    c.beginPath();
    for (let i = 0; i < samples.length; i++) c.lineTo(from + i * step, lane - 2 - of(i) * (lane - 4));
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.lineJoin = 'round';
    c.stroke();
  };
  line(INK.white, (i) => 0.5 - samples[i]!.steer / 2);
  line(INK.bad, (i) => samples[i]!.brake);
  line(INK.good, (i) => samples[i]!.throttle);
  let x = 0;
  for (const [name, color] of [
    ['Throttle', INK.good],
    ['Brake', INK.bad],
    ['Steering', INK.white],
  ] as const) {
    c.fillStyle = color;
    c.fillRect(x, height - 8, 12, 3);
    words(c, name, x + 16, height - 2);
    x += 76;
  }
  words(c, 'Last 8 s', width, height - 2, 'right');
};

/** Each ring is the grip a tire has. The dot is what it uses: outside the ring it slides. */
const grip: Draw = (c, width, height, source) => {
  words(c, 'Dot past the ring:', 0, height / 2 - 2);
  words(c, 'the tire slides', 0, height / 2 + 13);
  eachWheel(width, source, (w, x) => {
    const y = height / 2,
      radius = Math.min(height / 2 - 4, (width * COLUMNS.each) / 2 - 4),
      sliding = w.tire.slip > 1;
    const peak = Math.tan((w.tireConfig.peakSlipAngle * Math.PI) / 180);
    let dx = Math.tan(w.tire.slipAngle) / peak,
      dy = -w.tire.slipRatio / w.tireConfig.peakSlipRatio;
    const far = Math.hypot(dx, dy);
    if (far > 1.25) {
      dx *= 1.25 / far;
      dy *= 1.25 / far;
    }
    const inner = radius * 0.78;
    // The load on the tire, as the size of the disc.
    dot(c, x, y, Math.min(1, w.load / (w.usualLoad * 2.2)) * inner, INK.well);
    c.fillStyle = INK.faint;
    c.fillRect(x - radius, y - 0.5, radius * 2, 1);
    c.fillRect(x - 0.5, y - radius, 1, radius * 2);
    ring(c, x, y, inner, sliding ? INK.bad : INK.good, 2.5);
    dot(c, x + dx * inner, y + dy * inner, 4.5, INK.white);
  });
};

const suspension: Draw = (c, width, height, source) => {
  words(c, 'Line: where it', 0, height / 2 - 2);
  words(c, 'rests', 0, height / 2 + 13);
  eachWheel(width, source, (w, x) => {
    const { bumpTravel, droopTravel, rideHeight } = w.suspension,
      travel = w.compression + rideHeight,
      at = (t: number): number =>
        2 + (height - 4) * (1 - Math.max(0, Math.min(1, (t + droopTravel) / (bumpTravel + droopTravel))));
    const atStop = travel >= bumpTravel || travel <= -droopTravel || !w.grounded;
    c.fillStyle = INK.well;
    c.fillRect(x - 9, 2, 18, height - 4);
    c.fillStyle = atStop ? INK.bad : INK.good;
    c.fillRect(x - 9, at(travel), 18, height - 2 - at(travel));
    c.fillStyle = INK.white;
    c.fillRect(x - 14, at(0) - 1, 28, 2);
  });
};

/** The tread that is left, from its left edge to its right one, as you would see it from behind, in the colour of its heat. */
const tires: Draw = (c, width, height, source) => {
  words(c, 'Height: tread', 0, height / 2 - 2);
  words(c, 'Colour: heat', 0, height / 2 + 13);
  eachWheel(width, source, (w, x) => {
    const order = w.side > 0 ? ([2, 1, 0] as const) : ([0, 1, 2] as const),
      color = heatColor(w.tire.temperature, 15, 85, 170);
    order.forEach((strip, k) => {
      const left = treadLeft(w, strip),
        at = x - 18 + k * 12.5;
      c.fillStyle = INK.well;
      c.fillRect(at, 2, 11, height - 4);
      c.fillStyle = color;
      c.fillRect(at, 2 + (height - 4) * (1 - left), 11, (height - 4) * left);
    });
  });
};

/** Discs in the colour of their heat. The arc around each is how hard it brakes. */
const brakes: Draw = (c, width, height, source) => {
  words(c, 'Arc: how hard', 0, height / 2 - 2);
  words(c, 'it brakes', 0, height / 2 + 13);
  eachWheel(width, source, (w, x) => {
    const y = height / 2,
      radius = Math.min(height / 2 - 4, (width * COLUMNS.each) / 2 - 4);
    ring(c, x, y, radius, INK.well, 4);
    const force = Math.min(1, w.brakeTorque / Math.max(1, w.maxBrakeTorque));
    if (force > 0.01) {
      c.beginPath();
      c.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + force * 2 * Math.PI);
      c.strokeStyle = INK.white;
      c.lineWidth = 4;
      c.stroke();
    }
    ring(c, x, y, radius * 0.58, heatColor(w.brakeTemperature, 20, 250, 700), radius * 0.36);
  });
};

/** What the engine can give at which revs, and what it gives now. */
const engine: Draw = (c, width, height, { car }) => {
  const { limiterRpm } = car.config.engine,
    { engineTorque, engineSpeed } = car.simulation.drivetrain,
    bottom = height - 16,
    steps = 60;
  const torque = Array.from({ length: steps + 1 }, (_, i) => fullTorque(car.config, (limiterRpm * i) / steps)),
    power = torque.map((t, i) => (t * ((limiterRpm * i) / steps) * Math.PI) / 30_000);
  const most = { torque: Math.max(...torque) * 1.08, power: Math.max(...power) * 1.08 };
  c.fillStyle = INK.well;
  c.fillRect(0, 0, width, bottom);
  const line = (values: readonly number[], top: number, color: string): void => {
    c.beginPath();
    values.forEach((v, i) => c.lineTo((width * i) / steps, bottom - (bottom * v) / top));
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.stroke();
  };
  line(torque, most.torque, INK.white);
  line(power, most.power, INK.watch);
  const x = width * Math.min(1, car.rpm / limiterRpm);
  c.fillStyle = INK.faint;
  c.fillRect(x - 0.5, 0, 1, bottom);
  const y = (v: number, top: number): number => bottom - bottom * Math.max(0, Math.min(1, v / top));
  dot(c, x, y(engineTorque, most.torque), 4.5, INK.white);
  dot(c, x, y((engineTorque * engineSpeed) / 1000, most.power), 4.5, INK.watch);
  c.fillStyle = INK.white;
  c.fillRect(0, height - 7, 12, 3);
  words(c, `Torque, up to ${(most.torque / 1.08).toFixed(0)} Nm`, 16, height - 1);
  c.fillStyle = INK.watch;
  c.fillRect(width / 2, height - 7, 12, 3);
  words(c, `Power, up to ${(most.power / 1.08).toFixed(0)} kW`, width / 2 + 16, height - 1);
};

/** The car from its left side, as steep as it is, with the forces of the air on it. */
const air: Draw = (c, width, height, { car }) => {
  const nose = new Vector3(0, 0, 1).applyQuaternion(car.quaternion),
    roof = new Vector3(0, 1, 0).applyQuaternion(car.quaternion);
  const pitch = Math.atan2(nose.y, Math.hypot(nose.x, nose.z) * (roof.y < 0 ? -1 : 1));
  c.save();
  c.translate(width / 2, height / 2 + 12);
  // Down is positive on a canvas.
  c.rotate(-pitch);
  c.fillStyle = INK.white;
  c.beginPath();
  c.moveTo(-62, 12);
  c.lineTo(-64, -2);
  c.bezierCurveTo(-40, -6, -36, -20, -8, -20);
  c.bezierCurveTo(14, -20, 22, -6, 60, 0);
  c.lineTo(62, 12);
  c.closePath();
  c.fill();
  for (const x of [-38, 38]) {
    dot(c, x, 12, 10, INK.deep);
    ring(c, x, 12, 10, INK.white, 2.5);
  }
  // One unit is 80 N, up to where the picture ends.
  const arrow = (x: number, force: number, color: string): void => {
    const length = Math.max(-34, Math.min(34, force / 80));
    if (Math.abs(length) < 1.5) return;
    // Pushes come from above, lift from the floor.
    const from = length > 0 ? -26 - length : 26 - length,
      tip = Math.sign(length) * 6;
    c.fillStyle = color;
    c.fillRect(x - 2, from, 4, length);
    c.beginPath();
    c.moveTo(x - 7, from + length);
    c.lineTo(x + 7, from + length);
    c.lineTo(x, from + length + tip);
    c.fill();
  };
  arrow(38, car.air.downforceFront, INK.good);
  arrow(-38, car.air.downforceRear, INK.good);
  arrow(12, -car.air.lift, INK.bad);
  const drag = Math.min(60, car.air.drag / 80);
  if (drag > 1.5) {
    c.fillStyle = INK.watch;
    c.fillRect(74, -2, drag, 4);
    c.beginPath();
    c.moveTo(74, -7);
    c.lineTo(74, 7);
    c.lineTo(68, 0);
    c.fill();
  }
  c.restore();
  words(c, 'Rear', 0, height - 4);
  words(c, 'Front', width, height - 4, 'right');
};

/** The force on whoever sits inside, and where it was a moment ago. */
const force: Draw = (c, width, height, { motion }) => {
  const x = width / 2,
    y = height / 2,
    radius = height / 2 - 3,
    full = 1.5;
  for (const g of [0.5, 1, 1.5]) ring(c, x, y, (radius * g) / full, INK.faint, 1);
  c.fillStyle = INK.faint;
  c.fillRect(x - radius, y - 0.5, radius * 2, 1);
  c.fillRect(x - 0.5, y - radius, 1, radius * 2);
  const place = (side: number, ahead: number): readonly [number, number] => {
    const shrink = Math.min(1, full / (Math.hypot(side, ahead) || 1));
    // Bodies are thrown the other way, as you are in the seat.
    return [x - (side * shrink * radius) / full, y + (ahead * shrink * radius) / full];
  };
  c.beginPath();
  for (const { side, ahead } of motion.samples.slice(-60)) c.lineTo(...place(side, ahead));
  c.strokeStyle = INK.quiet;
  c.lineWidth = 1.5;
  c.stroke();
  dot(c, ...place(motion.force.side, motion.force.ahead), 6, INK.watch);
  words(c, 'Braking', x, 12, 'center');
  words(c, '1.5 g', x + radius + 6, y + 4);
};

/** The car from above. What is cracked turns yellow, what is gone red. */
const body: Draw = (c, width, height, { car }) => {
  const { body: parts } = car.state.getState(),
    colors = { intact: INK.faint, cracked: INK.watch, gone: INK.bad } as const;
  c.save();
  c.translate(width / 2, height / 2);
  const part = (name: keyof typeof parts, points: readonly (readonly [number, number])[]): void => {
    for (const mirror of name.startsWith('left') || name.startsWith('right')
      ? [name.startsWith('left') ? -1 : 1]
      : [1]) {
      c.beginPath();
      for (const [x, y] of points) c.lineTo(x, y * mirror);
      c.closePath();
      c.fillStyle = colors[parts[name]];
      c.fill();
    }
  };
  // The nose points to the right.
  c.beginPath();
  c.roundRect(-86, -36, 172, 72, 18);
  c.strokeStyle = INK.white;
  c.lineWidth = 2;
  c.stroke();
  part('frontBumper', [
    [74, -33],
    [83, -22],
    [83, 22],
    [74, 33],
  ]);
  part('rearBumper', [
    [-76, -33],
    [-83, -24],
    [-83, 24],
    [-76, 33],
  ]);
  part('windscreen', [
    [20, -25],
    [34, -29],
    [34, 29],
    [20, 25],
  ]);
  part('rearWindow', [
    [-44, -24],
    [-56, -27],
    [-56, 27],
    [-44, 24],
  ]);
  for (const side of ['left', 'right'] as const) {
    part(`${side}Window`, [
      [-40, 26],
      [16, 26],
      [26, 32],
      [-48, 32],
    ]);
    part(`${side}Mirror`, [
      [22, 38],
      [30, 38],
      [28, 46],
      [22, 46],
    ]);
  }
  c.restore();
  words(c, 'Rear', 0, height / 2 + 4);
  words(c, 'Front', width, height / 2 + 4, 'right');
};

export const PICTURES: Readonly<Partial<Record<SectionName, PictureOf>>> = {
  Driving: { height: 92, label: 'Throttle, brake and steering over the last 8 seconds', draw: traces },
  Grip: { height: 62, label: 'How much of its grip each tire uses', draw: grip },
  Suspension: { height: 72, label: 'Suspension travel of each wheel', draw: suspension },
  Tires: { height: 62, label: 'Tread and heat of each tire', draw: tires },
  Brakes: { height: 62, label: 'Heat and force of each brake', draw: brakes },
  Engine: { height: 108, label: 'Torque and power over revs', draw: engine },
  Air: { height: 104, label: 'Forces of the air on the car', draw: air },
  Motion: { height: 124, label: 'Force on the driver', draw: force },
  Body: { height: 98, label: 'Damage seen from above', draw: body },
};
