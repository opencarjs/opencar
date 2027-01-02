import { describe, expect, it } from 'bun:test';

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  Vector3,
} from 'three';

import { Car } from '../src/Car.js';
import type { CarConfigInput } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { cameraViews, ChaseCamera, type ChaseCameraOptions } from '../src/extras/ChaseCamera.js';
import { Clouds } from '../src/extras/Clouds.js';
import { DriverControls } from '../src/extras/DriverControls.js';
import type { PadInput } from '../src/extras/gamepad.js';
import { padButtons } from '../src/extras/gamepad.js';
import { Pieces } from '../src/extras/Pieces.js';
import { Ring } from '../src/extras/Ring.js';
import { mixRumble, Rumble, type RumbleFeel } from '../src/extras/Rumble.js';
import { SkidMarks } from '../src/extras/SkidMarks.js';
import { SurfaceLooks } from '../src/extras/surfaceLooks.js';
import { TireEffects, type TireEffectsOptions } from '../src/extras/TireEffects.js';
import { Rewind } from '../src/Rewind.js';
import { HeightWorld } from '../src/world/HeightWorld.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { simulate } from './helpers.js';

const FRAME = 1 / 60;
/** Slides as soon as it is asked to, and is quick to simulate. */
const WILD: CarConfigInput = {
  assists: { abs: false, tractionControl: false, stabilityControl: false },
  softBody: { enabled: false },
};
const carAt = (x = 0, speed = 20, ground = 'asphalt', config: CarConfigInput = {}): Car => {
  const car = new Car([WILD, config], { world: new FlatWorld(0, ground), position: new Vector3(x, 0, 0) });
  car.reset({ position: new Vector3(x, 0, 0), speed });
  return car;
};
const turned = (angle: number): Quaternion => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);

describe('the ring buffer', () => {
  it('sends only what changed, also around its end', () => {
    const ring = new Ring(5, 4, 1),
      sent = (): number[][] => {
        ring.send();
        // What three does once it has drawn.
        return ring.buffer.updateRanges.splice(0).map(({ start, count }) => [start, count]);
      };
    for (let i = 0; i < 3; i++) ring.take();
    expect(sent()).toEqual([[0, 12]]);
    for (let i = 0; i < 4; i++) ring.take();
    expect(sent()).toEqual([
      [12, 8],
      [0, 8],
    ]);
    expect([1, 2, 6].map((record) => ring.holds(record))).toEqual([false, true, true]);
    ring.touch(6);
    expect(sent()).toEqual([[4, 4]]);
    const { version } = ring.buffer;
    ring.send();
    expect(ring.buffer.version).toBe(version);
  });

  it('piles changes up while nothing is drawn', () => {
    const ring = new Ring(5, 1, 1);
    for (let i = 0; i < 4; i++) {
      ring.take();
      ring.send();
    }
    expect(ring.buffer.updateRanges).toMatchObject([{ start: 0, count: 4 }]);
    for (let i = 0; i < 20; i++) ring.take();
    ring.send();
    expect(ring.buffer.updateRanges.reduce((sum, { count }) => sum + count, 0)).toBe(5);
  });
});

