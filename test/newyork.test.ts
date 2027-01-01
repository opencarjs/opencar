import { describe, expect, it } from 'bun:test';

import { BoxGeometry, Group, Mesh, PerspectiveCamera, Vector3 } from 'three';

import { type City, type Entity, type Neighbour, TaxiDriver } from '../examples/newyork/taxi.js';

/** A street along z with a kerb at x = 5, one wall across it, and whatever stands on it. */
function street(more: { wall?: number; hill?: boolean; cars?: readonly Neighbour[] } = {}): {
  driver: TaxiDriver;
  entity: Entity;
  keys: Record<string, number | boolean>;
  drive: (seconds: number) => void;
} {
  const keys: Record<string, number | boolean> = { forward: 0, backward: 0, left: 0, right: 0, up: 0 },
    wall = more.wall === undefined ? [] : [{ minX: -20, maxX: 20, minZ: more.wall, maxZ: more.wall + 5, maxY: 30 }];
  const city: City = {
    keys: keys as City['keys'],
    getGroundHeight: (x, z) => (more.hill ? z * 0.1 : x > 5 ? 0.22 : 0),
    nearColliders: (_x, z, r) => wall.filter((w) => z + r > w.minZ && z - r < w.maxZ),
    shore: () => ({ westX: -60, eastX: 60 }),
    isGrass: () => more.hill === true,
    isPark: () => more.hill === true,
    traffic: { neighbours: () => more.cars ?? [] },
  };
  const entity: Entity = {
    position: new Vector3(),
    prevX: 0,
    prevZ: 0,
    heading: 0,
    speed: 0,
    vx: 0,
    vz: 0,
    angularVel: 0,
    skid: 0,
    chassisPivot: new Group(),
    shadow: new PerspectiveCamera(),
    carState: { value: { x: 0, w: 0 } },
  };
  const wheel = (): Mesh => new Mesh(new BoxGeometry(0.2, 0.7, 0.7));
  const driver = new TaxiDriver(city, entity, new Group(), [wheel(), wheel(), wheel(), wheel()]);
  const drive = (seconds: number): void => {
    for (let i = 0; i < seconds * 60; i++) driver.update(1 / 60);
  };
  return { driver, entity, keys, drive };
}

describe('the taxi in New York', () => {
  it('drives off and tells the city about it', () => {
    const { entity, keys, drive } = street();
    drive(0.5);
    expect(entity.position.y).toBeCloseTo(0, 1);
    keys['forward'] = 1;
    drive(4);
    expect(entity.speed).toBeWithin(12, 30);
    expect(entity.position.z).toBeGreaterThan(20);
    expect(Math.abs(entity.heading)).toBeLessThan(0.05);
    keys['forward'] = 0;
    keys['backward'] = 1;
    drive(0.2);
    expect(entity.carState.value.x).toBe(1);
  });

  it('climbs kerbs and hills', () => {
    const kerb = street();
    Object.assign(kerb.entity, { heading: Math.PI / 2 });
    kerb.driver.arrive();
    kerb.keys['forward'] = 0.6;
    kerb.drive(4);
    expect(kerb.entity.position.x).toBeGreaterThan(9);
    expect(kerb.entity.position.y).toBeWithin(0.1, 0.4);

    const hill = street({ hill: true });
    hill.keys['forward'] = 1;
    hill.drive(4);
    expect(hill.entity.position.z).toBeGreaterThan(7);
    expect(hill.entity.position.y).toBeCloseTo(hill.entity.position.z * 0.1, 0);
  });

  it('crumples at a wall, and can be repaired', () => {
    const { driver, entity, keys, drive } = street({ wall: 45 });
    keys['forward'] = 1;
    drive(5);
    expect(entity.position.z).toBeLessThan(43);
    expect(driver.car.simulation.softBody!.maxDamage).toBeGreaterThan(0.15);
    keys['forward'] = 0;
    driver.repair();
    expect(driver.car.simulation.softBody!.maxDamage).toBe(0);
  });

  it('pushes a parked car as hard as it is pushed', () => {
    const mass = 1600,
      velocity = new Vector3();
    const car = {
      x: 0,
      z: 14,
      sin: 0,
      cos: 1,
      halfW: 0.9,
      halfL: 2.3,
      height: 1.45,
      body: {
        velocityAt: (_p: Vector3, out: Vector3) => out.copy(velocity),
        effectiveMass: () => mass,
        applyImpulseAt: (j: Vector3) => void velocity.addScaledVector(j, 1 / mass),
      },
    };
    const { driver, entity, drive } = street({ cars: [car] });
    driver.car.reset({ position: new Vector3(), speed: 15 });
    Object.assign(entity, { speed: 0, vx: 0, vz: 0 });
    const body = driver.car.simulation.body;
    drive(0.3);
    const before = body.velocity.z * 1850;
    for (let i = 0; i < 40; i++) {
      driver.update(1 / 60);
      car.z += velocity.z / 60;
    }
    expect(velocity.z).toBeGreaterThan(3);
    expect(velocity.z * mass + body.velocity.z * 1850).toBeWithin(before * 0.75, before * 1.02);
  });

  it('takes pushes and teleports from the city', () => {
    const { entity, drive } = street();
    drive(0.5);
    entity.vx += 2;
    drive(1 / 60);
    expect(entity.vx).toBeGreaterThan(1);
    entity.position.set(-20, 0, 300);
    drive(0.5);
    expect(entity.position.z).toBeCloseTo(300, 0);
    expect(Math.abs(entity.speed)).toBeLessThan(0.5);
  });
});
