import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, Quaternion, Vector3 } from 'three';

import { Circuit, ROAD } from '../examples/playground/circuit.js';
import { Car } from '../src/Car.js';
import { SimulationGroup } from '../src/CarGroup.js';
import { type CarConfigInput, extendCarConfig } from '../src/config/index.js';
import { type PresetName, presets } from '../src/config/presets.js';
import { AutoDriver, type AutoDriverOptions } from '../src/drive/AutoDriver.js';
import { CarLimits } from '../src/drive/limits.js';
import { Route, type RoutePoint } from '../src/drive/Route.js';
import { speedProfile } from '../src/drive/speedProfile.js';
import type { CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import type { VehicleWorld } from '../src/world/VehicleWorld.js';
import { kmh, simulate, STEP } from './helpers.js';

const circuit = new Circuit(),
  route = new Route(
    circuit.points.map((p) => p.position),
    { closed: true, width: 2 * ROAD, bank: circuit.leans },
  );

/** The road as the formula has it. Looks where its car was last, which is much faster than searching the circuit. */
function road(): VehicleWorld {
  let at = 0;
  return {
    raycast(origin, direction, max, hit) {
      if (direction.y > -0.5) return false;
      const away = (i: number): number => {
        const { position: p } = circuit.point(i);
        return (p.x - origin.x) ** 2 + (p.z - origin.z) ** 2;
      };
      if (away(at) > 900) at = circuit.nearest(origin.x, origin.z)?.index ?? at;
      while (away(at + 1) < away(at)) at++;
      while (away(at - 1) < away(at)) at--;
      const { position, forward, left, bank } = circuit.point(at),
        x = origin.x - position.x,
        z = origin.z - position.z,
        slope = (circuit.point(at + 1).position.y - circuit.point(at - 1).position.y) / (2 * circuit.spacing);
      const across = x * left.x + z * left.z,
        // A slanted ray meets ground that rises towards it sooner.
        towards = slope * direction.dot(forward) + bank * direction.dot(left) - direction.y,
        distance = (origin.y - position.y - slope * (x * forward.x + z * forward.z) - bank * across) / towards;
      if (distance < 0 || distance > max) return false;
      hit.distance = distance;
      hit.normal.set(0, 1, 0).addScaledVector(forward, -slope).addScaledVector(left, -bank).normalize();
      hit.surface = Math.abs(across) < ROAD + 1.5 ? 'asphalt' : 'grass';
      return true;
    },
  };
}

/** Puts a car on a route. */
const on = (way: Route, at: number, left: number, config: CarConfigInput, speed = 0, world?: VehicleWorld) =>
  simulate(config, { position: way.place(at, left), quaternion: way.facing(at), speed }, world);

/** Drives for some seconds, or until `each` returns true. Returns how long that took and who touched what. */
function drive(
  cars: readonly CarSimulation[],
  drivers: readonly AutoDriver[],
  seconds: number,
  each?: (time: number) => boolean | void,
  frame = 1 / 60,
): { readonly time: number; readonly hits: number } {
  const group = new SimulationGroup(cars),
    steps = Math.round(frame / STEP);
  let time = 0,
    hits = 0;
  const stop = cars.map((car) => car.on('collision', () => hits++));
  while (time < seconds) {
    for (const driver of drivers) driver.update(frame, cars);
    for (let i = 0; i < steps; i++) group.step(STEP);
    time += frame;
    if (each?.(time)) break;
  }
  for (const off of stop) off();
  return { time, hits };
}

interface Lap {
  readonly time: number;
  /** Share of the time with a wheel beside the road, and how far out it got. */
  readonly out: number;
  readonly furthest: number;
  /** Largest angle between where the car pointed and where it went, in degrees. */
  readonly slide: number;
}
const laps = new Map<string, Lap>();
/** One lap from a standing start. Each is only driven once. */
function lap(preset: PresetName, skill: number, water = 0): Lap {
  const key = `${preset} ${skill} ${water}`,
    known = laps.get(key);
  if (known) return known;
  const car = on(route, 130, 0, presets[preset], 0, road()),
    driver = new AutoDriver(car, route, { skill });
  if (water > 0) car.emit('rain', { water });
  let frames = 0,
    out = 0,
    furthest = -ROAD,
    slide = 0;
  const side = new Vector3();
  const { time } = drive([car], [driver], 200, () => {
    frames++;
    let most = -ROAD;
    for (const w of car.wheels)
      most = Math.max(most, Math.abs(route.nearest(w.contactPoint, driver.distance).offset) - ROAD);
    if (most > 0) out++;
    furthest = Math.max(furthest, most);
    side.set(1, 0, 0).applyQuaternion(car.body.quaternion);
    if (car.forwardSpeed > 5)
      slide = Math.max(slide, Math.abs(Math.atan2(car.body.velocity.dot(side), car.forwardSpeed)) * (180 / Math.PI));
    return driver.travelled >= route.length;
  });
  const result = { time, out: out / frames, furthest, slide };
  laps.set(key, result);
  return result;
}

describe('a route', () => {
  const ring = new Route(
    Array.from({ length: 40 }, (_, i): RoutePoint => {
      // Counterclockwise as seen from above, so all of it turns left.
      const a = (i / 40) * 2 * Math.PI;
      return [50 * Math.cos(a), 0, -50 * Math.sin(a)];
    }),
    { closed: true, width: 10 },
  );

  it('is evenly spaced, and knows how much it bends and where it leads', () => {
    expect(ring.length).toBeCloseTo(100 * Math.PI, 0);
    ring.points.forEach((p, i) => {
      expect(p.distanceTo(ring.points[ring.index(i + 1)]!)).toBeCloseTo(ring.spacing, 1);
      expect(ring.curvature[i]).toBeWithin(0.0195, 0.0205);
      // To the left is the middle of the ring.
      expect(p.clone().addScaledVector(ring.lefts[i]!, 50).length()).toBeLessThan(0.3);
    });
    const nose = new Vector3(0, 0, 1).applyQuaternion(ring.facing(0));
    expect(nose.distanceTo(new Vector3(0, 0, -1))).toBeLessThan(0.01);
  });

  it('goes round and round if it is closed, and ends if it is open', () => {
    expect(ring.wrap(-10)).toBeCloseTo(ring.length - 10, 6);
    expect(ring.between(ring.length - 5, 5)).toBeCloseTo(10, 6);
    expect(ring.between(5, ring.length - 5)).toBeCloseTo(-10, 6);
    expect(ring.progress(ring.length * 1.25)).toBeCloseTo(0.25, 6);
    expect(ring.place(ring.length + 3).distanceTo(ring.place(3))).toBeLessThan(1e-9);
    const open = new Route([
      [0, 0, 0],
      [0, 0, 100],
    ]);
    expect(open.wrap(130)).toBe(open.length);
    expect(open.place(-5).z).toBe(0);
    expect(open.between(90, 10)).toBe(-80);
  });

  it('finds where something is', () => {
    for (let at = 1; at < route.length; at += 61.7)
      for (const left of [-4, 0, 3]) {
        const spot = route.nearest(route.place(at, left));
        expect(Math.abs(route.between(at, spot.distance))).toBeLessThan(0.3);
        expect(spot.offset).toBeWithin(left - 0.1, left + 0.1);
        // Across a banked road, it is a little further.
        expect(spot.away).toBeWithin(Math.abs(left) - 0.1, Math.abs(left) * 1.04 + 0.1);
      }
    // Far outside as well.
    expect(ring.nearest(new Vector3(900, 0, 0)).away).toBeCloseTo(850, 0);
  });

  it('keeps to the same part of itself where it crosses itself', () => {
    const eight = new Route(
      Array.from({ length: 48 }, (_, i): RoutePoint => {
        const a = (i / 48) * 2 * Math.PI;
        return [80 * Math.sin(2 * a), 0, 120 * Math.sin(a)];
      }),
      { closed: true },
    );
    const half = eight.length / 2,
      crossing = new Vector3(0, 0, 0);
    expect(eight.between(eight.nearest(crossing, 4).distance, 0)).toBeCloseTo(0, 0);
    expect(eight.nearest(crossing, half - 4).distance).toBeCloseTo(half, 0);
    // What it knew is no use once the car was put somewhere else.
    expect(eight.nearest(eight.place(half * 0.5), 4).distance).toBeCloseTo(half * 0.5, 0);
  });

  it('takes a width for each point', () => {
    const narrows = new Route(
      [
        [0, 0, 0],
        [0, 0, 50],
        [0, 0, 100],
      ],
      { width: [12, 12, 6] },
    );
    expect(narrows.read(narrows.widths, 25)).toBeCloseTo(12, 1);
    expect(narrows.read(narrows.widths, 75)).toBeCloseTo(9, 1);
  });

  it('has a racing line that stays on the road and bends less than the road', () => {
    const line = route.racingLine(1.4),
      bends = ({ curvature, steps }: typeof line): number =>
        curvature.reduce((sum, k, i) => sum + k * k * steps[i]!, 0);
    expect(Math.max(...line.offsets.map(Math.abs))).toBeWithin(ROAD - 1.5, ROAD - 1.4 + 1e-9);
    expect(bends(line)).toBeLessThan(bends(route.lane(0)) * 0.75);
    // Smooth: no point of it jumps to the side.
    line.offsets.forEach((offset, i) =>
      expect(Math.abs(offset - line.offsets[route.index(i + 1)]!)).toBeLessThan(route.spacing * 0.35),
    );
  });

  it('says what is wrong with points that make no road', () => {
    expect(() => new Route([[0, 0, 0]])).toThrow('at least 2');
    expect(
      () =>
        new Route(
          [
            [0, 0, 0],
            [0, 0, 9],
            [0, 0, 0],
          ],
          { closed: true },
        ),
    ).toThrow('at least 3');
    expect(
      () =>
        new Route([
          [0, 0, 0],
          [0, NaN, 9],
        ]),
    ).toThrow('Point 1');
    expect(
      () =>
        new Route(
          [
            [0, 0, 0],
            [0, 0, 9],
          ],
          { width: [8] },
        ),
    ).toThrow('one width for each point');
  });
});

describe('a speed profile', () => {
  // 300 m straight, a bend of 30 m radius, and straight on.
  const corner = new Route(
    [
      ...Array.from({ length: 31 }, (_, i): RoutePoint => [0, 0, i * 10]),
      ...Array.from({ length: 9 }, (_, i): RoutePoint => {
        const a = ((i + 1) / 9) * (Math.PI / 2);
        return [30 - 30 * Math.cos(a), 0, 300 + 30 * Math.sin(a)];
      }),
      ...Array.from({ length: 20 }, (_, i): RoutePoint => [40 + i * 10, 0, 330]),
    ],
    { width: 8 },
  );
  const { config } = simulate(),
    speeds = (ground = { surface: 'asphalt', water: 0, wear: 0 }, change: CarConfigInput = {}): number[] => {
      const limits = new CarLimits(extendCarConfig(config, change), ground);
      return speedProfile(
        corner,
        corner.lane(0),
        corner.points.map(() => limits),
        { from: 0 },
      );
    };
  const at = (profile: readonly number[], distance: number): number => corner.read(profile, distance);

  it('speeds up, brakes for the bend and takes it at the limit of the tires', () => {
    const v = speeds();
    expect(v[0]).toBe(0);
    expect(at(v, 100)).toBeGreaterThan(at(v, 50));
    expect(at(v, 200)).toBeGreaterThan(at(v, 290) + 15);
    expect(at(v, 320) ** 2 / 30).toBeWithin(9, 11.5);
    // It stops at the end.
    expect(v.at(-1)).toBe(0);
  });

  it('depends on the car and on the ground', () => {
    const normal = speeds(),
      heavy = speeds(undefined, { chassis: { mass: 2600 } });
    expect(at(heavy, 150)).toBeLessThan(at(normal, 150) - 5);
    const wings = speeds(undefined, { aero: { downforceAreaFront: 2.5, downforceAreaRear: 2.5 } });
    expect(at(wings, 320)).toBeGreaterThan(at(normal, 320) + 0.3);
    for (const ground of [
      { surface: 'snow', water: 0, wear: 0 },
      { surface: 'asphalt', water: 0.5, wear: 0 },
    ])
      expect(at(speeds(ground), 320)).toBeLessThan(at(normal, 320) * 0.92);
    // On deep water, nobody goes so fast that the tires float. Worn ones do so sooner.
    const flooded = Math.max(...speeds({ surface: 'asphalt', water: 4, wear: 0 })),
      bald = Math.max(...speeds({ surface: 'asphalt', water: 4, wear: 0.8 }));
    expect(kmh(flooded)).toBeWithin(65, 95);
    expect(bald).toBeLessThan(flooded - 3);
  });
});

describe('a driver', () => {
  for (const preset of Object.keys(presets) as PresetName[])
    it(`laps the circuit in the ${preset} without leaving the road`, () => {
      const { time, out, furthest, slide } = lap(preset, 1);
      expect(time).toBeWithin(65, 90);
      expect(out).toBeLessThan(0.02);
      expect(furthest).toBeLessThan(0.5);
      expect(slide).toBeLessThan(12);
    });

  it('is faster the better it drives', () => {
    const slow = lap('gt', 0.3),
      fast = lap('gt', 1);
    expect(slow.time).toBeGreaterThan(fast.time + 10);
    expect(slow.furthest).toBeLessThan(0.3);
  });

  it('slows down in the rain and stays on the road', () => {
    const wet = lap('gt', 1, 0.5);
    expect(wet.time).toBeGreaterThan(lap('gt', 1).time + 5);
    expect(wet.furthest).toBeLessThan(0.5);
    expect(wet.slide).toBeLessThan(12);
  });

  it('gets past a slower car without touching it', () => {
    const fast = on(route, 20, -4, presets.gt, 15, road()),
      slow = on(route, 40, -4, presets.hotHatch, 15, road());
    const drivers = [new AutoDriver(fast, route, { skill: 1 }), new AutoDriver(slow, route, { skill: 0.6 })] as const;
    let widest = 0;
    const { time, hits } = drive([fast, slow], drivers, 60, () => {
      [fast, slow].forEach((car, i) => {
        widest = Math.max(widest, Math.abs(route.nearest(car.body.position, drivers[i]!.distance).offset));
      });
      return drivers[0].travelled > drivers[1].travelled + 35;
    });
    expect(time).toBeLessThan(50);
    expect(hits).toBe(0);
    expect(widest).toBeLessThan(ROAD);
  });

  it('follows another car on the same line through bends without ramming it', () => {
    const ahead = on(route, 672, 4, presets.gt, 12, road()),
      behind = on(route, 664, 4, presets.rally, 12, road());
    const drivers = [
      new AutoDriver(ahead, route, { skill: 0.8 }),
      new AutoDriver(behind, route, { skill: 1, overtakes: false }),
    ] as const;
    let closest = Infinity;
    const { hits } = drive(
      [ahead, behind],
      drivers,
      35,
      () => void (closest = Math.min(closest, ahead.body.position.distanceTo(behind.body.position))),
      1 / 30,
    );
    expect(hits).toBe(0);
    expect(closest).toBeGreaterThan(4.4);
    expect(drivers[1].travelled).toBeGreaterThan(400);
  });

  /** A country road with two bends. */
  const country: RoutePoint[] = [
    [0, 0, 0],
    [0, 0, 60],
    [0, 0, 120],
    [20, 0, 170],
    [70, 0, 190],
    [90, 0, 240],
    [90, 0, 300],
  ];

  it('keeps to a speed limit and its lane, behind slower cars and past those that come the other way', () => {
    const there = new Route(country, { width: 7.5 }),
      back = new Route(country.toReversed(), { width: 7.5 }),
      traffic: AutoDriverOptions = { lane: -1.9, skill: 0.3, maxSpeed: 14 };
    const cars = [
      on(there, 5, -1.9, presets.gt),
      on(there, 25, -1.9, presets.muscle),
      on(back, 5, -1.9, presets.hotHatch),
    ] as const;
    const drivers = [
      new AutoDriver(cars[0], there, traffic),
      new AutoDriver(cars[1], there, { ...traffic, maxSpeed: 8 }),
      new AutoDriver(cars[2], back, traffic),
    ] as const;
    let fastest = 0,
      off = 0,
      closest = Infinity;
    const { hits } = drive(cars, drivers, 34, () => {
      fastest = Math.max(fastest, cars[2].forwardSpeed);
      closest = Math.min(closest, cars[0].body.position.distanceTo(cars[1].body.position));
      drivers.forEach((d, i) => {
        const spot = (i === 2 ? back : there).nearest(cars[i]!.body.position, d.distance);
        off = Math.max(off, Math.abs(spot.offset + 1.9));
      });
    });
    expect(hits).toBe(0);
    expect(fastest).toBeWithin(13.5, 14.4);
    expect(off).toBeLessThan(0.5);
    expect(closest).toBeGreaterThan(6);
    // It never passed the slow one.
    expect(drivers[0].distance).toBeLessThan(drivers[1].distance);
  });

  it('stops at the end of a road and stays there', () => {
    const way = new Route(country, { width: 9 }),
      car = on(way, 3, 0, presets.rally),
      driver = new AutoDriver(car, way, { skill: 1 });
    drive([car], [driver], 40, () => driver.arrived && Math.abs(car.forwardSpeed) < 0.02);
    expect(driver.arrived).toBe(true);
    const stood = car.body.position.clone();
    expect(stood.z).toBeWithin(way.points.at(-1)!.z - 2, way.points.at(-1)!.z + 1.5);
    drive([car], [driver], 4);
    expect(car.body.position.distanceTo(stood)).toBeLessThan(0.3);
  });

  it('backs out when it is stuck, and gets around what stands in the way', () => {
    const ground = new Mesh(new BoxGeometry(200, 1, 200)),
      pillar = new Mesh(new BoxGeometry(3, 3, 1));
    ground.position.y = -0.5;
    pillar.position.set(0, 1.5, 8);
    const world = new MeshWorld(new Group().add(ground, pillar)),
      way = new Route(
        [
          [0, 0, 0],
          [0, 0, 90],
        ],
        { width: 16 },
      );
    const car = on(way, 2, 0.3, presets.gt, 0, world),
      driver = new AutoDriver(car, way);
    let backed = false;
    const { time } = drive([car], [driver], 45, () => {
      backed ||= driver.backingOut;
      return car.body.position.z > 40;
    });
    expect(backed).toBe(true);
    expect(time).toBeLessThan(40);
  });

  it('gets back onto its wheels', () => {
    const way = new Route(country),
      car = on(way, 20, 0, {});
    car.reset({
      position: new Vector3(0, 1.5, 20),
      quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI),
    });
    const driver = new AutoDriver(car, way);
    drive([car], [driver], 15, () => car.body.position.z > 50);
    expect(car.state.getState().attitude).toBe('upright');
    expect(car.body.position.z).toBeGreaterThan(50);
  });

  it('notices that its car was changed', () => {
    const way = new Route(country, { width: 8 }),
      fastest = (grip: number): number => {
        const car = on(way, 3, 0, {}),
          driver = new AutoDriver(car, way, { skill: 0.9 });
        drive([car], [driver], 0.5);
        car.configure(
          extendCarConfig(car.config, { tires: { front: { lateralGrip: grip }, rear: { lateralGrip: grip } } }),
        );
        let most = 0;
        drive([car], [driver], 30, () => {
          if (driver.distance > 140 && driver.distance < 190) most = Math.max(most, car.forwardSpeed);
          return driver.distance > 195;
        });
        return most;
      };
    expect(fastest(0.6)).toBeLessThan(fastest(1.15) - 2);
  });

  it('goes after another car and keeps its distance, and comes to any place', () => {
    const prey = simulate(presets.gt, { position: new Vector3(0, 0, 30) }),
      hunter = simulate(presets.muscle);
    const lead = new AutoDriver(prey, new Route([[0, 0, 30], ...country.slice(2)], { width: 8 }), { maxSpeed: 16 }),
      driver = new AutoDriver(hunter, prey, { skill: 0.9, gap: 4 });
    const away: number[] = [];
    const { hits } = drive([prey, hunter], [lead, driver], 20, () => {
      away.push(prey.body.position.distanceTo(hunter.body.position));
    });
    expect(hits).toBe(0);
    expect(Math.min(...away)).toBeGreaterThan(6);
    expect(Math.max(...away.slice(600))).toBeLessThan(14);

    const walker = { position: new Vector3(-30, 0, hunter.body.position.z + 40) };
    driver.goal = walker;
    drive([hunter], [driver], 15);
    expect(hunter.body.position.distanceTo(walker.position)).toBeLessThan(8);
    expect(Math.abs(hunter.forwardSpeed)).toBeLessThan(0.3);
    driver.goal = null;
    driver.update(1 / 60);
    expect(hunter.input).toMatchObject({ throttle: 0, brake: 0, handbrake: 1 });
  });

  it('does the same thing every time', () => {
    const { random } = Math,
      race = (): string => {
        const cars = [on(route, 20, 2, presets.gt, 10, road()), on(route, 32, -2, presets.rally, 10, road())];
        const drivers = cars.map((car, i) => new AutoDriver(car, route, { skill: 1 - i * 0.3 }));
        drive(cars, drivers, 12);
        return JSON.stringify(cars.map((car) => car.save()));
      };
    Math.random = () => {
      throw new Error('Nobody else could repeat this');
    };
    try {
      expect(race()).toBe(race());
    } finally {
      Math.random = random;
    }
  });

  it('drives a whole car as well, and leaves everything but the pedals and the wheel alone', () => {
    const car = new Car({}, { position: new Vector3(0, 0, 3) }),
      driver = new AutoDriver(car, new Route(country), { skill: 0.9 });
    car.input.clutch = 0.5;
    for (let i = 0; i < 180; i++) {
      driver.update(1 / 60, [car]);
      car.update(1 / 60);
    }
    expect(car.position.z).toBeGreaterThan(20);
    expect(car.input.clutch).toBe(0.5);
    expect(() => new AutoDriver(car, null, { skill: NaN })).toThrow('`skill`');
    car.dispose();
  });
});
