import { describe, expect, it } from 'bun:test';

import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SpotLight,
  Vector3,
} from 'three';

import { resolveCarConfig } from '../src/config/index.js';
import {
  activeAero,
  Car,
  type CarPart,
  createMachine,
  definePart,
  FlatWorld,
  MeshWorld,
  popUpLights,
} from '../src/index.js';
import { CarSimulation } from '../src/physics/CarSimulation.js';

const drive = (car: { update(dt: number): void }, seconds: number): void => {
  for (let i = 0; i < seconds * 60; i++) car.update(1 / 60);
};
const withObstacle = (obstacle: Mesh): MeshWorld => {
  const world = new Group().add(new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2)), obstacle);
  world.updateMatrixWorld(true);
  return new MeshWorld(world);
};
const pole = (x: number): MeshWorld => {
  const mesh = new Mesh(new CylinderGeometry(0.15, 0.15, 3, 16));
  mesh.position.set(x, 1.5, 12);
  return withObstacle(mesh);
};

describe('custom parts', () => {
  it('run on every step, hear events, keep a state and push the car', () => {
    const log: string[] = [];
    const rocket = definePart({
      name: 'rocket',
      machine: createMachine('ready', {
        ready: { fire: 'burning' },
        burning: { stop: 'empty' },
        empty: { repair: 'ready' },
      }),
      create(context) {
        let time = 0;
        context.simulation.on('lights', ({ to }) => log.push(to));
        return {
          step(dt) {
            if (context.state !== 'burning') return;
            context.applyForce(new Vector3(0, 0, 20_000), new Vector3(0, 0.45, 0));
            if ((time += dt) > 0.5) context.send('stop');
          },
        };
      },
    });
    const car = new Car({}, { parts: [rocket] });
    drive(car, 0.5);
    expect(Math.abs(car.speed)).toBeLessThan(0.1);
    car.send('indicators.left');
    expect(car.send('rocket.fire')).toBe(true);
    expect(car.state.getState().parts.rocket).toBe('burning');
    drive(car, 1);
    expect(car.speed).toBeGreaterThan(5);
    expect(car.state.getState().parts.rocket).toBe('empty');
    expect(car.send('rocket.fire')).toBe(false);
    car.repair();
    expect(car.state.getState().parts.rocket).toBe('ready');
    expect(log).toEqual(['left']);
  });

  it('belong to the initial state, which server rendering reads', () => {
    const car = new Car({}, { parts: [activeAero()] });
    expect(car.state.getInitialState().parts.wing).toBe('stowed');
    expect(car.state.getInitialState().lights.headlights).toBe('low');
    car.send('wing.break');
    expect(car.state.getInitialState().parts.wing).toBe('stowed');
  });

  it('serve several cars, each with its own state', () => {
    const wing = activeAero(),
      a = new Car({}, { parts: [wing] }),
      b = new Car({}, { parts: [wing] });
    a.send('wing.break');
    expect(a.state.getState().parts.wing).toBe('broken');
    expect(b.state.getState().parts.wing).toBe('stowed');
  });

  it('may be named like a built-in object member', () => {
    const part = definePart({ name: 'constructor', machine: createMachine('a', { a: { go: 'b' }, b: { back: 'a' } }) });
    const car = new Car({}, { parts: [part] });
    expect(car.send('constructor.go')).toBe(true);
  });

  it('need a machine that can break to have a breakage', () => {
    const breakage = { position: [0, 0, 0], radius: 1, speed: 1 } as const;
    expect(() => new Car({}, { parts: [definePart({ name: 'x', breakage })] })).toThrow('"break"');
    const machine = createMachine('a', { a: { go: 'b' }, b: { back: 'a' } });
    expect(() => new Car({}, { parts: [definePart({ name: 'x', machine, breakage })] })).toThrow('"break"');
  });

  it('break and mend even if a listener throws', () => {
    const wall = new Mesh(new BoxGeometry(20, 3, 1));
    wall.position.set(0, 1.5, -12);
    const car = new Car({}, { parts: [activeAero()], world: withObstacle(wall) });
    const fail = (): never => {
      throw new Error('broken listener');
    };
    car.on('collision', fail);
    car.on('repair', fail);
    try {
      car.reset({ speed: -14 });
    } catch {
      // Resetting repairs too.
    }
    for (let i = 0; i < 90; i++)
      try {
        car.update(1 / 60);
      } catch {
        // The crash goes on.
      }
    expect(car.state.getState().parts.wing).toBe('broken');
    expect(() => car.repair()).toThrow('broken listener');
    expect(car.state.getState().parts.wing).toBe('stowed');
  });

  it('draw a copy of your own models on each car', () => {
    const wing = new Group().add(new Mesh(new BoxGeometry())),
      flap = new Group(),
      lamp = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    wing.name = 'my wing';
    flap.name = 'my flap';
    flap.add(lamp);
    const model = { object: flap, lamp };
    const parts = [activeAero({ object: wing }), ...popUpLights({ models: [model, model] })] as const;
    const cars = [new Car({}, { parts }), new Car({}, { parts })];
    for (const car of cars) {
      drive(car, 1);
      const names: string[] = [];
      let lit = 0;
      car.traverse((o) => {
        if (o.name.startsWith('my')) names.push(o.name);
        if (o.parent?.name === 'my flap' && o instanceof Mesh)
          lit += (o as Mesh<BoxGeometry, MeshStandardMaterial>).material.emissive.r;
      });
      expect(names.sort()).toEqual(['my flap', 'my flap', 'my wing']);
      expect(lit).toBeGreaterThan(0);
    }
    expect(wing.parent).toBeNull();
  });

  it('keep the rotation of your own models', () => {
    const wing = new Group(),
      flap = new Group(),
      lamp = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    wing.name = flap.name = 'mine';
    wing.rotation.x = flap.rotation.x = 1;
    flap.add(lamp);
    const model = { object: flap, lamp };
    const car = new Car({}, { parts: [activeAero({ object: wing }), ...popUpLights({ models: [model, model] })] });
    drive(car, 1);
    const angles: number[] = [];
    car.traverse((o) => {
      if (o.name === 'mine') angles.push(o.rotation.x);
    });
    expect(angles).toEqual([1, 1, 1]);
  });

  it('all break and mend, even if the listener of one throws', () => {
    const wall = new Mesh(new BoxGeometry(20, 3, 1));
    wall.position.set(0, 1.5, 12);
    const car = new Car({}, { parts: [...popUpLights()], world: withObstacle(wall) });
    car.reset({ speed: 16 });
    const stop = car.on('part', ({ to }) => {
      if (to === 'broken') throw new Error('broken listener');
    });
    let errors = 0;
    for (let i = 0; i < 90 && errors === 0; i++)
      try {
        car.update(1 / 60);
      } catch {
        errors++;
      }
    expect(errors).toBe(1);
    expect(car.state.getState().parts).toEqual({ popUpLeft: 'broken', popUpRight: 'broken' });
    stop();
    car.on('part', () => {
      throw new Error('broken listener');
    });
    expect(() => car.repair()).toThrow('broken listener');
    expect(car.state.getState().parts).toEqual({ popUpLeft: 'down', popUpRight: 'down' });
  });

  it('cannot take a name that is in use', () => {
    const named = (name: string) => definePart({ name, machine: createMachine('a', { a: { b: 'a' } }) });
    expect(() => new Car({}, { parts: [named('headlights')] })).toThrow('headlights');
    expect(() => new Car({}, { parts: [named('x'), named('x')] })).toThrow('"x"');
    expect(() => new CarSimulation(resolveCarConfig(), new FlatWorld()).send('nothing.here')).toThrow('nothing');
  });
});

