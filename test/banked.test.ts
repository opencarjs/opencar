import { describe, expect, it } from 'bun:test';

import { Matrix4, type Mesh, type MeshStandardMaterial, Quaternion, Vector3 } from 'three';

import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { type PresetName, presets } from '../src/config/presets.js';
import { AutoDriver } from '../src/drive/AutoDriver.js';
import { CarLimits } from '../src/drive/limits.js';
import { Route, type RouteOptions, type RoutePoint } from '../src/drive/Route.js';
import { speedProfile } from '../src/drive/speedProfile.js';
import { surveyAlong } from '../src/drive/survey.js';
import { HeightWorld } from '../src/world/HeightWorld.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { createRoad } from '../src/world/road.js';
import { FlatWorld, RayHit, type VehicleWorld } from '../src/world/VehicleWorld.js';
import { run, simulate } from './helpers.js';

const DEG = Math.PI / 180,
  DOWN = new Vector3(0, -1, 0);
/** What lies under a place. */
const under = (world: VehicleWorld, { x, y, z }: Vector3): RayHit | null => {
  const hit = new RayHit();
  return world.raycast(new Vector3(x, y + 3, z), DOWN, 6, hit) ? hit : null;
};

/** Two straights of 160 m and two bends to the left with a radius of 45 m, which lean by this many degrees. */
function oval(bank: number, options: RouteOptions = {}): Route {
  const points: RoutePoint[] = [],
    banks: number[] = [],
    add = (x: number, z: number, lean: number): void => {
      points.push([x, 0, z]);
      banks.push(lean);
    };
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) add(side * 45, side * (80 - i * 20), i === 0 ? bank : 0);
    for (let i = 0; i < 12; i++) {
      const a = (i * 15 + (side < 0 ? 180 : 0)) * DEG;
      add(45 * Math.cos(a), -side * 80 - 45 * Math.sin(a), bank);
    }
  }
  return new Route(points, { closed: true, width: 10, bank: banks, ...options });
}

describe('a bend that leans', () => {
  /** Goes around a circle of 60 m faster and faster, until the car runs wide. Returns the highest speed in m/s. */
  const fastest = (degrees: number): number => {
    const radius = 60,
      rise = Math.tan(degrees * DEG),
      still: CarConfigInput = {
        aero: { dragArea: 0, sideArea: 0, floorArea: 0, downforceAreaFront: 0, downforceAreaRear: 0 },
        assists: { stabilityControl: false },
      };
    const up = new Vector3(-rise, 1, 0).normalize(),
      ahead = new Vector3(0, 0, 1),
      car = simulate(
        still,
        {
          position: new Vector3(radius, 0, 0),
          quaternion: new Quaternion().setFromRotationMatrix(
            new Matrix4().makeBasis(new Vector3().crossVectors(up, ahead), up, ahead),
          ),
          speed: 15,
        },
        new HeightWorld((x, z) => rise * (Math.hypot(x, z) - radius)),
      );
    let best = 0,
      wanted = 15;
    run(car, 60, (time) => {
      const { position: p, velocity: v } = car.body,
        away = Math.hypot(p.x, p.z),
        speed = v.length();
      wanted = Math.min(wanted + 0.4 / 240, speed + 1.5);
      Object.assign(car.input, {
        steer: 0.12 + 0.01 * (wanted - 12) + 0.1 * (away - radius) + (0.22 * (v.x * p.x + v.z * p.z)) / away,
        throttle: Math.max(0, Math.min(1, (wanted - speed) * 0.8 + 0.1)),
      });
      if (Math.abs(away - radius) < 1.5) best = Math.max(best, speed);
      return time > 2 && Math.abs(away - radius) > 2.5;
    });
    return best;
  };

  it('can be taken as fast as the textbook says', () => {
    const level = fastest(0),
      grip = level ** 2 / (9.81 * 60),
      formula = (degrees: number): number => {
        const t = Math.tan(degrees * DEG);
        return Math.sqrt((9.81 * 60 * (grip + t)) / (1 - grip * t));
      };
    expect(grip).toBeWithin(0.85, 1.1);
    // The formula does not know that tires lose grip for their load when they are pressed hard.
    expect(fastest(-8) / formula(-8)).toBeWithin(0.99, 1.08);
    expect(fastest(12) / formula(12)).toBeWithin(0.88, 1);
  });
});

