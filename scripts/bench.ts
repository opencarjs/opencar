/** How much computing time a car takes, without graphics and sound: `bun scripts/bench.ts [part of a name]`. */
import { Group, type Mesh, Quaternion, Vector3 } from 'three';

import { Circuit } from '../examples/playground/circuit.js';
import { createScenery, START } from '../examples/playground/scenery.js';
import { createTrack } from '../examples/playground/track.js';
import { SimulationGroup } from '../src/CarGroup.js';
import { feels } from '../src/config/feels.js';
import { type CarConfigInput, resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';
import { type CarSave, CarSimulation } from '../src/physics/CarSimulation.js';
import { MeshWorld } from '../src/world/MeshWorld.js';
import { FlatWorld, type VehicleWorld } from '../src/world/VehicleWorld.js';

const FRAME = 1 / 60;
/** Simulated seconds to warm up, and how many to measure after that. */
const WARM_UP = 8,
  RUNS = 25;

// The playground paints its textures on canvases. Nobody looks at them here.
const context: unknown = new Proxy(
  {},
  { get: (_, key) => (key === 'canvas' ? { width: 1, height: 1 } : () => context), set: () => true },
);
globalThis.document = { createElement: () => ({ getContext: () => context }) } as unknown as Document;

const circuit = new Circuit(),
  playground = new MeshWorld(new Group().add(createTrack(), createScenery(circuit)), {
    filter: (mesh: Mesh) => mesh.userData['solid'] !== false,
  }),
  flat = new FlatWorld();

/** Follows the road at a brisk pace. */
function drive({ input, position, quaternion, forwardSpeed }: CarSimulation): void {
  const near = circuit.nearest(position.x, position.z)?.index ?? START,
    { curvature } = circuit.point(near + forwardSpeed * 0.3),
    aim = circuit.place(near + 2 + forwardSpeed * 0.14).sub(position);
  aim.applyQuaternion(quaternion.clone().invert());
  input.steer = Math.atan2(-aim.x, aim.z) * 2.5;
  input.throttle = forwardSpeed < Math.min(40, Math.sqrt(7 / Math.abs(curvature))) ? 0.8 : 0;
  input.brake = forwardSpeed > Math.sqrt(9 / Math.abs(curvature)) ? 0.6 : 0;
}
/** Large circles, which keep the tires busy. */
function circle({ input }: CarSimulation): void {
  Object.assign(input, { throttle: 0.5, steer: 0.4 });
}
const coast = (): void => undefined;

const create = (world: VehicleWorld, ...config: CarConfigInput[]): CarSimulation =>
  new CarSimulation(resolveCarConfig(...config), world);
/** Puts it on the road, some points after the start line. */
function line(car: CarSimulation, ahead = 0, left = 0): CarSimulation {
  car.reset({ position: circuit.place(START + ahead, left), quaternion: circuit.facing(START + ahead), speed: 20 });
  return car;
}
/** Lets it run into the crash wall of the playground, and gives back what that did to its body. */
function dented(car: CarSimulation): CarSave {
  const whole = car.save();
  car.reset({ position: new Vector3(3, 0, 80), quaternion: new Quaternion(), speed: 16 });
  for (let t = 0; t < 3; t += FRAME) car.advance(FRAME);
  const { softBody } = car.save();
  return { ...whole, softBody: softBody! };
}

interface Case {
  readonly name: string;
  readonly cars: readonly CarSimulation[];
  readonly control: (car: CarSimulation) => void;
  /** Where each run starts. Defaults to where the cars are. */
  readonly start?: readonly CarSave[];
}
const eight = Array.from({ length: 8 }, (_, i) =>
  line(create(playground, Object.values(presets)[i % 4]!), i * 3, i % 2 ? 2 : -2),
);
const onCircuit = line(create(playground)),
  battered = line(create(playground)),
  soft = line(create(playground, feels.crash)),
  softBattered = line(create(playground, feels.crash));
const parked = line(create(playground));
parked.recover();
const headOn = (...config: CarConfigInput[]): CarSimulation => {
  const car = create(playground, ...config);
  car.reset({ position: new Vector3(3, 0, 85), speed: 22 });
  return car;
};
const cases: readonly Case[] = [
  { name: 'Driving on flat ground', cars: [create(flat)], control: circle },
  { name: 'Driving on the circuit', cars: [onCircuit], control: drive },
  { name: 'The same with a dented body', cars: [battered], control: drive, start: [dented(battered)] },
  { name: 'Standing still on the circuit', cars: [parked], control: coast },
  { name: 'Crashing into a wall', cars: [headOn()], control: coast },
  { name: 'feels.crash on the circuit', cars: [soft], control: drive },
  { name: 'The same with a dented body', cars: [softBattered], control: drive, start: [dented(softBattered)] },
  { name: 'feels.crash into a wall', cars: [headOn(feels.crash)], control: coast },
  { name: '8 cars in a group on the circuit', cars: eight, control: drive },
];

const median = (times: readonly number[]): number => times.toSorted((a, b) => a - b)[times.length >> 1]!;
/** Milliseconds that one simulated second takes. Every run starts from the same place, so they all do the same work. */
function measure({ cars, control, start = cars.map((car) => car.save()) }: Case): number {
  const group = cars.length > 1 ? new SimulationGroup(cars) : null,
    times: number[] = [];
  for (let run = -WARM_UP; run < RUNS; run++) {
    cars.forEach((car, i) => car.load(start[i]!));
    const before = performance.now();
    for (let frame = 0; frame < 60; frame++) {
      for (const car of cars) control(car);
      if (group) group.advance(FRAME);
      else cars[0]!.advance(FRAME);
    }
    if (run >= 0) times.push(performance.now() - before);
  }
  return median(times);
}
/** Microseconds for one save. A body that is still moving has to be written out again each time. */
function measureSave(car: CarSimulation, moving: boolean): number {
  const times: number[] = [];
  for (let run = -WARM_UP; run < RUNS; run++) {
    const before = performance.now();
    for (let i = 0; i < 400; i++) {
      if (moving) car.softBody!.revision++;
      car.save();
    }
    if (run >= 0) times.push((performance.now() - before) / 0.4);
  }
  return median(times);
}

const only = process.argv[2] ?? '',
  row = (...[name, ...numbers]: readonly string[]): void =>
    console.log(name!.padEnd(32) + numbers.map((n) => n.padStart(20)).join(''));
row('', 'ms per second', 'of a core per car');
for (const each of cases) {
  if (!each.name.includes(only)) continue;
  const ms = measure(each);
  row(each.name, ms.toFixed(2), `${(ms / 10 / each.cars.length).toFixed(2)} %`);
}
if ('save()'.includes(only)) {
  row('', 'us per call');
  row('save()', measureSave(onCircuit, false).toFixed(1));
  row('save() while the body bends', measureSave(battered, true).toFixed(1));
}