describe('active aero', () => {
  it('rises with speed, pushes the tail down and goes down again', () => {
    const rearLoad = (parts: [] | [ReturnType<typeof activeAero>]): number => {
      const car = new Car({}, { parts });
      car.reset({ speed: 50 });
      drive(car, 1);
      return car.simulation.wheels[2].load;
    };
    expect(rearLoad([activeAero()])).toBeGreaterThan(rearLoad([]) + 150);
    const car = new Car({}, { parts: [activeAero()] }),
      moves: string[] = [];
    car.on('part', ({ to }) => moves.push(to));
    car.reset({ speed: 30 });
    drive(car, 0.5);
    car.input.brake = 1;
    drive(car, 4);
    expect(moves).toEqual(['raised', 'braking', 'stowed']);
  });

  it('shortens hard stops, unless it is broken', () => {
    const stop = (broken: boolean): number => {
      const car = new Car({ assists: { autoReverse: false } }, { parts: [activeAero()] });
      if (broken) car.send('wing.break');
      car.reset({ speed: 65 });
      if (broken) car.send('wing.break');
      const from = car.position.z;
      car.input.brake = 1;
      for (let i = 0; i < 900 && car.speed > 0.3; i++) car.update(1 / 60);
      return car.position.z - from;
    };
    expect(stop(false)).toBeLessThan(stop(true) * 0.97);
  });

  it('breaks when something hits the tail, but not the nose', () => {
    const crash = (speed: number): string => {
      const wall = new Mesh(new BoxGeometry(20, 3, 1));
      wall.position.set(0, 1.5, speed > 0 ? 12 : -12);
      const car = new Car({}, { parts: [activeAero()], world: withObstacle(wall) });
      car.reset({ speed });
      drive(car, 1.5);
      expect(car.simulation.softBody?.maxDamage).toBeGreaterThan(0.02);
      return car.state.getState().parts.wing;
    };
    expect(crash(-14)).toBe('broken');
    expect(crash(14)).not.toBe('broken');
  });
});