describe('a crowned road', () => {
  const route = new Route(
      [
        [0, 0, 0],
        [0, 0, 400],
      ],
      { width: 8, crown: 2 },
    ),
    world = new MeshWorld(createRoad(route));

  it('pulls a car gently to its side, with all wheels on the ground', () => {
    const drift = (left: number): number => {
      const car = simulate({}, { position: route.place(5, left), speed: 20 }, world);
      run(car, 3, () => {
        for (const w of car.wheels) expect(w.grounded).toBe(true);
      });
      return car.body.position.x - left;
    };
    expect(drift(2)).toBeWithin(0.1, 2);
    expect(drift(-2)).toBeWithin(-2, -0.1);
  });

  it('is seen by the lane that a driver keeps to', () => {
    const middle = (left: number): number => surveyAlong(route, route.lane(left), world).leans[100]! / DEG;
    expect(middle(0)).toBeCloseTo(0, 1);
    expect(middle(2)).toBeCloseTo(2, 1);
    expect(middle(-2)).toBeCloseTo(-2, 1);
  });
});

describe('createRoad', () => {
  it('makes a road that is where the route says, also where it leans', () => {
    const route = oval(14),
      road = createRoad(route, { verge: 6, surface: 'concrete', vergeSurface: 'gravel' }),
      world = new MeshWorld(road);
    let steepest = 0;
    for (let at = 0; at < route.length; at += 7.3)
      for (const left of [-4.8, -2, 0, 3, 4.8]) {
        const place = route.place(at, left),
          hit = under(world, place)!;
        expect(hit.distance).toBeWithin(2.96, 3.04);
        expect(hit.surface).toBe('concrete');
        // A car that is put there lies flat on it. Where the road begins to lean, its edges rise or fall a little.
        const up = new Vector3(0, 1, 0).applyQuaternion(route.facing(at));
        expect(Math.abs(hit.normal.dot(up))).toBeGreaterThan(left === 0 ? 0.999 : 0.995);
        steepest = Math.max(steepest, Math.acos(Math.abs(hit.normal.y)) / DEG);
      }
    expect(steepest).toBeWithin(13.5, 14.5);
    // The verges lead back to the height of the middle.
    const spot = route.nearest(new Vector3(0, 0, 200)).distance;
    for (const left of [-10.9, 10.9]) {
      const place = route.place(spot);
      place.addScaledVector(route.lefts[Math.round(spot / route.spacing)]!, left);
      const hit = under(world, place)!;
      expect(hit.surface).toBe('gravel');
      expect(hit.distance).toBeCloseTo(3, 1);
    }
    for (const { geometry } of road.children as Mesh[]) {
      // Seen from above, all of it faces up.
      const { array } = geometry.getAttribute('normal');
      for (let i = 1; i < array.length; i += 3) expect(array[i]!).toBeGreaterThan(0.5);
    }
  });

  it('leaves out what was not asked for, and takes materials', () => {
    const route = new Route(
      [
        [0, 0, 0],
        [0, 0, 50],
      ],
      { width: 6 },
    );
    const road = createRoad(route);
    expect(road.children.map(({ name }) => name)).toEqual(['road']);
    const { material } = road.children[0] as Mesh<never, MeshStandardMaterial>;
    expect(createRoad(route, { material }).children[0]).toMatchObject({ material });
    // An open road ends where its route does.
    expect(under(new MeshWorld(road), new Vector3(0, 0, 49.9))).not.toBeNull();
    expect(under(new MeshWorld(road), new Vector3(0, 0, 50.2))).toBeNull();
  });

  it('has narrower verges inside of tight bends, where they would fold over', () => {
    const ring = new Route(
      Array.from({ length: 24 }, (_, i): RoutePoint => [12 * Math.cos(i * 15 * DEG), 0, 12 * Math.sin(i * 15 * DEG)]),
      { closed: true, width: 8, bank: 10 },
    );
    const { geometry } = createRoad(ring, { verge: 20 }).children[1] as Mesh,
      { array } = geometry.getAttribute('normal');
    for (let i = 1; i < array.length; i += 3) expect(array[i]!).toBeGreaterThan(0);
  });
});

