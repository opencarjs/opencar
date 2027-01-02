import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, type Material, Mesh, MeshStandardMaterial, type Quaternion, Vector3 } from 'three';

import { describeSound } from '../src/audio/CarAudio.js';
import { Car } from '../src/Car.js';
import { CarGroup } from '../src/CarGroup.js';
import { checksum } from '../src/net/bits.js';
import { NUMBER } from '../src/net/CarFrame.js';
import { GhostCar, GhostLap, GhostRecorder, packCar, RemoteCar } from '../src/net/index.js';
import { unpackCar } from '../src/net/packet.js';
import { activeAero } from '../src/parts/activeAero.js';
import { popUpLights } from '../src/parts/popUpLights.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { Rewind } from '../src/Rewind.js';
import { Spokes } from '../src/view/wheelModel.js';
import { FlatWorld } from '../src/world/VehicleWorld.js';
import { simulate, STEP } from './helpers.js';

/** The same numbers in every run. */
function dice(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A lively drive: full throttle, hard braking, quick turns and the handbrake now and then. */
const drive = (car: CarSimulation, t: number): void => {
  Object.assign(car.input, {
    throttle: t % 7 < 4.5 ? 1 : 0,
    brake: t % 7 > 5.5 ? 0.9 : 0,
    steer: Math.sin(t * 1.1) * 0.7 * Math.sin(t * 0.13),
    handbrake: t % 11 > 10.5 ? 1 : 0,
  });
  car.advance(STEP);
};

interface Pose {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
}
interface Trip {
  /** Where the car really was at a moment on the clock of its driver. */
  readonly at: (time: number) => Pose;
  /** Packets with the time they were sent. */
  readonly sent: readonly { readonly time: number; readonly data: Uint8Array }[];
  readonly end: number;
}
/** Drives for a while and packs the car 20 times a second. */
function travel(
  seconds: number,
  { start = 0, each }: { start?: number; each?: (car: CarSimulation, t: number) => void } = {},
): Trip {
  const car = simulate({}, { position: new Vector3(3000, 0, -2000), speed: 20 }),
    poses: Pose[] = [],
    sent: { time: number; data: Uint8Array }[] = [];
  for (let i = 0; i < seconds / STEP; i++) {
    drive(car, i * STEP);
    each?.(car, i * STEP);
    poses.push({ position: car.position.clone(), quaternion: car.quaternion.clone() });
    if (i % 12 === 0) sent.push({ time: start + i * STEP, data: packCar(car, start + i * STEP) });
  }
  return {
    sent,
    end: start + seconds,
    at(time) {
      const x = Math.min(Math.max(0, (time - start) / STEP), poses.length - 1.001),
        i = Math.floor(x),
        [a, b] = [poses[i]!, poses[i + 1]!];
      return {
        position: a.position.clone().lerp(b.position, x - i),
        quaternion: a.quaternion.clone().slerp(b.quaternion, x - i),
      };
    },
  };
}

interface Line {
  /** Share of packets that never arrive. */
  readonly loss?: number;
  /** Mean of the delay that comes on top of 50 ms, in s. Some packets wait several times as long. */
  readonly jitter?: number;
  readonly twice?: number;
}
type Arrival = readonly [at: number, data: Uint8Array];
/** When each packet arrives, on the clock of whoever watches, which starts at zero. */
function transmit({ sent }: Trip, { loss = 0, jitter = 0, twice = 0 }: Line = {}, seed = 7): Arrival[] {
  const roll = dice(seed),
    first = sent[0]!.time,
    arrivals: Arrival[] = [];
  for (const { time, data } of sent) {
    const copies = roll() < loss ? 0 : roll() < twice ? 2 : 1;
    for (let i = 0; i < copies; i++) arrivals.push([time - first + 0.05 - Math.log(1 - roll()) * jitter, data]);
  }
  return arrivals.sort((a, b) => a[0] - b[0]);
}

/** Shows what arrives at 60 pictures per second. Calls back once the picture has reached the first packet. */
function watch(
  remote: RemoteCar,
  arrivals: readonly Arrival[],
  seconds: number,
  each: (now: number) => void = () => undefined,
): void {
  let next = 0,
    start: number | null = null;
  for (let i = 1; i <= seconds * 60; i++) {
    for (; next < arrivals.length && arrivals[next]![0] <= i / 60; next++) {
      const [, data] = arrivals[next]!;
      if (remote.receive(data)) start ??= unpackCar(data)!.time;
    }
    remote.update(1 / 60);
    if (start !== null && remote.time >= start) each(i / 60);
  }
}

/** How hard each picture pulls away from the two before it, in m/s^2. */
const jolts = (path: readonly Vector3[]): number[] =>
  path.slice(2).map(
    (p, i) =>
      p
        .clone()
        .addScaledVector(path[i + 1]!, -2)
        .add(path[i]!)
        .length() * 3600,
  );
const most = (values: readonly number[]): number => values.reduce((a, b) => Math.max(a, b), 0);
const numbersIn = (remote: Car): number[] => [
  ...remote.position,
  ...remote.quaternion.toArray(),
  ...remote.simulation.body.velocity,
  ...remote.simulation.wheels.flatMap((w) => [w.rotation, w.spin, w.load, w.deflection, w.steerAngle, w.camber]),
  remote.rpm,
];

describe('a packet', () => {
  it('carries the car precisely, also far from the origin', () => {
    const car = simulate({}, { position: new Vector3(9000, 120, -7000), speed: 30 }, new FlatWorld(120));
    let largest = 0;
    for (let i = 0; i < 2400; i++) {
      drive(car, i * STEP);
      if (i % 50 > 0) continue;
      const data = packCar(car, 12.5),
        frame = unpackCar(data)!,
        { drivetrain: d } = car;
      largest = Math.max(largest, data.length);
      expect(frame.time).toBe(12.5);
      expect(frame.position.distanceTo(car.position)).toBeLessThan(0.0006);
      expect(frame.quaternion.angleTo(car.quaternion)).toBeLessThan(0.0005);
      expect(frame.velocity.distanceTo(car.body.velocityAt(car.origin, new Vector3()))).toBeLessThan(0.01);
      expect(frame.angularVelocity.distanceTo(car.body.angularVelocity)).toBeLessThan(0.015);
      expect(frame.numbers[NUMBER.steer]).toBeCloseTo(car.steerAngle, 2);
      expect(frame.numbers[NUMBER.rpm]! / d.rpm).toBeCloseTo(1, 2);
      expect(frame.numbers[NUMBER.throttle]).toBeCloseTo(d.throttle, 1);
      for (const w of car.wheels) {
        expect(Math.abs(frame.numbers[NUMBER.spin + w.index]! - w.spin)).toBeLessThan(0.02 + Math.abs(w.spin) / 150);
        expect(Math.abs(frame.numbers[NUMBER.compression + w.index]! - w.compression)).toBeLessThan(0.0007);
      }
    }
    expect(largest).toBeLessThanOrEqual(60);
  });

  it('takes about 50 bytes, and less than 90 for a wreck', () => {
    const calm = simulate({}, { speed: 25 });
    for (let i = 0; i < 480; i++) calm.advance(STEP);
    expect(packCar(calm, 0).length).toBeLessThanOrEqual(53);
    const wreck = new Car({}, { parts: [activeAero(), ...popUpLights()] }),
      { simulation: s } = wreck;
    for (const wheel of [0, 1, 2, 3] as const) {
      wreck.blowTire(wheel);
      s.wheels[wheel].damage.set(0.1, 0, -0.1);
      s.wheels[wheel].brakeTemperature = 800;
      s.wheels[wheel].grounded = true;
      s.wheels[wheel].tire.slip = 3;
    }
    wreck.damageEngine(0.6);
    wreck.breakBodyPart('windscreen');
    wreck.send('wing.break');
    s.wheels[3].surfaceName = 'grass';
    expect(packCar(wreck, 0).length).toBeWithin(70, 90);
    wreck.dispose();
  });

  it('is ignored if it is broken, cut short or from something else', () => {
    const car = simulate({}, { speed: 20 }),
      good = packCar(car, 3),
      remote = new RemoteCar(),
      roll = dice(1);
    for (const data of [null, undefined, 'hello', 42, {}, [], new ArrayBuffer(0), new Uint8Array(5000), [...good]])
      expect(remote.receive(data)).toBe(false);
    for (let length = 0; length < good.length; length++) expect(remote.receive(good.slice(0, length))).toBe(false);
    expect(remote.receive(Uint8Array.from([...good, 0]))).toBe(false);
    for (let bit = 0; bit < good.length * 8; bit++) {
      const bad = good.slice();
      bad[bit >> 3]! ^= 1 << (bit % 8);
      expect(remote.receive(bad)).toBe(false);
    }
    for (let i = 0; i < 5000; i++)
      remote.receive(Uint8Array.from({ length: Math.floor(roll() * 90) }, () => roll() * 256));
    remote.update(1 / 60);
    // However it arrives, a good one still does.
    const room = new Uint8Array(good.length + 7);
    room.set(good, 3);
    expect(remote.receive(room.subarray(3, 3 + good.length))).toBe(true);
    expect(remote.receive(good.buffer)).toBe(false);
    remote.dispose();
  });

  it('never leads to nonsense, whatever somebody forges', () => {
    const roll = dice(2),
      remote = new RemoteCar({}, { parts: [activeAero(), ...popUpLights()] }),
      car = new Car({}, { parts: [activeAero(), ...popUpLights()] });
    let taken = 0;
    for (let i = 0; i < 4000; i++) {
      // The right start and sum, and noise in between, with a plausible time so that it is believed.
      const forged = i % 2 ? packCar(car, i / 60) : Uint8Array.from({ length: 90 }, () => roll() * 256);
      for (let n = 0; n < 6; n++) forged[5 + Math.floor(roll() * (forged.length - 5))] = roll() * 256;
      forged[0] = 0xc1;
      for (let end = forged.length; end > 50; end--) {
        const data = forged.slice(0, end);
        data[1] = checksum(data, 2);
        if (!unpackCar(data)) continue;
        if (remote.receive(data)) taken++;
        break;
      }
      remote.update(1 / 60);
      if (i % 20 === 0) expect(numbersIn(remote).every(Number.isFinite)).toBe(true);
    }
    expect(taken).toBeGreaterThan(500);
    for (const broken of [NaN, Infinity]) {
      car.simulation.position.x = broken;
      car.simulation.body.velocity.set(broken, broken, broken);
      car.simulation.quaternion.x = broken;
      const frame = unpackCar(packCar(car, 1))!;
      expect([...frame.position, ...frame.velocity, ...frame.quaternion.toArray()].every(Number.isFinite)).toBe(true);
    }
    expect(() => packCar(car, NaN)).toThrow('seconds');
    remote.dispose();
    car.dispose();
  });
});

describe('a remote car', () => {
  it('splashes through the rain of whoever shows it', () => {
    const car = simulate({}, { speed: 30 }),
      remote = new RemoteCar();
    const show = (): void => {
      for (let i = 0; i < 30; i++) {
        car.step(STEP * 4);
        remote.receive(packCar(car, i / 20));
        remote.update(1 / 20);
      }
    };
    show();
    expect(remote.simulation.wheels[0].wet.amount).toBe(0);
    remote.emit('rain', { water: 0.5 });
    show();
    const { waterDepth, wet } = remote.simulation.wheels[0];
    expect(waterDepth).toBe(0.5);
    expect(wet.amount).toBe(1);
    expect(describeSound(remote.simulation, 1 / 60).wetness).toBe(1);
  });

  // The time in packets starts over every 1024 s, and so does it in here.
  const START = 1010,
    trip = travel(21, { start: START }),
    truth = most(jolts(Array.from({ length: 1200 }, (_, i) => trip.at(START + i / 60).position)));

  for (const [name, line, distance, angle, delay] of [
    ['a perfect line', {}, 0.003, 0.001, 0.13],
    ['jitter', { jitter: 0.02, twice: 0.02 }, 0.04, 0.02, 0.2],
    ['jitter and loss', { jitter: 0.03, loss: 0.05, twice: 0.02 }, 0.04, 0.02, 0.25],
    ['a terrible line', { jitter: 0.06, loss: 0.2, twice: 0.05 }, 0.1, 0.05, 0.4],
  ] as const)
    it(`drives the true path smoothly over ${name}`, () => {
      const remote = new RemoteCar(),
        path: Vector3[] = [],
        behind: number[] = [];
      let off = 0,
        askew = 0,
        before = 0;
      watch(remote, transmit(trip, line), 20, (now) => {
        const real = trip.at(remote.time);
        off = Math.max(off, real.position.distanceTo(remote.position));
        askew = Math.max(askew, real.quaternion.angleTo(remote.quaternion));
        expect(remote.time).toBeGreaterThan(before);
        before = remote.time;
        path.push(remote.position.clone());
        behind.push(START + now - remote.time);
      });
      expect(path.length).toBeGreaterThan(1150);
      expect(off).toBeLessThan(distance);
      expect(askew).toBeLessThan(angle);
      expect(most(behind.slice(300))).toBeLessThan(delay);
      expect(most(jolts(path))).toBeLessThan(truth + 6);
      remote.dispose();
    });

  it('goes on when nothing comes, stops gently, and finds its way back', () => {
    const remote = new RemoteCar(),
      speeds: number[] = [],
      path: Vector3[] = [];
    // Nothing for more than a second, in the middle of it.
    const arrivals = transmit(trip).filter(([at]) => at < 10 || at > 11.2);
    watch(remote, arrivals, 14, (now) => {
      if (now > 9.5) path.push(remote.position.clone());
      if (now > 9.5 && now < 11.2) speeds.push(remote.simulation.body.velocity.length());
    });
    expect(speeds[0]).toBeGreaterThan(10);
    expect(speeds.at(-1)).toBe(0);
    for (const [i, speed] of speeds.slice(1).entries()) expect(speeds[i]! - speed).toBeLessThan(1.5);
    expect(remote.position.distanceTo(trip.at(remote.time).position)).toBeLessThan(0.01);
    // It is so far behind by then that it jumps, once.
    expect(jolts(path).filter((jolt) => jolt > 200).length).toBeLessThanOrEqual(2);
    expect(remote.silentFor).toBeLessThan(0.1);
    watch(remote, [], 3);
    expect(remote.silentFor).toBeWithin(3, 3.1);
    remote.dispose();
  });

  // In the worst moments, such as halfway through a slide, a long gap costs a hard tug, but never a jump.
  for (const [gap, limit] of [
    [0.2, 35],
    [0.4, 110],
  ] as const)
    it(`glides back after ${gap} s without packets, whatever the car was doing`, () => {
      const remote = new RemoteCar(),
        path: Vector3[] = [];
      watch(
        remote,
        transmit(trip).filter(([at]) => at < 2 || at % 1.7 > gap),
        20,
        () => path.push(remote.position.clone()),
      );
      expect(most(jolts(path))).toBeLessThan(limit);
      expect(remote.position.distanceTo(trip.at(remote.time).position)).toBeLessThan(0.3);
      remote.dispose();
    });

  it('jumps when the other one is put somewhere, and never shows what is in between', () => {
    const there = new Vector3(3100, 0, -1900);
    let moved = false;
    for (const how of ['reset', 'load', 'nearby'] as const) {
      const other = simulate({}, { position: there, speed: 20 }).save(),
        teleport = travel(6, {
          each: (car, t) => {
            if (Math.abs(t - 3) > STEP / 2) return;
            if (how === 'load') car.load(other);
            else
              car.reset({
                position: how === 'reset' ? there : car.position.clone().add(new Vector3(1.5, 0, 0)),
                speed: 20,
              });
            moved = true;
          },
        });
      const remote = new RemoteCar();
      let off = 0;
      watch(remote, transmit(teleport, { jitter: 0.01 }), 5.5, () => {
        // Within a packet of the jump, it may be on either side.
        if (Math.abs(remote.time - 3) < 0.06) return;
        off = Math.max(off, teleport.at(remote.time).position.distanceTo(remote.position));
      });
      expect(moved).toBe(true);
      expect(off).toBeLessThan(0.05);
      remote.dispose();
    }
  });

  it('follows a driver whose clock starts over, but not a single stray packet', () => {
    const remote = new RemoteCar(),
      again = travel(4, { start: 5 }),
      late = transmit(again).map(([at, data]): Arrival => [at + 6, data]),
      stray = packCar(simulate(), 100);
    watch(
      remote,
      [...transmit(trip).filter(([at]) => at < 6), [3, stray] as const].sort((a, b) => a[0] - b[0]),
      5.9,
      () => {
        expect(remote.position.distanceTo(trip.at(remote.time).position)).toBeLessThan(0.05);
      },
    );
    watch(
      remote,
      late.map(([at, data]): Arrival => [at - 5.9, data]),
      3,
    );
    const time = remote.time % 1024;
    expect(time).toBeWithin(5, 9);
    expect(remote.position.distanceTo(again.at(time).position)).toBeLessThan(0.05);
    remote.dispose();
  });

  it('soon catches up after the page was stuck', () => {
    const remote = new RemoteCar(),
      arrivals = transmit(trip, { jitter: 0.01 }),
      behind: number[] = [];
    let next = 0,
      now = 0;
    for (const dt of [...Array<number>(120).fill(1 / 60), 0.4, 1.1, ...Array<number>(120).fill(1 / 60)]) {
      // What came in the meantime is handed over before the next picture, while its clock still stands.
      for (now += dt; next < arrivals.length && arrivals[next]![0] <= now; next++) remote.receive(arrivals[next]![1]);
      remote.update(dt);
      behind.push(START + now - remote.time);
    }
    expect(most(behind.slice(180))).toBeLessThan(0.2);
    expect(remote.position.distanceTo(trip.at(remote.time).position)).toBeLessThan(0.02);
    remote.dispose();
  });

  it('keeps the delay it was given', () => {
    const remote = new RemoteCar({}, { delay: 0.3 });
    let behind = 0;
    watch(remote, transmit(trip, { jitter: 0.02 }), 10, (now) => (behind = START + now - remote.time));
    expect(behind).toBeWithin(0.33, 0.38);
    remote.dispose();
  });

  /** Drives a real car and shows it on a remote one, over a perfect line. */
  const mirror = <P extends readonly []>(car: Car<P>, remote: RemoteCar<P>, seconds: number): void => {
    let clock = mirrored.get(car) ?? 0;
    for (let i = 0; i < seconds * 60; i++) {
      car.update(1 / 60);
      clock += 1 / 60;
      if (i % 3 === 0) remote.receive(packCar(car, clock));
      remote.update(1 / 60);
    }
    mirrored.set(car, clock);
  };
  const mirrored = new WeakMap<object, number>();

  it('looks and sounds like the real one', () => {
    const car = new Car(),
      remote = new RemoteCar();
    expect(remote.view.visible).toBe(false);
    car.reset({ speed: 25 });
    Object.assign(car.input, { throttle: 0.5, steer: 0.3 });
    car.send('headlights.low');
    mirror(car, remote, 2);
    expect(remote.view.visible).toBe(true);
    expect(remote.speed).toBeWithin(car.speed - 1, car.speed + 1);
    expect(remote.gear).toBe(car.gear);
    expect(Math.abs(remote.rpm - car.rpm)).toBeLessThan(300);
    for (const w of car.simulation.wheels) {
      const shown = remote.simulation.wheels[w.index];
      expect(shown.steerAngle).toBeCloseTo(w.steerAngle, 2);
      expect(shown.camber).toBeCloseTo(w.camber, 2);
      expect(shown.compression).toBeCloseTo(w.compression, 2);
      expect(shown.deflection).toBeCloseTo(w.deflection, 2);
      expect(shown.contactPoint.y).toBeCloseTo(0, 1);
      expect(shown.rotation).toBeGreaterThan(50);
    }
    const [a, b] = [car, remote].map(({ simulation }) => describeSound(simulation, 1 / 60)) as [
      ReturnType<typeof describeSound>,
      ReturnType<typeof describeSound>,
    ];
    for (const key of ['gearMesh', 'finalMesh', 'shaftRate', 'speed', 'airSpeed'] as const)
      expect(b[key] / a[key]).toBeWithin(0.95, 1.05);
    for (const key of ['throttle', 'driveLoad', 'contact', 'looseness', 'roughness', 'rattle'] as const)
      expect(Math.abs(b[key] - a[key])).toBeLessThan(0.12);
    expect(b.ignition).toBe(true);
    Object.assign(car.input, { throttle: 0, brake: 1 });
    car.send('indicators.hazard');
    car.emit('draft', { strength: 0.5 });
    mirror(car, remote, 0.4);
    const { lamps, lights } = remote.state.getState();
    // The indicators flash a moment later here.
    const { left, right } = lamps;
    expect(left).toBe(right);
    expect(lamps).toEqual({ ...car.state.getState().lamps, left, right, brake: true, lowBeam: true });
    expect(lights).toEqual(car.state.getState().lights);
    for (const each of [car, remote]) each.dispose();
  });

  it('squeals, and its wheels lock and spin', () => {
    const car = new Car({ assists: { abs: false } }),
      remote = new RemoteCar({ assists: { abs: false } });
    car.reset({ speed: 30 });
    car.input.brake = 1;
    mirror(car, remote, 0.7);
    expect(remote.simulation.wheels[0].spin).toBe(0);
    const squeal = (each: Car): number => describeSound(each.simulation, 1 / 60).squeal[0]!;
    expect(squeal(car)).toBeGreaterThan(0.8);
    expect(squeal(remote)).toBeWithin(0.7 * squeal(car), 1.3 * squeal(car));
    for (const each of [car, remote]) each.dispose();
  });

  it('tells what breaks as it happens, and nothing about what broke before it came', () => {
    const car = new Car(),
      heard: string[] = [],
      listen = (): RemoteCar => {
        const remote = new RemoteCar();
        remote.onAny(({ name }) => heard.push(name));
        return remote;
      };
    car.reset({ speed: 20 });
    const early = listen();
    mirror(car, early, 1);
    heard.length = 0;
    car.blowTire(2);
    car.breakBodyPart('windscreen', 'crack');
    car.breakBodyPart('frontBumper');
    car.leak('coolant');
    car.damageEngine(0.5);
    mirror(car, early, 1);
    expect(heard.filter((name) => name !== 'shift').sort()).toEqual(['blowout', 'bodyPart', 'bodyPart']);
    heard.length = 0;
    const late = listen();
    mirror(car, late, 0.5);
    // The other one missed that, and would take a while to catch up.
    early.update(0.5);
    expect(heard.filter((name) => name !== 'shift')).toEqual([]);
    for (const remote of [early, late]) {
      const { body, tires, leaks, engineCondition } = remote.state.getState();
      expect({ body, tires, leaks, engineCondition }).toEqual({
        body: car.state.getState().body,
        tires: car.state.getState().tires,
        leaks: car.state.getState().leaks,
        engineCondition: 'damaged',
      });
      expect(remote.simulation.wheels[2].tire.pressure).toBeLessThan(0.05);
    }
    car.repair();
    mirror(car, early, 1);
    expect(early.state.getState().tires[2]).toBe('intact');
    expect(early.simulation.wheels[2].tire.pressure).toBeGreaterThan(0.9);
    for (const each of [car, early, late]) each.dispose();
  });

  it('moves its parts along, if it has the same ones', () => {
    const parts = [activeAero(), ...popUpLights()] as const,
      car = new Car({ visuals: { headlights: false } }, { parts }),
      remote = new RemoteCar({ visuals: { headlights: false } }, { parts }),
      plain = new RemoteCar();
    car.send('headlights.on' as never);
    car.send('headlights.low');
    car.send('popUpRight.break');
    car.reset({ speed: 40 });
    for (let i = 0; i < 90; i++) {
      car.update(1 / 60);
      for (const each of [remote, plain]) {
        if (i % 3 === 0) each.receive(packCar(car, i / 60));
        each.update(1 / 60);
      }
    }
    expect(remote.state.getState().parts).toEqual(car.state.getState().parts);
    expect(remote.state.getState().parts.wing).toBe('raised');
    expect(remote.simulation.headlamps.map(({ level }) => level)).toEqual(
      car.simulation.headlamps.map(({ level }) => level),
    );
    expect(plain.state.getState().parts).toEqual({});
    for (const each of [car, remote, plain]) each.dispose();
  });
});

describe('a remote car in a group', () => {
  const standing = (z: number, speed = 0): RemoteCar => {
    const other = simulate({}, { position: new Vector3(0, 0, z), speed }),
      remote = new RemoteCar();
    remote.receive(packCar(other, 0));
    remote.update(0);
    return remote;
  };

  it('stops a car that runs into it, and stays where its driver has it', () => {
    const car = new Car(),
      remote = standing(8),
      group = new CarGroup([car, remote]),
      hits: unknown[] = [];
    car.reset({ speed: 12 });
    car.on('collision', ({ object, first }) => first && object && hits.push(object));
    const parked = simulate({}, { position: new Vector3(0, 0, 8) });
    for (let i = 1; i < 90; i++) {
      if (i % 3 === 0) remote.receive(packCar(parked, i / 60));
      group.update(1 / 60);
    }
    expect(hits).toEqual([remote]);
    expect(car.simulation.softBody!.maxDamage).toBeGreaterThan(0.02);
    expect(car.position.z).toBeLessThan(8 - 4);
    expect(Math.abs(car.speed)).toBeLessThan(3);
    expect(remote.position.z).toBeCloseTo(8, 2);
    group.remove(remote);
    for (const each of [car, remote]) each.dispose();
  });

  it('can be followed closely at speed without touching', () => {
    const car = new Car(),
      ahead = simulate({}, { position: new Vector3(0, 0, 50), speed: 50 }),
      remote = new RemoteCar(),
      group = new CarGroup([car, remote]);
    let hits = 0;
    car.on('collision', ({ object }) => object === remote && hits++);
    // First let the remote one get going, then put the other right behind it, with 20 cm between them.
    for (let i = 0; i < 240; i++) {
      if (i % 3 === 0) remote.receive(packCar(ahead, i / 60));
      ahead.advance(1 / 60);
      if (i === 60) car.reset({ position: remote.position.clone().add(new Vector3(0, 0, -4.58)), speed: remote.speed });
      // Keeps the distance, as good as a driver can.
      const gap = (): number => remote.position.z - car.position.z;
      if (i > 60) car.simulation.body.velocity.z = remote.speed + 5 * (gap() - 4.58);
      group.update(1 / 60 + (i % 2 ? 0.002 : -0.002));
      if (i > 60) expect(gap()).toBeWithin(4.5, 4.7);
    }
    expect(hits).toBe(0);
    for (const each of [car, remote]) each.dispose();
  });
});

describe('a ghost', () => {
  const car = simulate({}, { position: new Vector3(-500, 0, 800), speed: 15 }),
    recorder = new GhostRecorder(car),
    poses: Pose[] = [];
  // Two minutes at 60 pictures per second.
  for (let i = 0; i < 7200; i++) {
    for (let k = 0; k < 4; k++) drive(car, (i * 4 + k) * STEP);
    recorder.record(1 / 60);
    poses.push({ position: car.position.clone(), quaternion: car.quaternion.clone() });
  }
  const lap = recorder.finish();

  it('drives the recorded lap to the centimetre, from little data', () => {
    expect(lap.duration).toBeCloseTo(120, 3);
    expect(lap.toBytes().length).toBeLessThan(60_000);
    expect(JSON.stringify(lap).length).toBeLessThan(80_000);
    const ghost = new GhostCar(lap);
    let off = 0,
      askew = 0;
    const path: Vector3[] = [];
    for (const { position, quaternion } of poses) {
      ghost.update(1 / 60);
      off = Math.max(off, ghost.position.distanceTo(position));
      askew = Math.max(askew, ghost.quaternion.angleTo(quaternion));
      path.push(ghost.position.clone());
    }
    expect(off).toBeLessThan(0.01);
    expect(askew).toBeLessThan(0.005);
    expect(most(jolts(path))).toBeLessThan(most(jolts(poses.map(({ position }) => position))) + 5);
    expect(ghost.time).toBeCloseTo(120, 3);
    // Past the end it comes to a stop.
    for (let i = 0; i < 90; i++) ghost.update(1 / 60);
    expect(ghost.speed).toBe(0);
    ghost.time = 30;
    expect(ghost.position.distanceTo(poses[1799]!.position)).toBeLessThan(0.01);
    ghost.time = NaN;
    expect(ghost.time).toBe(30);
    ghost.dispose();
  });

  it('survives JSON and bytes, and says so if it did not', () => {
    const text = JSON.stringify({ name: 'me', lap }),
      again = GhostLap.from((JSON.parse(text) as { lap: string }).lap);
    expect(again.frames).toEqual(lap.frames);
    expect(GhostLap.from(lap.toBytes()).duration).toBe(lap.duration);
    const bytes = lap.toBytes(),
      roll = dice(3);
    for (const bad of ['', 'not a lap', '====', new Uint8Array(0), new ArrayBuffer(40), bytes.slice(0, 2000)])
      expect(() => GhostLap.from(bad)).toThrow('ghost lap');
    for (let i = 0; i < 40; i++) {
      const damaged = bytes.slice(0, 3000);
      for (let n = 0; n < 5; n++) damaged[5 + Math.floor(roll() * 2990)] = roll() * 256;
      damaged[1] = checksum(damaged, 2);
      expect(() => GhostLap.from(damaged)).toThrow('ghost lap');
    }
  });

  it('may hold any nonsense without becoming one', () => {
    const roll = dice(4);
    for (let i = 0; i < 5; i++) {
      const bytes = Uint8Array.from({ length: 400 }, () => roll() * 256);
      bytes.set([0xd1, 0, 0, 0, 3]);
      for (let end = 400; end > 20; end--) {
        const cut = bytes.slice(0, end);
        cut[1] = checksum(cut, 2);
        let found: GhostLap;
        try {
          found = GhostLap.from(cut);
        } catch {
          continue;
        }
        const ghost = new GhostCar(found);
        for (const share of [0, 0.3, 0.7, 1, 1.1]) {
          ghost.time = found.duration * share;
          expect(numbersIn(ghost).every(Number.isFinite)).toBe(true);
        }
        ghost.dispose();
        break;
      }
    }
  });

  it('starts the next lap where the last one ended', () => {
    const next = simulate({}, { speed: 20 }),
      laps = new GhostRecorder(next);
    for (let i = 0; i < 60; i++) {
      next.advance(1 / 60);
      laps.record(1 / 60);
    }
    const first = laps.finish();
    for (let i = 0; i < 30; i++) {
      next.advance(1 / 60);
      laps.record(1 / 60);
    }
    expect(laps.time).toBeCloseTo(0.5, 5);
    const second = laps.finish();
    expect(second.duration).toBeCloseTo(0.5, 3);
    expect(second.frames[0]!.position).toEqual(first.frames.at(-1)!.position);
    laps.clear();
    expect(laps.time).toBe(0);
  });

  it('drives one clean lap after a rewind, even one that undid a reset', () => {
    const racer = simulate({}, { speed: 20 }),
      laps = new GhostRecorder(racer),
      rewind = new Rewind(racer);
    let path: Vector3[] = [];
    const go = (pictures: number): void => {
      for (let i = 0; i < pictures; i++) {
        Object.assign(racer.input, { throttle: 0.7, steer: Math.sin(path.length / 50) * 0.5 });
        racer.advance(1 / 60);
        rewind.record(1 / 60);
        laps.record(1 / 60);
        path.push(racer.position.clone());
      }
    };
    go(300);
    racer.reset({ position: new Vector3(200, 0, 200) });
    go(37);
    // One picture at a time, as a player does who holds the key: to half a second before the reset.
    for (let i = 0; i < 67; i++) {
      rewind.back(1 / 60);
      laps.back(1 / 60);
    }
    expect(laps.time).toBeCloseTo(270 / 60, 6);
    path = path.slice(0, 270);
    expect(racer.position.distanceTo(path.at(-1)!)).toBeLessThan(0.1);
    go(200);
    const ghost = new GhostCar(laps.finish()),
      shown: Vector3[] = [];
    expect(ghost.lap.duration).toBeCloseTo(470 / 60, 3);
    for (const real of path) {
      ghost.update(1 / 60);
      shown.push(ghost.position.clone());
      expect(ghost.position.distanceTo(real)).toBeLessThan(0.1);
    }
    expect(most(jolts(shown))).toBeLessThan(most(jolts(path)) + 10);
    // A new reset is still one.
    go(30);
    racer.reset({ position: racer.position.clone().add(new Vector3(0, 0, 2)) });
    go(30);
    const placed = laps.finish().frames.map((frame) => frame.placed);
    expect(new Set(placed).size).toBe(2);
    ghost.dispose();
  });

  it('starts anew after a rewind past its beginning', () => {
    const racer = simulate({}, { speed: 20 }),
      laps = new GhostRecorder(racer);
    const go = (pictures: number): void => {
      for (let i = 0; i < pictures; i++) {
        racer.advance(1 / 60);
        laps.record(1 / 60);
      }
    };
    go(60);
    laps.back(NaN);
    laps.back(-1);
    expect(laps.time).toBeCloseTo(1, 6);
    laps.back(5);
    expect(laps.time).toBe(0);
    racer.reset({ position: new Vector3(50, 0, 0), speed: 10 });
    go(30);
    const fresh = laps.finish();
    expect(fresh.duration).toBeCloseTo(0.5, 3);
    expect(fresh.frames[0]!.position.x).toBeCloseTo(50, 1);
    expect(new Set(fresh.frames.map((frame) => frame.placed)).size).toBe(1);
  });

  it('is see-through, casts no shadow, and leaves your model as it was', () => {
    const paint = new MeshStandardMaterial(),
      glass = new MeshStandardMaterial({ transparent: true, opacity: 0.5 }),
      shell = new Mesh(new BoxGeometry(1.8, 1, 4), paint),
      pane = new Mesh(new BoxGeometry(1, 0.4, 1), glass);
    shell.castShadow = true;
    const ghost = new GhostCar(lap, {}, { opacity: 0.4, model: { body: new Group().add(shell, pane) } });
    ghost.update(5);
    const materials = new Set<Material>();
    ghost.traverse((object) => {
      if (object instanceof Mesh) {
        expect(object.castShadow).toBe(false);
        if (!(object.parent instanceof Spokes)) materials.add(object.material as Material);
      }
    });
    for (const material of materials) {
      expect(material.transparent).toBe(true);
      if (material.colorWrite) expect(material.opacity).toBeLessThanOrEqual(0.4);
    }
    expect((pane.material as Material).opacity).toBeCloseTo(0.2, 9);
    expect(shell.material).not.toBe(paint);
    expect(paint.opacity).toBe(1);
    ghost.configure({ visuals: { rim: '#ff0000' } });
    expect((pane.material as Material).opacity).toBeCloseTo(0.2, 9);
    ghost.dispose();
    expect([shell.material, pane.material]).toEqual([paint, glass]);
    expect([shell.castShadow, shell.children.length, glass.opacity]).toEqual([true, 0, 0.5]);
  });
});