describe('TireEffects', () => {
  const of = <T extends Object3D>(effects: TireEffects, kind: abstract new (...args: never[]) => T): T => {
    let found: T | undefined;
    effects.traverse((object) => {
      if (!found && object instanceof kind) found = object;
    });
    return found!;
  };
  const marksOf = (effects: TireEffects): number => of(effects, SkidMarks).ring.count;
  /** All pieces of skid marks: where they begin and end, and how dark they are. */
  const pieces = (effects: TireEffects) => {
    const { ring } = of(effects, SkidMarks);
    return Array.from({ length: Math.min(ring.count, ring.most) }, (_, i) => {
      const corner = (k: number): Vector3 => new Vector3().fromArray(ring.data, i * ring.size + k * 8);
      return {
        from: corner(0).add(corner(1)).divideScalar(2),
        to: corner(2).add(corner(3)).divideScalar(2),
        strength: ring.data[i * ring.size + 2 * 8 + 6]!,
        width: corner(2).distanceTo(corner(3)),
      };
    });
  };
  const everyNumberIsSound = (effects: TireEffects): void => {
    const check = (numbers: ArrayLike<number>): void => {
      for (let i = 0; i < numbers.length; i++)
        if (!Number.isFinite(numbers[i]!)) throw new Error(`Found ${numbers[i]} at ${i}`);
    };
    check(of(effects, SkidMarks).ring.data);
    check(of(effects, Clouds).ring.data);
    effects.traverse((object) => {
      check(object.matrix.elements);
      check(object.position.toArray());
      if (object instanceof InstancedMesh)
        for (const a of [object.instanceMatrix, object.instanceColor!]) check(a.array);
    });
  };
  const play = (
    cars: readonly Car[],
    effects: TireEffects,
    seconds: number,
    drive: (car: Car, time: number) => void = () => {},
  ): void => {
    for (let i = 0; i < seconds * 60; i++) {
      for (const car of cars) {
        drive(car, i * FRAME);
        car.update(FRAME);
      }
      effects.update(FRAME);
    }
  };
  const slide = (car: Car): void => void (car.input.handbrake = 1);
  const watching = (cars: readonly Car[], options?: TireEffectsOptions): TireEffects => {
    const effects = new TireEffects(options);
    for (const car of cars) effects.watch(car);
    return effects;
  };

  it('leave nothing behind a car that rolls, and marks and smoke behind one that slides', () => {
    const car = carAt(),
      effects = watching([car]);
    play([car], effects, 0.5);
    expect([marksOf(effects), of(effects, Clouds).ring.count]).toEqual([0, 0]);
    const from = car.position.z;
    play([car], effects, 0.8, slide);
    const way = car.position.z - from,
      marks = pieces(effects);
    expect(of(effects, Clouds).ring.count).toBeGreaterThan(10);
    // Two rear wheels, in pieces as long as they may be.
    expect(marks.length).toBeWithin((1.2 * way) / 1.3, (2.5 * way) / 1.2 + 6);
    // They reach up to the tire.
    const wheel = car.simulation.wheels[2].contactPoint;
    expect(Math.min(...marks.map(({ to }) => to.distanceTo(wheel)))).toBeLessThan(0.3);
    everyNumberIsSound(effects);
  });

  it('make marks as wide as the footprint looks along its way', () => {
    /** Slides with locked wheels, its nose turned away from the way it goes by this many degrees. */
    const widthAt = (degrees: number): number => {
      const car = new Car(),
        effects = watching([car]);
      car.reset({ quaternion: turned((degrees * Math.PI) / 180) });
      car.simulation.body.velocity.set(0, 0, 12);
      play([car], effects, 0.25, () => Object.assign(car.input, { handbrake: 1, brake: 1 }));
      const { front, rear } = car.config.tires,
        widths = pieces(effects)
          .map(({ width }) => width / ((front.width + rear.width) / 2))
          .sort((a, b) => a - b);
      return widths[Math.floor(widths.length / 2)]!;
    };
    const [straight, askew, broadside] = [widthAt(0), widthAt(45), widthAt(90)];
    expect(straight).toBeWithin(0.85, 1.05);
    // A footprint is some 15 cm long, and these tires are wider than that.
    expect(broadside).toBeWithin(0.45, 0.8);
    expect(askew).toBeGreaterThan(straight);
  });

  it('begin a mark where the car stood when its wheels spin', () => {
    const car = new Car([presets.muscle, { assists: { tractionControl: false } }]),
      effects = watching([car]);
    play([car], effects, 0.5);
    const wheel = car.simulation.wheels[2].contactPoint.clone();
    play([car], effects, 1, () => Object.assign(car.input, { throttle: 1 }));
    const first = pieces(effects).sort((a, b) => a.from.distanceTo(wheel) - b.from.distanceTo(wheel))[0]!;
    expect(first.from.distanceTo(wheel)).toBeLessThan(0.3);
    expect(Math.max(...pieces(effects).map(({ strength }) => strength))).toBeGreaterThan(0.6);
  });

  it('draw more with the outer wheel in a bend', () => {
    const car = new Car({ tires: { front: { slidingGrip: 0.9 } } }),
      effects = watching([car]);
    car.reset({ speed: 22 });
    play([car], effects, 1.2, (_, time) => Object.assign(car.input, { steer: Math.min(1, 3 * time), throttle: 0.3 }));
    // To the right, so the left wheel carries most.
    const near = (wheel: 0 | 1): number => {
      const { contactPoint } = car.simulation.wheels[wheel];
      return pieces(effects).sort((a, b) => a.to.distanceTo(contactPoint) - b.to.distanceTo(contactPoint))[0]!.strength;
    };
    expect(near(0)).toBeGreaterThan(near(1) * 1.2);
  });

  it('show no sign of the cycles of ABS', () => {
    const car = new Car(),
      effects = watching([car]);
    car.reset({ speed: 14 });
    play([car], effects, 1, () => Object.assign(car.input, { brake: 1 }));
    const strengths = pieces(effects).map(({ strength }) => strength);
    expect(Math.max(...strengths, 0)).toBeLessThan(0.35);
  });

  it('join the pieces of a mark without gaps', () => {
    const car = carAt(0, 16),
      effects = watching([car]);
    play([car], effects, 1, (c) => {
      slide(c);
      c.input.steer = 1;
    });
    const marks = pieces(effects);
    expect(marks.length).toBeGreaterThan(10);
    const loose = marks.filter((a) => !marks.some((b) => a !== b && a.from.distanceTo(b.to) < 1e-4));
    // Only the first one of each wheel begins at nothing. A front tire may let go more than once.
    expect(loose.length).toBeLessThan(10);
  });

  /** Everything solid that lies or flies around, as how high it is above some ground. */
  const heights = (effects: TireEffects, ground: (x: number, z: number) => number) => {
    const inside = of(effects, Pieces) as unknown as Record<
        'bits' | 'torn',
        { position: Vector3; age: number; life: number }[]
      >,
      above = (list: { position: Vector3; age: number; life: number }[]): number[] =>
        list.filter(({ age, life }) => age < life).map(({ position: p }) => p.y - ground(p.x, p.z));
    return { bits: above(inside.bits), tires: above(inside.torn) };
  };

  /** Tells everybody that what is left of a burst tire has come off. */
  const comeOff = ({ simulation }: Car, wheel: 1 | 2 | 3): void => {
    const { events } = simulation as unknown as { events: { emit(name: 'tireLost', event: { wheel: number }): void } };
    events.emit('tireLost', { wheel });
  };

  it('let pieces and torn tires fall to the ground that is below them', () => {
    // A ramp with a sheer end, a slope downwards, and hills.
    const grounds: ((x: number, z: number) => number)[] = [
      (_, z) => (z < 20 ? 0 : z < 45 ? ((z - 20) / 25) ** 2 * 2.5 : 0),
      (_, z) => -0.2 * Math.max(0, z - 20),
      (x, z) => 3 * Math.sin(z / 14) + 0.5 * Math.sin(x / 9),
    ];
    for (const ground of grounds) {
      const car = new Car(presets.rally, { world: new HeightWorld(ground, { surface: 'gravel' }) }),
        effects = watching([car], { marks: 1, puffs: 1 });
      car.reset({ position: new Vector3(0, ground(0, 0) + 0.1, 0), speed: 22 });
      let lowest = 0;
      play([car], effects, 2.2, (_, time) => {
        car.input.throttle = 1;
        if (Math.abs(time - 1) < FRAME / 2) {
          car.blowTire(2);
          // As if they came off in the middle of the jump.
          for (const wheel of [2, 3] as const) comeOff(car, wheel);
        }
        lowest = Math.min(lowest, ...heights(effects, ground).bits);
      });
      expect(lowest).toBeGreaterThan(-0.1);
      expect(heights(effects, ground).tires).toHaveLength(2);
      // Everybody stops, and all of it comes to rest.
      play([car], effects, 11, () => Object.assign(car.input, { throttle: 0, handbrake: 1 }));
      const { bits, tires } = heights(effects, ground);
      for (const height of bits) expect(height).toBeWithin(-0.1, 0.1);
      for (const height of tires) expect(height).toBeWithin(0.02, 0.15);
      everyNumberIsSound(effects);
    }
  });

  it('lose tires where the wheel is, also in the air', () => {
    const car = new Car({}, { world: new FlatWorld() }),
      effects = watching([car]);
    play([car], effects, 0.2);
    car.reset({ position: new Vector3(0, 12, 0) });
    play([car], effects, 0.1);
    comeOff(car, 1);
    expect(heights(effects, () => 0).tires[0]).toBeWithin(11, 13);
  });

  it('keep to the height of the wheel in a world that does not know the ground', () => {
    const silent: VehicleWorld = { raycast: () => false },
      car = new Car({}, { world: new FlatWorld(4) }),
      effects = watching([car]);
    car.reset({ position: new Vector3(0, 4, 0), speed: 15 });
    play([car], effects, 0.5);
    car.simulation.world = silent;
    comeOff(car, 1);
    for (let i = 0; i < 600; i++) effects.update(FRAME);
    expect(heights(effects, () => 4).tires[0]).toBeWithin(0.02, 0.15);
  });

  it('share a fixed budget between many cars', () => {
    // Without their looks, which take longer to build than all of this.
    const cars = Array.from({ length: 16 }, (_, i) => {
        const simulation = simulate(WILD, { position: new Vector3(i * 5, 0, 0), speed: 20 });
        return { simulation, state: simulation.state, on: simulation.on.bind(simulation), disposed: false };
      }),
      effects = new TireEffects({ marks: 150, puffs: 50, pieces: 40 }),
      marks = of(effects, SkidMarks),
      clouds = of(effects, Clouds),
      sizes = (): number[] => [marks.ring.data.length, clouds.ring.data.length, effects.children.length];
    for (const car of cars) effects.watch(car);
    const before = sizes(),
      { data, size, most } = clouds.ring;
    for (let i = 0; i < 180; i++) {
      for (const { simulation } of cars) {
        simulation.input.handbrake = 1;
        // Goes on sliding for as long as this takes.
        simulation.body.velocity.z = 20;
        simulation.advance(FRAME);
      }
      const { count } = clouds.ring;
      // The next one to go has faded already, so that none vanishes in plain view.
      const now = clouds.material.uniforms['time']!.value as number,
        next = (count % most) * size;
      if (count >= most) expect(now - data[next + 3]!).toBeGreaterThan(0.7 * data[next + 7]!);
      effects.update(FRAME);
    }
    expect(sizes()).toEqual(before);
    expect(marks.ring.count).toBeGreaterThan(150);
    expect(marks.geometry.drawRange.count).toBe(150 * 6);
    expect(clouds.ring.count).toBeGreaterThan(50);
    expect(clouds.geometry.instanceCount).toBe(50);
    // Nobody is left out.
    const near = (x: number): boolean => pieces(effects).some(({ to }) => Math.abs(to.x - x) < 2);
    expect(cars.every((_, i) => near(i * 5))).toBe(true);
    everyNumberIsSound(effects);
  });

  it('can be told to leave things out', () => {
    const car = carAt(),
      effects = watching([car], { marks: 0, puffs: 0, pieces: 0, sparks: 0, tires: 0 });
    car.blowTire(2);
    car.simulation.wheels[2].tire.shredded = 1;
    play([car], effects, 1, slide);
    expect(of(effects, SkidMarks).visible || of(effects, Clouds).visible).toBe(false);
    everyNumberIsSound(effects);
  });

  it('do not draw a line to where a car is put', () => {
    const car = carAt(),
      effects = watching([car]);
    for (const x of [0, 2.5, 60]) {
      car.reset({ position: new Vector3(x, 0, 0), speed: 20 });
      play([car], effects, 0.5, slide);
    }
    for (const { from, to } of pieces(effects)) expect(Math.abs(from.x - to.x)).toBeLessThan(1);
  });

  it('leave no second mark while time runs backwards', () => {
    const car = carAt(),
      effects = watching([car]),
      film = new Rewind([car]);
    play([car], effects, 1, (c) => {
      slide(c);
      film.record(FRAME);
    });
    const before = [marksOf(effects), of(effects, Clouds).ring.count];
    for (let i = 0; i < 30; i++) {
      film.back(FRAME);
      effects.update(FRAME);
    }
    expect([marksOf(effects), of(effects, Clouds).ring.count]).toEqual(before);
  });

  it('hear from the car when a tire bursts and comes off', () => {
    const cars = [carAt(0), carAt(5)],
      effects = watching(cars),
      torn = (): number => {
        let count = 0;
        effects.traverse(
          (o) => void (count += +(o instanceof Mesh && !(o instanceof InstancedMesh) && o.castShadow && o.visible)),
        );
        return count;
      };
    play(cars, effects, 0.1);
    for (const car of cars) {
      car.blowTire(2);
      car.simulation.wheels[2].tire.shredded = 1;
    }
    expect(of(effects, Clouds).ring.count).toBeGreaterThan(40);
    play(cars, effects, 0.6);
    expect(cars.map((car) => car.state.getState().tires[2])).toEqual(['gone', 'gone']);
    expect(torn()).toBe(2);
    everyNumberIsSound(effects);
    // They come to rest on the ground, and are cleared away in the end.
    for (let i = 0; i < 27 * 20; i++) effects.update(1 / 20);
    expect(torn()).toBe(0);
  });

  it('scratch a line with each edge of a bare rim, and none in between', () => {
    const car = carAt(0, 15),
      effects = watching([car]),
      [, , wheel] = car.simulation.wheels,
      { width } = wheel.tireConfig;
    play([car], effects, 0.2);
    car.blowTire(2);
    wheel.tire.shredded = 1;
    play([car], effects, 1.2, () => Object.assign(car.input, { throttle: 0.3 }));
    expect(car.state.getState().tires[2]).toBe('gone');
    const { contactPoint } = wheel,
      // How far each piece of the last metres is from the middle of the wheel.
      beside = pieces(effects)
        .filter(({ to, strength }) => strength > 0.1 && contactPoint.z - to.z < 5)
        .map(({ to, width: wide }) => ({ to, wide, off: to.x - contactPoint.x }));
    for (const side of [1, -1]) {
      const line = beside.filter(({ off }) => off * side > 0);
      expect(line.length).toBeGreaterThan(3);
      for (const { off, wide, to } of line) {
        expect(off * side).toBeWithin(0.36 * width, 0.5 * width);
        expect(wide).toBeLessThan(0.15 * width);
        expect(to.y).toBeWithin(0, 0.03);
      }
    }
    // New tires take a moment to fill, and leave nothing after that.
    car.repair();
    const roll = (): void => play([car], effects, 1, () => Object.assign(car.input, { throttle: 0 }));
    roll();
    const before = marksOf(effects);
    roll();
    expect(marksOf(effects)).toBe(before);
  });

  it('turn smoke into spray on wet roads, and into a splash in puddles', () => {
    const wetly = (water: number): { tall: number; strength: number; smoke: number } => {
      const car = carAt(0, 25),
        effects = watching([car]);
      if (water > 0) car.emit('rain', { water });
      play([car], effects, 0.7, slide);
      const { data, size, count } = of(effects, Clouds).ring,
        puffs = Array.from({ length: count }, (_, i) => data.subarray(i * size, (i + 1) * size));
      return {
        // Smoke is what rises. Water falls.
        smoke: puffs.filter((p) => p[19]! < -0.2).length,
        tall: puffs.filter((p) => p[19]! > 5).length,
        strength: Math.max(...pieces(effects).map((p) => p.strength)),
      };
    };
    const dry = wetly(0),
      wet = wetly(0.5),
      deep = wetly(7);
    expect(dry.smoke).toBeGreaterThan(20);
    expect(wet.smoke).toBeLessThan(dry.smoke / 5);
    expect(wet.strength).toBeLessThan(dry.strength / 2);
    expect([dry.tall, wet.tall]).toEqual([0, 0]);
    expect(deep.tall).toBeGreaterThan(40);
  });

  it('know surfaces by name, and guess the rest from how they drive', () => {
    const looks = new SurfaceLooks({ mud: { cloud: '#ff0000' }, gravel: { clouds: 0.5 } }),
      { surfaces } = carAt().config,
      hex = (name: string, like: string): string => looks.of(name, surfaces[like]!).mark.getHexString();
    expect(hex('track', 'concrete')).toBe(hex('asphalt', 'asphalt'));
    expect(hex('mud', 'gravel')).toBe(hex('dirt', 'dirt'));
    expect(hex('pond', 'ice')).toBe(hex('ice', 'ice'));
    expect(looks.of('mud', surfaces['dirt']!).cloud.getHexString()).toBe('ff0000');
    expect(looks.of('gravel', surfaces['gravel']!)).toMatchObject({ clouds: 0.5, pieces: { length: 3 } });
    // Made softer while driving.
    expect(hex('track', 'dirt')).toBe(hex('dirt', 'dirt'));
  });

  it('follow cars of their own and of a parent that moved', () => {
    const level = new Group(),
      car = carAt(),
      effects = watching([car]);
    level.position.set(5, 1, 0);
    level.add(effects);
    play([car], effects, 0.1);
    effects.updateWorldMatrix(true, true);
    expect(new Vector3(1, 2, 3).applyMatrix4(effects.matrixWorld).distanceTo(new Vector3(1, 2, 3))).toBeCloseTo(0, 5);
  });

  it('let go of cars that are disposed or no longer watched', () => {
    const cars = [carAt(0), carAt(5), carAt(10)] as const,
      effects = watching(cars),
      stop = effects.watch(cars[0]);
    expect(effects.watch(cars[0])).toBe(stop);
    play(cars, effects, 0.3, slide);
    cars[1].dispose();
    stop();
    stop();
    const drawn = (x: number): number => pieces(effects).filter(({ to }) => Math.abs(to.x - x) < 2).length,
      before = [drawn(0), drawn(5), drawn(10)];
    play([cars[0], cars[2]], effects, 0.4, slide);
    expect([drawn(0), drawn(5)]).toEqual(before.slice(0, 2));
    expect(drawn(10)).toBeGreaterThan(before[2]!);
  });

  it('can be disposed at any time, even by a listener in the middle of a step', () => {
    const scene = new Scene(),
      car = carAt(),
      effects = watching([car]);
    scene.add(car, effects);
    play([car], effects, 0.3, slide);
    car.on('blowout', () => effects.dispose());
    car.blowTire(3);
    car.simulation.wheels[3].tire.shredded = 1;
    play([car], effects, 0.5, slide);
    effects.dispose();
    effects.watch(car)();
    expect(scene.children).toEqual([car]);
  });

  it('stand still while no time passes', () => {
    const car = carAt(),
      effects = watching([car]);
    play([car], effects, 0.4, slide);
    const before = Float32Array.from(of(effects, Clouds).ring.data);
    for (const dt of [0, NaN, -1]) effects.update(dt);
    expect(of(effects, Clouds).ring.data).toEqual(before);
    // And a long pause does not flood the scene.
    effects.update(30);
    everyNumberIsSound(effects);
  });

  it('keep puffs alive when their clock starts over', () => {
    const car = carAt(),
      effects = watching([car]),
      clouds = of(effects, Clouds);
    for (let i = 0; i < 20_001; i++) clouds.update(0.1);
    play([car], effects, 0.5, slide);
    expect(clouds.material.uniforms['time']!.value).toBeLessThan(10);
    expect(clouds.geometry.instanceCount).toBeGreaterThan(10);
    for (let i = 0; i < 40; i++) clouds.update(0.1);
    expect(clouds.geometry.instanceCount).toBe(0);
  });
});