it('breaks parts where they really are on a much longer car', () => {
  const wall = new Mesh(new BoxGeometry(20, 3, 1));
  wall.position.set(0, 1.5, -14);
  const car = new Car({ chassis: { length: 8, wheelbase: 5 } }, { parts: [activeAero()], world: withObstacle(wall) });
  car.reset({ speed: -14 });
  drive(car, 1.5);
  expect(car.state.getState().parts.wing).toBe('broken');
});

describe('lamps of the built-in car', () => {
  const meshes = (car: Car<readonly CarPart[]>, name: string): Mesh<BoxGeometry, MeshStandardMaterial>[] => {
    const found: Mesh<BoxGeometry, MeshStandardMaterial>[] = [];
    car.traverse((o) => {
      if (o.name === name) found.push(o as Mesh<BoxGeometry, MeshStandardMaterial>);
    });
    return found;
  };

  it('light the third brake light for the brakes only', () => {
    const car = new Car();
    const glowing = (): number => meshes(car, 'brake').filter((m) => m.material.emissive.r > 0).length;
    drive(car, 0.1);
    // One for both sides, and the third.
    expect(meshes(car, 'brake')).toHaveLength(2);
    expect(glowing()).toBe(1);
    car.reset({ speed: 20 });
    car.input.brake = 1;
    drive(car, 0.1);
    expect(glowing()).toBe(2);
  });

  it('leave room for any lamp a part brings along', () => {
    const part = definePart({ name: 'lamps', replaces: ['left', 'brake', 'rearFog'] });
    const car = new Car({}, { parts: [part] });
    for (const name of ['left', 'brake', 'rearFog']) expect(meshes(car, name)).toEqual([]);
    expect(meshes(car, 'right').length).toBeGreaterThan(1);
  });
});

describe('pop-up lights', () => {
  const beams = (car: Car): number[] => {
    const spots: SpotLight[] = [];
    car.traverse((object) => {
      if (object instanceof SpotLight) spots.push(object);
    });
    return spots.slice(0, 2).map((s) => s.intensity);
  };

  it('follow the headlight switch and light the road once they are up', () => {
    const car = new Car({ visuals: { headlights: false } }, { parts: [...popUpLights()] });
    drive(car, 0.2);
    expect(car.state.getState().parts).toEqual({ popUpLeft: 'down', popUpRight: 'down' });
    car.send('headlights.low');
    drive(car, 0.1);
    expect(beams(car)).toEqual([0, 0]);
    drive(car, 0.6);
    expect(beams(car)[0]).toBeGreaterThan(0);
    expect(beams(car)[1]).toBe(beams(car)[0]);
    car.send('headlights.off');
    drive(car, 0.6);
    expect(car.state.getState().parts).toEqual({ popUpLeft: 'down', popUpRight: 'down' });
  });

  it('break one by one, by command or in a crash, and come back with a repair', () => {
    const car = new Car({}, { parts: [...popUpLights()], world: pole(-0.75) });
    drive(car, 1);
    car.reset({ speed: 15, position: new Vector3() });
    drive(car, 1.2);
    // The pole stands on the right.
    expect(car.state.getState().parts).toEqual({ popUpLeft: 'up', popUpRight: 'broken' });
    expect(beams(car)[0]).toBeGreaterThan(0);
    expect(beams(car)[1]).toBe(0);
    car.repair();
    car.send('popUpLeft.break');
    drive(car, 1);
    expect(car.state.getState().parts).toEqual({ popUpLeft: 'broken', popUpRight: 'up' });
    car.repair();
    drive(car, 1);
    expect(beams(car).every((b) => b > 0)).toBe(true);
  });
});

it('lights lamps on your own model and hands it back unchanged', () => {
  const material = new MeshStandardMaterial(),
    lamp = new Mesh(new BoxGeometry(), material),
    brake = new Mesh(new BoxGeometry(), material);
  const body = new Group().add(lamp, brake);
  const car = new Car({}, { model: { body, lamps: { tail: [lamp, brake], brake } } });
  const red = (mesh: Mesh): number => (mesh as Mesh<BoxGeometry, MeshStandardMaterial>).material.emissive.r;
  car.update(1 / 60);
  const tail = red(lamp);
  expect(tail).toBeGreaterThan(0);
  car.reset({ speed: 20 });
  car.input.brake = 1;
  car.update(1 / 60);
  expect(red(lamp)).toBe(tail);
  expect(red(brake)).toBeGreaterThan(tail * 2);
  expect(material.emissive.r).toBe(0);
  car.dispose();
  expect(lamp.material).toBe(material);
});
