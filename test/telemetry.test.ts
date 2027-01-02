import { describe, expect, it } from 'bun:test';

import { Quaternion, Vector3 } from 'three';

import { Motion } from '../examples/playground/hud/Motion.js';
import { fullTorque, judge, number, peaks, type Reading, SECTIONS } from '../examples/playground/hud/readings.js';
import { Car, type PresetName, presets, resolveCarConfig, Rewind, type WheelIndex } from '../src/index.js';

const FRAME = 1 / 60;
const drive = (car: Car, motion: Motion, seconds: number): void => {
  for (let i = 0; i < seconds * 60; i++) {
    car.update(FRAME);
    motion.update(car, FRAME);
  }
};
const readAll = (car: Car, motion: Motion): Readonly<Record<string, Reading>> => {
  const source = { car, motion, units: 'km/h' } as const;
  return Object.fromEntries(
    SECTIONS.flatMap(({ name, rows = [], wheels = [] }) => [
      ...rows.map((row) => [`${name}: ${row.label}`, row.read(source)] as const),
      ...wheels.flatMap((row) =>
        car.simulation.wheels.map(
          (wheel, i) => [`${name}: ${row.label} ${i}`, row.read(wheel, source, i as WheelIndex)] as const,
        ),
      ),
    ]),
  );
};
function expectReadable(readings: Readonly<Record<string, Reading>>): void {
  for (const [name, { text, unit = '', fill = 0 }] of Object.entries(readings)) {
    expect(`${name} ${text}${unit}`).not.toMatch(/NaN|Infinity|undefined|null|\[object/);
    expect(text).not.toBe('');
    expect(fill).toBeGreaterThanOrEqual(0);
    expect(fill).toBeLessThanOrEqual(1);
  }
}

describe('telemetry', () => {
  it.each(Object.keys(presets) as PresetName[])('can be read in every state of %s', (name) => {
    const car = new Car(presets[name]),
      motion = new Motion();
    expectReadable(readAll(car, motion));
    car.input.throttle = 1;
    car.input.steer = 0.3;
    drive(car, motion, 3);
    expectReadable(readAll(car, motion));
    car.damageEngine(1);
    car.damageGearbox(1);
    car.breakGear(-1);
    car.breakDifferential(car.config.drivetrain.layout === 'fwd' ? 'front' : 'rear');
    car.blowTire(0);
    car.breakBodyPart('windscreen', 'crack');
    car.breakBodyPart('frontBumper');
    car.setFuel(0);
    for (const fluid of ['coolant', 'engineOil', 'transmissionFluid', 'brakeFluid'] as const) car.leak(fluid);
    drive(car, motion, 1);
    expectReadable(readAll(car, motion));
  });

  it('calls a fresh car good, and names what is broken', () => {
    const car = new Car({}),
      motion = new Motion();
    drive(car, motion, 1);
    const wrong = (): string[] =>
      Object.entries(readAll(car, motion))
        .filter(([, { status }]) => status === 'bad' || status === 'watch')
        .map(([name]) => name);
    expect(wrong()).toEqual([]);
    car.blowTire(2);
    car.breakGear(3);
    car.breakBodyPart('rearBumper');
    const now = readAll(car, motion);
    expect(now['Tires: Condition 2']).toMatchObject({ text: 'Burst', status: 'bad' });
    expect(now['Drivetrain: Broken gears']).toMatchObject({ text: '3', status: 'bad' });
    expect(now['Body: Lost']).toMatchObject({ text: 'Rear bumper', status: 'bad' });
  });

  it('has one name for each section, and one for each reading in it', () => {
    expect(new Set(SECTIONS.map((s) => s.name)).size).toBe(SECTIONS.length);
    for (const { rows = [], wheels = [] } of SECTIONS) {
      const labels = [...rows, ...wheels].map((r) => r.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('tells which way the forces point', () => {
    const car = new Car({}),
      motion = new Motion();
    drive(car, motion, 1);
    expect(motion.force.up).toBeCloseTo(1, 1);
    car.input.throttle = 1;
    drive(car, motion, 2);
    expect(motion.force.ahead).toBeGreaterThan(0.2);
    Object.assign(car.input, { throttle: 0.4, steer: 0.5 });
    drive(car, motion, 1);
    // Turning right pushes the car to the right, and turns it clockwise.
    expect(motion.force.side).toBeGreaterThan(0.2);
    expect(motion.yawRate).toBeGreaterThan(3);
    expect(motion.roll).toBeLessThan(0);
    Object.assign(car.input, { throttle: 0, steer: 0, brake: 1 });
    drive(car, motion, 0.5);
    expect(motion.force.ahead).toBeLessThan(-0.4);
    expect(motion.most.braking).toBeGreaterThan(0.4);
  });

  it('does not take a jump for a drive', () => {
    const car = new Car({}),
      motion = new Motion();
    car.input.throttle = 1;
    drive(car, motion, 3);
    expect(motion.distance).toBeGreaterThan(10);
    car.reset({ position: new Vector3(500, 0, 0), quaternion: new Quaternion() });
    car.input.throttle = 0;
    motion.update(car, FRAME);
    expect(motion.distance).toBeLessThan(0.1);
    expect(Math.abs(motion.force.ahead)).toBeLessThan(0.1);
  });

  it('takes rewinding for neither a force nor a way driven', () => {
    const car = new Car({}),
      motion = new Motion(),
      film = new Rewind([car], { seconds: 10 });
    car.input.throttle = 1;
    for (let i = 0; i < 180; i++) {
      car.update(FRAME);
      film.record(FRAME);
      motion.update(car, FRAME);
    }
    const { distance } = motion,
      samples = motion.samples.length;
    for (let i = 0; i < 40; i++) {
      film.back(FRAME * 2);
      car.render(FRAME);
      motion.rewind(FRAME * 2);
      motion.update(car, 0);
    }
    motion.update(car, FRAME);
    expect(motion.most.braking).toBeLessThan(0.05);
    expect(motion.distance).toBeCloseTo(distance, 1);
    expect(motion.samples.length).toBeLessThan(samples - 30);
  });

  it('draws the same torque that the engine gives', () => {
    for (const name of Object.keys(presets) as PresetName[]) {
      const config = resolveCarConfig(presets[name]),
        { power, torque } = peaks(config);
      expect(torque).toBeGreaterThan(100);
      // Nobody gets more than the best torque at the highest revs.
      expect(power).toBeLessThan((torque * config.engine.limiterRpm * Math.PI) / 30_000);
      expect(fullTorque(config, 0)).toBe(config.engine.torqueCurve[0]![1]);
    }
  });

  it('judges in both directions, and writes numbers without a minus before nothing', () => {
    expect([10, 50, 90].map((v) => judge(v, 40, 80))).toEqual(['good', 'watch', 'bad']);
    expect([0.9, 0.5, 0.1].map((v) => judge(v, 0.6, 0.25))).toEqual(['good', 'watch', 'bad']);
    expect([number(-0.04, 1), number(-1.25, 1), number(3)]).toEqual(['0.0', '−1.3', '3']);
  });
});