describe('ChaseCamera', () => {
  const setup = (car: Car, options?: ChaseCameraOptions) => {
    const camera = new PerspectiveCamera(50),
      chase = new ChaseCamera(camera, options);
    return {
      camera,
      chase,
      settle: (seconds = 2) => {
        for (let t = 0; t < seconds; t += FRAME) chase.update(car, FRAME);
      },
    };
  };
  const levelOf = (...meshes: readonly Mesh[]): VehicleWorld =>
    new MeshWorld(new Group().add(new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)), ...meshes));
  const box = (w: number, h: number, d: number, x: number, y: number, z: number): Mesh => {
    const mesh = new Mesh(new BoxGeometry(w, h, d));
    mesh.position.set(x, y, z);
    return mesh;
  };
  const parked = (world: VehicleWorld = new FlatWorld()): Car => new Car(WILD, { world });

  it('follows a turn within 50 milliseconds', () => {
    const car = parked(),
      { camera, chase, settle } = setup(car);
    settle();
    car.reset({ quaternion: turned(0.5) });
    for (let t = 0; t < 0.049; t += FRAME) chase.update(car, FRAME);
    const angle = Math.atan2(car.position.x - camera.position.x, car.position.z - camera.position.z);
    expect(angle / 0.5).toBeGreaterThan(0.6);
    // And moves along without any delay.
    const away = camera.position.distanceTo(car.position);
    car.reset({ position: new Vector3(0, 0, 1) });
    chase.update(car, FRAME);
    expect(camera.position.distanceTo(car.position)).toBeCloseTo(away, 1);
  });

  it('stays on this side of a wall, and goes back out behind it', () => {
    const world = levelOf(box(12, 6, 1, 0, 3, -4)),
      car = parked(world),
      { camera, chase, settle } = setup(car);
    chase.update(car, FRAME);
    // From the first frame on, and with some room.
    expect(camera.position.z).toBeWithin(-3.3, -2);
    settle();
    expect(camera.position.z).toBeWithin(-3.3, -2);
    expect(camera.position.y).toBeGreaterThan(car.config.chassis.height);
    chase.world = new FlatWorld();
    chase.update(car, FRAME);
    expect(camera.position.z).toBeGreaterThan(-4);
    settle();
    expect(camera.position.z).toBeCloseTo(-cameraViews.near.distance, 3);
  });

  it('keeps off a wall beside the car while the player looks around', () => {
    const world = levelOf(box(1, 6, 60, 2.5, 3, 0)),
      car = parked(world),
      { camera, chase } = setup(car);
    for (let i = 0; i < 300; i++) {
      chase.update(car, FRAME, { x: Math.sin(i / 20), y: Math.cos(i / 20) });
      expect(camera.position.x).toBeLessThan(1.9);
    }
  });

  it('looks past posts', () => {
    const post = new Mesh(new CylinderGeometry(0.1, 0.1, 5));
    post.position.set(0, 2.5, -4);
    const { camera, settle } = setup(parked(levelOf(post)));
    settle();
    expect(camera.position.z).toBeCloseTo(-cameraViews.near.distance, 3);
  });

  it('stays above hills, and below bridges', () => {
    const hill = setup(parked(levelOf(box(20, 3, 6, 0, 0.5, -6)))),
      bridge = setup(parked(levelOf(box(20, 0.5, 20, 0, 4, -6))));
    hill.settle();
    bridge.settle();
    expect(hill.camera.position.y).toBeGreaterThan(2.5);
    expect(hill.camera.position.z).toBeCloseTo(-cameraViews.near.distance, 3);
    expect(bridge.camera.position.y).toBeCloseTo(cameraViews.near.height, 3);
  });

  it('takes views of your own', () => {
    const car = parked(),
      views = [
        cameraViews.bumper,
        { name: 'Left mirror', forward: 0.1, up: 0.7, left: 0.5 },
        { name: 'Sky', distance: 1, height: 30 },
      ],
      { camera, chase, settle } = setup(car, { views }),
      { length, width, height } = car.config.chassis;
    settle();
    expect(camera.position.y).toBeCloseTo(0.45 * height, 1);
    expect(camera.position.z).toBeCloseTo(0.505 * length, 1);
    chase.view++;
    settle();
    expect(camera.position.x).toBeCloseTo(width / 2, 2);
    chase.view++;
    settle();
    expect(camera.position.y).toBeCloseTo(30, 1);
    chase.view++;
    expect(chase.view).toBe(0);
    chase.view--;
    expect(chase.views[chase.view]!.name).toBe('Sky');
    expect(() => new ChaseCamera(camera, { views: [] })).toThrow('at least one view');
  });

  it('opens up at speed, unless told not to, and respects the field of view of the app', () => {
    const fast = carAt(0, 60),
      { camera, chase, settle } = setup(fast);
    settle();
    expect(camera.fov).toBeWithin(53, 57);
    const more = camera.fov - 50;
    // A narrow window.
    camera.fov = 70;
    settle(0.5);
    expect(camera.fov).toBeCloseTo(70 + more, 1);
    chase.widen = 0;
    settle(3);
    expect(camera.fov).toBe(70);
    const calm = setup(fast, { widen: 0 });
    calm.settle();
    expect(calm.camera.fov).toBe(50);
  });

  it('shakes in a crash, unless told not to', () => {
    const shaken = (shake: boolean): number => {
      const car = new Car({}, { world: levelOf(box(20, 4, 2, 0, 2, 9)) }),
        { camera, chase } = setup(car, { shake });
      car.reset({ speed: 16 });
      let most = 0;
      for (let i = 0; i < 60; i++) {
        car.update(FRAME);
        chase.update(car, FRAME);
        most = Math.max(most, Math.abs(new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y));
      }
      return most;
    };
    expect(shaken(true)).toBeWithin(0.0005, 0.02);
    expect(shaken(false)).toBeLessThan(1e-6);
  });

  it('cuts to a car that was put somewhere else', () => {
    const car = parked(),
      { camera, chase, settle } = setup(car);
    settle();
    car.reset({ position: new Vector3(50, 0, 0), quaternion: turned(Math.PI) });
    chase.update(car, FRAME);
    expect(camera.position.z).toBeCloseTo(cameraViews.near.distance, 3);
    expect(camera.position.x).toBeCloseTo(50, 3);
  });
});