describe('a route that leans', () => {
  it('leans smoothly, and says what is wrong', () => {
    const route = oval(12);
    expect(Math.max(...route.banks) / DEG).toBeCloseTo(12, 1);
    expect(Math.min(...route.banks)).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < route.banks.length; i++)
      expect(Math.abs(route.banks[route.index(i + 1)]! - route.banks[i]!) / DEG).toBeLessThan(2.5);
    const two: RoutePoint[] = [
      [0, 0, 0],
      [0, 0, 50],
    ];
    expect(() => new Route(two, { bank: [1, 2, 3] })).toThrow('one bank for each point');
    expect(() => new Route(two, { bank: 75 })).toThrow('within 60 degrees');
    expect(() => new Route(two, { bank: [0, NaN] })).toThrow('within 60 degrees');
    expect(() => new Route(two, { crown: NaN })).toThrow('within 20 degrees');
  });

  it('can rise from its lower edge, to lie on flat ground', () => {
    const route = oval(16, { crown: 1, pivot: 'lowerEdge' }),
      world = new MeshWorld(createRoad(route, { verge: 7 }));
    let highest = 0;
    route.points.forEach((point, i) => {
      const edges = [-5, 5].map((left) => point.y + route.rise(i, left));
      expect(Math.min(...edges)).toBeCloseTo(0, 6);
      highest = Math.max(highest, ...edges);
      // Nothing of it is below the ground, and it ends there.
      for (const left of [-11.9, -8, -3, 0, 3, 8, 11.9]) {
        const place = new Vector3().copy(point).addScaledVector(route.lefts[i]!, left).setY(1),
          height = 4 - under(world, place)!.distance;
        expect(height).toBeGreaterThan(-0.01);
        if (Math.abs(left) > 11) expect(height).toBeLessThan(0.05);
      }
    });
    expect(highest).toBeCloseTo(10 * Math.tan(16 * DEG), 1);
    // Cars are put onto it, not into it.
    const at = route.nearest(new Vector3(0, 0, 125)).distance;
    expect(under(world, route.place(at, 3))!.distance).toBeCloseTo(3, 1);
  });

  it('lays cars flat on hills as well', () => {
    const climb = new Route([
      [0, 0, 0],
      [0, 20, 200],
    ]);
    const ahead = new Vector3(0, 0, 1).applyQuaternion(climb.facing(100));
    expect(ahead.y / ahead.z).toBeCloseTo(0.1, 3);
  });
});

describe('a driver on a road that leans', () => {
  /** Speed in m/s in the middle of a bend, as planned. */
  const planned = (bank: number): number => {
    const route = oval(bank),
      line = route.lane(0),
      limits = new CarLimits(resolveCarConfig());
    const speeds = speedProfile(
      route,
      line,
      line.points.map(() => limits),
      { survey: surveyAlong(route, line, new MeshWorld(createRoad(route))) },
    );
    return route.read(speeds, route.nearest(new Vector3(0, 0, 125)).distance);
  };
  /** Two laps. Returns the time of the second one, and how far a side of the car got over the edge. */
  const lap = (preset: PresetName, bank: number): { time: number; over: number } => {
    const route = oval(bank),
      car = simulate(
        presets[preset],
        { position: route.place(20), quaternion: route.facing(20), speed: 15 },
        new MeshWorld(createRoad(route, { verge: 12 })),
      ),
      driver = new AutoDriver(car, route, { skill: 1 });
    let over = -Infinity,
      first = 0,
      time = 0;
    for (; time < 90 && driver.travelled < 2 * route.length; time += 1 / 60) {
      driver.update(1 / 60);
      run(car, 1 / 60);
      over = Math.max(over, Math.abs(route.nearest(car.origin, driver.distance).offset) + 0.8 - 5);
      if (first === 0 && driver.travelled >= route.length) first = time;
    }
    return { time: time - first, over };
  };

  it('plans with what the road gives, and with what it takes', () => {
    const level = planned(0),
      formula = (bank: number): number => {
        const t = Math.tan(bank * DEG),
          grip = level ** 2 / (9.81 * 45);
        return Math.sqrt((9.81 * 45 * (grip + t)) / (1 - grip * t));
      };
    for (const bank of [-10, 10, 18]) expect(planned(bank) / formula(bank)).toBeWithin(0.88, 1.06);
  });

  for (const preset of ['gt', 'pickup'] as const)
    it(`stays on it in the ${preset}, and is faster where it is banked`, () => {
      const [off, level, banked] = [lap(preset, -10), lap(preset, 0), lap(preset, 15)];
      for (const { over } of [off, level, banked]) expect(over).toBeLessThan(0.15);
      expect(banked.time).toBeLessThan(level.time - 1.5);
      expect(off.time).toBeWithin(level.time + 1.5, level.time + 6);
    });

  it('does not need a world that can tell', () => {
    const route = oval(0),
      nowhere: VehicleWorld = { raycast: () => false };
    const { leans, heights } = surveyAlong(route, route.lane(0), nowhere);
    expect([...leans, ...heights].every((v) => v === 0)).toBe(true);
    expect(surveyAlong(route, route.lane(0), new FlatWorld()).leans[5]).toBeCloseTo(0, 9);
  });
});