/** A standard controller. `held` lists parts by name, as pressed or as 0..1. */
function pad(
  held: Partial<Record<PadInput, number>> = {},
  more: {
    readonly axes?: readonly number[];
    readonly index?: number;
    readonly timestamp?: number;
    readonly mapping?: string;
    readonly vibrationActuator?: unknown;
  } = {},
): Gamepad {
  const buttons = Object.keys(padButtons).map((name) => {
    const value = held[name as PadInput] ?? 0;
    return { value, pressed: value > 0.1, touched: false };
  });
  return {
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 1,
    axes: [0, 0, 0, 0],
    buttons,
    ...more,
  } as unknown as Gamepad;
}

describe('DriverControls', () => {
  const setup = <const B extends ConstructorParameters<typeof DriverControls>[0]>(options: B = {} as B) => {
    const target = new EventTarget(),
      car = new Car(WILD);
    let pads: readonly (Gamepad | null)[] = [];
    const actions: string[] = [],
      controls = new DriverControls({
        target,
        gamepads: () => pads,
        onAction: (action) => void actions.push(action),
        ...options,
      });
    const key = (type: 'keydown' | 'keyup', code: string, more: object = {}): boolean => {
      const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more });
      if ('on' in more) Object.defineProperty(event, 'target', { value: more.on });
      return !target.dispatchEvent(event);
    };
    return {
      car,
      controls,
      actions,
      press: (code: string, more?: object) => key('keydown', code, more),
      release: (code: string) => key('keyup', code),
      blur: () => target.dispatchEvent(new Event('blur')),
      plug: (...next: (Gamepad | null)[]) => void (pads = next),
      run: (frames = 40) => {
        for (let i = 0; i < frames; i++) controls.update(car, FRAME);
        return { ...car.input };
      },
    };
  };
  const NOTHING = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 };

  it('drives with the keys of the demo, and lets go again', () => {
    for (const [code, control, value] of [
      ['KeyW', 'throttle', 1],
      ['ArrowDown', 'brake', 1],
      ['KeyA', 'steer', -1],
      ['ArrowRight', 'steer', 1],
      ['Space', 'handbrake', 1],
      ['ShiftLeft', 'clutch', 1],
    ] as const) {
      const t = setup();
      expect(t.press(code)).toBe(true);
      // Eased like a foot, not switched.
      if (control !== 'handbrake' && control !== 'clutch') expect(Math.abs(t.run(2)[control])).toBeWithin(0.1, 0.5);
      expect(t.run()).toEqual({ ...NOTHING, [control]: value });
      t.release(code);
      expect(t.run()).toEqual(NOTHING);
    }
  });

  it('works lights and gears once per press', () => {
    const t = setup(),
      { car } = t;
    car.configure({ transmission: { mode: 'manual' } });
    t.run(1);
    for (const code of ['KeyE', 'KeyE', 'KeyE', 'KeyQ', 'KeyL', 'KeyZ']) {
      t.press(code);
      t.press(code, { repeat: true });
      t.release(code);
    }
    expect(car.gear).toBe(3);
    expect(car.state.getState().lights).toMatchObject({ headlights: 'high', indicators: 'left' });
    expect(t.actions).toEqual([]);
  });

  it('takes changes to the keys, and passes on what only the game knows', () => {
    const t = setup({
      bindings: {
        handbrake: { keys: ['KeyP'] },
        clutch: null,
        'frontFog.toggle': { keys: ['KeyG'] },
        reset: { keys: ['KeyR'], pad: ['view'] },
      },
    });
    t.run(1);
    for (const code of ['KeyP', 'ShiftLeft', 'KeyG', 'KeyR', 'KeyY']) t.press(code);
    expect(t.run()).toEqual({ ...NOTHING, handbrake: 1 });
    expect(t.car.state.getState().lights.frontFog).toBe('on');
    expect(t.actions.splice(0)).toEqual(['reset']);
    // What was not named stays.
    t.plug(pad({ a: 1 }));
    t.release('KeyP');
    expect(t.run().handbrake).toBe(1);
    t.controls.bind({ reset: { keys: ['KeyT'] } });
    t.press('KeyR');
    t.press('KeyT');
    t.plug(pad({ view: 1 }));
    t.run(3);
    expect(t.actions).toEqual(['reset', 'reset']);
    expect(t.controls.bindingOf('reset')).toEqual({ keys: ['KeyT'], pad: ['view'] });
  });

  it('leaves shortcuts, unknown keys and text fields to the page', () => {
    const t = setup();
    t.run(1);
    expect(t.press('KeyW', { ctrlKey: true })).toBe(false);
    expect(t.press('KeyJ')).toBe(false);
    for (const on of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'TEXTAREA' }, { isContentEditable: true }])
      expect(t.press('KeyW', { on })).toBe(false);
    expect(t.press('Space', { on: { tagName: 'BUTTON' } })).toBe(false);
    expect(t.run()).toEqual(NOTHING);
  });

  it('lets go when the window loses focus', () => {
    const t = setup();
    t.press('KeyW');
    t.run();
    t.blur();
    expect(t.run()).toEqual(NOTHING);
  });

  it('reads sticks and triggers, without what lies in their dead zones', () => {
    const t = setup();
    t.plug(pad({ rightTrigger: 0.5, leftTrigger: 0.03 }, { axes: [-0.6, 0, 1, 0] }));
    const { throttle, brake, steer } = t.run(1);
    expect(throttle).toBeCloseTo(0.5, 1);
    expect(brake).toBe(0);
    expect(steer).toBeCloseTo(-0.56, 1);
    expect({ ...t.controls.look }).toEqual({ x: 1, y: 0 });
    expect(t.controls.device).toBe('gamepad');
    t.plug(pad({}, { axes: [0.1, 0, 0.15, -0.15] }));
    expect(t.run()).toEqual(NOTHING);
    expect({ ...t.controls.look }).toEqual({ x: 0, y: 0 });
  });

  it('copes with controllers that come, go and take turns', () => {
    const t = setup();
    t.car.configure({ transmission: { mode: 'manual' } });
    t.plug(pad({ b: 1, rightTrigger: 1 }));
    // Held while it was plugged in, so not a press.
    expect(t.run(3).throttle).toBe(1);
    expect(t.car.gear).toBe(1);
    t.plug(pad({ rightTrigger: 1 }), pad({ leftTrigger: 1, b: 1 }, { index: 1, timestamp: 5 }));
    expect(t.run(3)).toMatchObject({ throttle: 0, brake: 1 });
    expect(t.car.gear).toBe(1);
    t.plug(null, null);
    expect(t.run(1)).toEqual(NOTHING);
    t.plug(pad({ rightTrigger: 1 }, { mapping: '' }));
    expect(t.run(1)).toEqual(NOTHING);
  });

  it('keeps its hands off while paused, but still hears the game', () => {
    const t = setup({ bindings: { menu: { keys: ['Escape'], pad: ['menu'] } } });
    t.press('KeyW');
    t.run();
    const { headlights } = t.car.state.getState().lights;
    t.controls.paused = true;
    expect(t.car.input).toEqual(NOTHING);
    expect(t.press('KeyW')).toBe(false);
    t.press('KeyL');
    t.press('Escape');
    t.plug(pad());
    t.run(1);
    t.plug(pad({ menu: 1, rightTrigger: 1 }));
    expect(t.run()).toEqual(NOTHING);
    expect(t.actions).toEqual(['menu', 'menu']);
    expect(t.car.state.getState().lights.headlights).toBe(headlights);
    t.controls.paused = false;
    expect(t.run().throttle).toBe(1);
  });

  it('starts a stalled engine with the clutch', () => {
    const t = setup(),
      { drivetrain } = t.car.simulation;
    drivetrain.ignition = false;
    t.run(1);
    expect(drivetrain.ignition).toBe(false);
    t.press('ShiftLeft');
    t.run(1);
    expect(drivetrain.ignition).toBe(true);
  });

  it('lets go of the car when it is disposed or given another one', () => {
    const t = setup(),
      other = new Car(WILD);
    t.press('KeyW');
    t.run();
    t.controls.update(other, FRAME);
    expect(t.car.input).toEqual(NOTHING);
    // The foot is still on the pedal.
    expect(other.input.throttle).toBe(1);
    t.run();
    t.controls.dispose();
    t.controls.dispose();
    expect(t.car.input).toEqual(NOTHING);
    expect(t.press('KeyW')).toBe(false);
    expect(t.run()).toEqual(NOTHING);
  });

  it('works where there is no window and no controller', () => {
    const controls = new DriverControls(),
      car = new Car(WILD);
    controls.update(car, FRAME);
    expect(car.input).toEqual(NOTHING);
    controls.dispose();
  });
});

describe('mixRumble', () => {
  const ALL: RumbleFeel = {
    hit: 1,
    bump: 1,
    shift: 1,
    rough: 1,
    flat: 1,
    slide: 1,
    spin: 1,
    lock: 1,
    abs: 1,
    floating: 0,
  };
  const motors = (feel: Partial<RumbleFeel>, strength?: number): number[] => {
    const { strongMagnitude, weakMagnitude, leftTrigger, rightTrigger } = mixRumble(feel, strength);
    return [strongMagnitude, weakMagnitude, leftTrigger, rightTrigger];
  };

  it('is silent when there is nothing to feel, and never too strong', () => {
    expect(motors({})).toEqual([0, 0, 0, 0]);
    expect(motors({ floating: 1 })).toEqual([0, 0, 0, 0]);
    for (const strength of [1, 5]) for (const value of motors(ALL, strength)) expect(value).toBeWithin(0, 1.000001);
    expect(motors(ALL, 0)).toEqual([0, 0, 0, 0]);
    expect(motors(ALL, -1)).toEqual([0, 0, 0, 0]);
  });

  it('adds up, and crashes cover everything else', () => {
    const rough = mixRumble({ rough: 0.8 }),
      both = mixRumble({ rough: 0.8, lock: 1 });
    expect(both.strongMagnitude).toBeGreaterThan(rough.strongMagnitude);
    expect(mixRumble({ hit: 1 }).strongMagnitude).toBe(1);
    expect(mixRumble({ slide: 1, rough: 1 }).strongMagnitude).toBeLessThan(0.5);
  });

  it('puts each thing where it belongs', () => {
    const abs = mixRumble({ abs: 1 }),
      spin = mixRumble({ spin: 1 });
    expect(abs.leftTrigger).toBeGreaterThan(0.3);
    expect(abs.rightTrigger).toBe(0);
    expect(spin.rightTrigger).toBeGreaterThan(0.2);
    expect(spin.leftTrigger).toBe(0);
  });

  it('goes light while the front floats on water', () => {
    const dry = mixRumble({ lock: 1, slide: 1, abs: 1 }),
      floating = mixRumble({ lock: 1, slide: 1, abs: 1, floating: 1 });
    expect(floating.strongMagnitude).toBeLessThan(dry.strongMagnitude / 3);
    expect(floating.weakMagnitude).toBeLessThan(dry.weakMagnitude / 3);
    // But not in a crash.
    expect(mixRumble({ hit: 1, floating: 1 }).strongMagnitude).toBe(1);
  });
});

describe('Rumble', () => {
  const shaker = (effects?: readonly string[], play: () => unknown = () => Promise.resolve('complete')) => {
    const played: { type: string; strongMagnitude: number; weakMagnitude: number; duration: number }[] = [],
      count = { reset: 0 };
    const vibrationActuator = {
      ...(effects && { effects }),
      playEffect: (type: string, mix: object) => {
        played.push({ type, ...mix } as (typeof played)[number]);
        return play();
      },
      reset: () => {
        count.reset++;
        return Promise.resolve('complete');
      },
    };
    return { pad: pad({}, { vibrationActuator }), played, count };
  };
  const drive = (rumble: Rumble, car: Car, controller: Gamepad | null, seconds: number, rate = 60): void => {
    for (let i = 0; i < seconds * rate; i++) {
      car.update(1 / rate);
      rumble.update(car, 1 / rate, controller);
    }
  };
  const sliding = (): Car => {
    const car = carAt(0, 30);
    car.input.brake = 1;
    return car;
  };

  it('sends one effect at a time, at a limited rate, and each bridges the gap to the next', () => {
    const { pad: controller, played } = shaker(['dual-rumble']);
    drive(new Rumble(), sliding(), controller, 1, 240);
    expect(played.length).toBeWithin(15, 26);
    for (const { duration } of played) expect(duration).toBeWithin(60, 250);
  });

  it('uses the triggers only where there are any', () => {
    for (const [effects, type] of [
      [['dual-rumble', 'trigger-rumble'], 'trigger-rumble'],
      [['dual-rumble'], 'dual-rumble'],
      [undefined, 'dual-rumble'],
    ] as const) {
      const { pad: controller, played } = shaker(effects);
      drive(new Rumble(), sliding(), controller, 0.3);
      expect(new Set(played.map((p) => p.type))).toEqual(new Set([type]));
    }
    const none = shaker([]);
    drive(new Rumble(), sliding(), none.pad, 0.3);
    expect(none.played).toEqual([]);
  });

  it('feels crashes', () => {
    const world = new MeshWorld(
        new Group().add(
          new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)),
          new Mesh(new BoxGeometry(20, 8, 2).translate(0, 0, 9)),
        ),
      ),
      car = new Car({}, { world }),
      { pad: controller, played } = shaker();
    car.reset({ speed: 14 });
    drive(new Rumble({ strength: 1 }), car, controller, 1);
    expect(Math.max(...played.map((p) => p.strongMagnitude))).toBeGreaterThan(0.7);
    // And forgets them.
    expect(played.at(-1)!.strongMagnitude).toBeLessThan(0.3);
  });

  it('kicks for a tenth of a second when a gear engages', () => {
    const car = new Car({ transmission: { mode: 'manual', shiftTime: 0 }, surfaces: { asphalt: { roughness: 0 } } }),
      { pad: controller, played, count } = shaker(),
      rumble = new Rumble();
    drive(rumble, car, controller, 0.5);
    expect(played).toEqual([]);
    car.shiftUp();
    let shaking = 0;
    for (let i = 0; i < 60; i++) {
      const { reset } = count;
      drive(rumble, car, controller, 1 / 60);
      // From the first effect until the motors are told to stop.
      if (played.length > 0 && count.reset === reset && (shaking === 0 || count.reset === 0)) shaking += 1 / 60;
    }
    expect(played.length).toBeWithin(1, 4);
    expect(shaking).toBeWithin(0.04, 0.13);
    // Gentle by default.
    expect(Math.max(...played.map((p) => p.weakMagnitude))).toBeCloseTo(0.3 * 0.42, 5);
  });

  it('is quiet on a smooth road', () => {
    const car = carAt(0, 40),
      { pad: controller, played } = shaker();
    car.input.throttle = 0.3;
    drive(new Rumble(), car, controller, 1);
    expect(played.filter((p) => p.strongMagnitude > 0.05)).toEqual([]);
  });

  it('stops when paused, told to, turned down, disposed or handed another controller', () => {
    const stops: ((rumble: Rumble, car: Car) => void)[] = [
      (rumble, car) => rumble.update(car, 0, first.pad),
      (rumble) => rumble.stop(),
      (rumble) => rumble.dispose(),
      (rumble, car) => rumble.update(car, FRAME, null),
      (rumble, car) => rumble.update(car, FRAME, shaker().pad),
      (rumble, car) => {
        rumble.strength = 0;
        rumble.update(car, FRAME, first.pad);
      },
    ];
    let first = shaker();
    for (const stop of stops) {
      first = shaker();
      const rumble = new Rumble(),
        car = sliding();
      drive(rumble, car, first.pad, 0.2);
      expect(first.played.length).toBeGreaterThan(2);
      expect(first.count.reset).toBe(0);
      stop(rumble, car);
      expect(first.count.reset).toBe(1);
    }
  });

  it('never throws, and gives up on controllers that cannot do it', async () => {
    const error = (name: string): Error => Object.assign(new Error('no'), { name });
    for (const [play, tries] of [
      [
        () => {
          throw error('TypeError');
        },
        1,
      ],
      [() => Promise.reject(error('NotSupportedError')), 1],
      // Only for a moment, such as a page in the background.
      [() => Promise.reject(error('InvalidStateError')), 6],
      [() => undefined, 6],
    ] as const) {
      const { pad: controller, played } = shaker(undefined, play),
        rumble = new Rumble(),
        car = sliding();
      for (let i = 0; i < 20; i++) {
        drive(rumble, car, controller, FRAME);
        // oxlint-disable-next-line no-await-in-loop -- lets the promise fail before the next frame
        await Promise.resolve();
      }
      if (tries === 1) expect(played.length).toBeLessThan(3);
      else expect(played.length).toBeGreaterThanOrEqual(tries);
      rumble.dispose();
    }
    for (const vibrationActuator of [null, undefined, {}]) {
      const rumble = new Rumble();
      drive(rumble, sliding(), pad({}, { vibrationActuator }), 0.2);
      rumble.dispose();
      rumble.update(carAt(), FRAME, null);
    }
  });

  it('shakes only the controller that is in use', () => {
    const { pad: controller, played } = shaker(),
      target = new EventTarget(),
      controls = new DriverControls({ target, gamepads: () => [controller] }),
      car = sliding();
    const run = (): void => {
      for (let i = 0; i < 20; i++) {
        controls.update(car, FRAME);
        car.input.brake = 1;
        car.update(FRAME);
      }
    };
    run();
    expect(played).toEqual([]);
    Object.assign(controller, { buttons: pad({ leftTrigger: 1 }).buttons });
    run();
    expect(played.length).toBeGreaterThan(3);
  });
});
