# opencar

![OpenCar, the open automotive ecosystem](https://opencarjs.vercel.app/banner.jpg)

A complete car for three.js: tire, suspension, drivetrain and soft-body physics, a model, and simulated engine and gearbox sound. No assets to download, no physics engine to set up, and every property is typed config. On npm it is called `opencarjs`.

> **v0.4.** It works and is tested, but the API may still change between minor versions.

**[Drive it in your browser](https://opencarjs.vercel.app)**, with a keyboard, an Xbox controller or a phone. You can drop a `.glb` track of your own on the page and drive on that.

[![A red concept car leads others on a race track](https://opencarjs.vercel.app/card.jpg)](https://opencarjs.vercel.app)

## Quick start

```sh
npm install opencarjs three
npm install -D @types/three # for TypeScript
```

```ts
import { Car } from 'opencarjs';

const car = new Car();
scene.add(car);

// Every frame, with the time since the last one in seconds:
car.input.throttle = 1; // 0..1
car.input.steer = -0.2; // -1 left .. 1 right
car.update(dt);
```

With a game controller, bend the curve of the left stick, so that small movements do little:

```ts
const car = new Car({
  steering: {
    curve: [
      [0, 0],
      [0.5, 0.3],
      [1, 1],
    ], // how far the stick is pushed -> share of the lock
    speedLimit: [
      [0, 1],
      [25, 0.27],
      [50, 0.13],
    ], // m/s -> how much lock there is
    response: [
      [0, 14],
      [50, 11],
    ], // m/s -> how often per second the wheels could turn that far
  },
});
```

All three have defaults. `speedLimit` keeps the car calm at high speed. Lower `response` only for input that comes in jumps, because every bit of it is felt as delay. The same goes for a camera of your own that trails behind: let it follow within about 50 ms, or the car feels like a ship.

Browsers only allow sound after a click or key press:

```ts
const listener = new THREE.AudioListener();
camera.add(listener);
button.onclick = () => car.enableAudio(listener);
```

The car faces +Z, with +Y up and +X to its left. The default car drives on an endless plane that you cannot see, so add a ground and a light of your own. To drive on your own scene, give it a world:

```ts
import { Car, MeshWorld } from 'opencarjs';

const car = new Car({}, { world: new MeshWorld(levelGroup), position: new THREE.Vector3(0, 0, 10) });
```

And these save you the rest of a first scene:

```ts
import { ChaseCamera, DriverControls, TireEffects } from 'opencarjs';

const controls = new DriverControls(); // WASD, arrows or a controller
const chase = new ChaseCamera(camera);
const effects = new TireEffects(); // skid marks, smoke, dust, spray and sparks
effects.watch(car);
scene.add(effects);

// Every frame:
controls.update(car, dt);
car.update(dt);
effects.update(dt);
chase.update(car, dt);
```

`MeshWorld` reads any static meshes, and leaves cars in the same scene out. Set `mesh.userData.surface = 'gravel'` (or `ice`, `grass`, `wet` and so on) to change the grip, and call `world.rebuild()` when you move or add something, for example once a model has loaded.

For hills and open worlds, give it the height of each place instead. There is nothing to build, so the world can be endless:

```ts
import { CombinedWorld, HeightWorld, MeshWorld } from 'opencarjs';

const hills = new HeightWorld((x, z) => 4 * Math.sin(x / 30), {
  surface: (x, z) => (Math.abs(x) < 4 ? 'dirt' : 'grass'),
  water: (x, z) => (z > 200 && z < 210 ? 150 : 0), // mm: a ford
});
const world = new CombinedWorld(hills, new MeshWorld(housesAndBridges));
```

`HeightWorld.fromGrid(heights, { columns, rows, size })` reads a height map. Keep the function fast, because a car asks for a few hundred heights in every physics step.

### Banked and off-camber roads

Cars feel how the ground leans on any world. In a banked bend, their weight helps them around, and in an off-camber one it pulls them outwards. `createRoad` builds such roads along a `Route`:

```ts
import { createRoad, MeshWorld, Route } from 'opencarjs';

const route = new Route(points, {
  width: 10,
  bank: [0, 0, 14, 14, 0, -5, -5, 0], // degrees at each point, positive leans to the left
  crown: 1.5, // falls to both sides by this much, like real roads
  pivot: 'lowerEdge', // rises from flat ground instead of sinking into it
});
const road = createRoad(route, { verge: 8 }); // with grass that leads down to the ground
scene.add(road);
const world = new MeshWorld(road);
```

A left-hand bend is banked with a positive number and off-camber with a negative one, and the other way round for bends to the right. Let the lean build up over 30 to 50 m before a fast bend, or the road falls away under the car. `route.place()` and `route.facing()` put cars flat onto it. Try both on the demo's track: the long bend to the right after the hairpin is off-camber, and the uphill left after it is banked by 14 degrees.

### Examples

Each is one short file to copy from.

| Example                                                                                         | Shows                                                        |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Starter](https://opencarjs.vercel.app/starter/) ([code](examples/starter/main.ts))             | A complete first scene: ground, light, keys, camera, sound   |
| [Your own model](https://opencarjs.vercel.app/own-model/) ([code](examples/own-model/main.ts))  | A `.glb` with its own wheels, lamps, and parts that come off |
| [Endless hills](https://opencarjs.vercel.app/terrain/) ([code](examples/terrain/main.ts))       | A landscape from a height function, with trees to run into   |
| [Rapier](https://opencarjs.vercel.app/rapier/) ([code](examples/rapier/main.ts))                | Driving on Rapier colliders and pushing its bodies           |
| [React Three Fiber](https://opencarjs.vercel.app/react/) ([code](examples/react/main.tsx))      | The starter as components                                    |
| [Multiplayer](https://opencarjs.vercel.app/multiplayer/) ([code](examples/multiplayer/main.ts)) | Several windows drive together, without a server             |

To move the car, call `car.reset({ position, quaternion })`. Setting `car.position` has no effect, because the physics overwrites it.

## Configure it

Pass only what you want to change. Your editor completes the keys. Values out of range throw an error that names the option, its limits and its unit.

```ts
import { Car, presets } from 'opencarjs';

const car = new Car([
  presets.muscle,
  {
    brakes: {
      front: { maxTorque: 3200, discMass: 7 },
      fade: {
        curve: [
          [0, 0.9],
          [150, 1],
          [500, 1],
          [800, 0.4],
        ],
      },
      glow: { startTemperature: 400, intensity: 2 },
    },
    tires: { rear: { lateralGrip: 1.05, peakSlipAngle: 9, slidingGrip: 0.9 } },
    softBody: { crushStrength: 120_000 },
    audio: { engine: { model: 'lexus-lfa' } },
    visuals: { paint: '#1f6fd6' },
  },
]);

car.configure({ suspension: { front: { springRate: 60_000 } } }); // while driving
```

Presets come in two kinds. `presets` say which car it is: `gt`, `hotHatch`, `muscle`, `rally` or `pickup`. `feels` say how it plays:

```ts
import { Car, feels, presets } from 'opencarjs';

const car = new Car([presets.muscle, feels.drift]);
```

| Feel         | Plays like                                                                              | For games such as |
| ------------ | --------------------------------------------------------------------------------------- | ----------------- |
| none         | A real car with its usual driver aids. Nothing wears out or breaks                      |                   |
| `arcade`     | Grips a lot, turns at any speed, takes crashes lightly                                  | Need for Speed    |
| `simcade`    | More grip than real, slides you can catch, damage that only shows                       | Forza Horizon     |
| `simulation` | Only ABS helps. Everything heats up, wears out and breaks                               | Assetto Corsa     |
| `crash`      | Soft bodywork that folds up and falls apart. Takes about three times the computing time | BeamNG.drive      |
| `drift`      | Long slides, for rear- and all-wheel drive                                              | CarX Drift        |

The games are named to give you an idea. opencar has nothing to do with them and does not copy their numbers. Feels are plain config, so put your own changes after them.

| Section                  | What it covers                                            |
| ------------------------ | --------------------------------------------------------- |
| `chassis`                | Mass, balance, size, inertia                              |
| `engine`                 | Torque curve, limiter, inertia, turbo, cooling            |
| `transmission`           | Gears, automatic or manual, clutch, shift points, heat    |
| `drivetrain`             | RWD, FWD or AWD, each differential, the AWD clutch        |
| `steering`, `suspension` | Geometry, springs, dampers, bars, travel                  |
| `tires`                  | Grip, slip curve, stiffness, heat, wear                   |
| `brakes`                 | Torque, disc heat, fade curve, brake fluid, glow          |
| `aero`, `assists`        | Drag, downforce, ABS, traction and stability control      |
| `softBody`               | Crush strength, yield, lattice resolution, creasing       |
| `surfaces`               | Grip and roughness by name. Add your own                  |
| `audio`                  | Engine model and its parts, gearbox, tires, wind, impacts |
| `visuals`, `simulation`  | Body style, colours, physics rate, gravity                |

[`src/config/carSchema.ts`](src/config/carSchema.ts) lists every option with its default.

### Body styles

![A pickup, a rally car, a hatchback, a coupe and a muscle car on a wet road in the evening](https://opencarjs.vercel.app/cars.jpg)

```ts
const car = new Car({
  visuals: { body: 'muscle', paint: '#c9501c', stripes: '#15171a', plate: 'HELLO 1' },
});
```

`body` is `coupe`, `hatchback`, `muscle`, `rally` or `pickup`. It is a look, and the car drives the same with any of them: sizes come from `chassis`. Only windows and mirrors break where the style has them. The presets bring their own. All of them are built in code, bend in crashes and have every lamp, so there is still nothing to download. For your own artwork, see [Your own model](#your-own-model).

### Drive, engine position and brake balance

```ts
import { awdSystems, Car, presets } from 'opencarjs';

const car = new Car([
  presets.gt,
  awdSystems.rearBiased, // or { drivetrain: { layout: 'rwd' } }, 'fwd', 'awd'
  { engine: { position: 'middle' }, brakes: { balance: 0.58 } },
]);
```

| `awdSystems`    | How it shares torque                                                                    | Think of              |
| --------------- | --------------------------------------------------------------------------------------- | --------------------- |
| `torqueSensing` | 40:60 through a mechanical differential that shifts torque away from a spinning axle    | Audi quattro          |
| `balanced`      | A fixed 45:55 with hardly any locking                                                   | Older Mercedes 4MATIC |
| `rearBiased`    | Rear first. A clutch adds the front within 0.1 s, and is closed when setting off        | BMW xDrive            |
| `fullyVariable` | No fixed split: the rear always, and the front from nothing to half, whatever is needed | AMG 4MATIC+           |
| `slipDriven`    | Nearly all to the rear until it spins, and less to the front in hard corners            | 1996 GT-R             |
| `launchReady`   | Half to the front for the launch, then mostly rear, with a quicker clutch               | 2010 GT-R             |

The cars are named to give you an idea. opencar has nothing to do with their makers, and the numbers are estimates around what is published. Build your own with `centerDifferential: { type: 'clutch' }` and `drivetrain.centerClutch`. `car.simulation.drivetrain.frontShare` tells how much reaches the front right now.

`engine.position` is `front`, `middle` or `rear`. It sets `chassis.frontWeight` and `chassis.inertiaScale` unless you give them next to it, and decides which crashes reach the engine. The weight depends on the layout, so give that first or in the same config. Cars with the weight at the rear want wider rear tires, as in reality. `brakes.balance` is the share of the brakes at the front, and can be changed while driving.

### Suspension types

```ts
const pickup = new Car({
  suspension: {
    front: { type: 'doubleWishbone' },
    rear: { type: 'leafSpring', springRate: 45_000 },
  },
});
```

| Type                                        | What you feel                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `independent`                               | The default. Each wheel moves on its own                                                    |
| `macPherson`, `doubleWishbone`, `multiLink` | The same with other numbers: how wheels lean and steer as they move, and how the body dives |
| `solidAxle`                                 | A beam joins both wheels. A bump under one tilts the other and tugs the car to the side     |
| `leafSpring`                                | A solid axle on leaf springs, which rub, and twist under power until the axle hops          |

A type is a set of numbers, such as `camberGain` and `rollCenterHeight`. What you write next to it goes first. Arms and joints are not simulated one by one, and not drawn.

### From JSON

```json
{ "$schema": "./node_modules/opencarjs/dist/schema.json", "engine": { "limiterRpm": 8200 } }
```

```ts
import { Car, parseCarConfig } from 'opencarjs';

import json from './my-car.json';

const car = new Car(parseCarConfig(json));
```

The schema gives you completion in the JSON file. `parseCarConfig` checks the data and reports every mistake at once:

```
Invalid car config:
  brakes.front.maxTorqe: unknown option. Did you mean "maxTorque"?
  chassis.mass: must be >= 50 kg, got -5
```

## Engine sound

Engine sound comes from [firing-order](https://github.com/Meenic/firing-order), which simulates cylinders, valves and pressure waves in the pipes. opencar runs it as WebAssembly inside an AudioWorklet. Pick one of 44 engines (`engineModels` lists them) and change its parts:

```ts
const car = new Car({
  audio: {
    engine: {
      model: 'muscle-v8',
      microphone: 'outside', // 'engineBay' or 'cabin'
      overrides: {
        crackle: 0.9,
        rasp: 1.6,
        exhaust: [
          { length: 1.2, diameter: 0.07 },
          { length: 0.5, diameter: 0.15 },
        ],
      },
    },
    transmission: { straightCut: 1, whineVolume: 1 },
  },
});
```

- A six-cylinder uses roughly 15% of one desktop core and a V12 more. For traffic, turn sound on for the nearest cars only. `car.disableAudio()` turns it off again.
- Changing the model or its parts rebuilds the engine, which blocks the main thread for 50 to 250 ms. Volumes and everything else change instantly.
- The engine is loaded only when you call `enableAudio`.
- If your Content-Security-Policy forbids `blob:` scripts, host `opencarjs/worklet.js` and pass `{ workletUrl }`. WebAssembly also needs `'wasm-unsafe-eval'`.

## State and events

`car.state` holds everything that changes in steps: light switches, lit lamps, gear, engine, gearbox, leaks, tires and parts. It has the shape of a [zustand](https://github.com/pmndrs/zustand) store, without needing zustand:

```ts
car.state.getState().lights.headlights; // 'off', 'low' or 'high'
car.state.subscribe(
  (s) => s.lamps.brake,
  (lit) => console.log(lit),
);

// In React, with zustand installed:
const gear = useStore(car.state, (s) => s.gear);
```

Small state machines decide what each command does. `send` is fully typed, and returns whether anything changed:

```ts
car.send('headlights.toggle'); // also next, off, low, high, highBeam
car.send('indicators.left'); // also right, hazard, off. The same side again turns it off
car.send('frontFog.toggle'); // also rearFog and rainLight
```

Brake, reverse and daytime running lights work by themselves. Indicators blink, and cancel after the turn. Everything that happens goes through one place, which updates the state first and then calls listeners in order:

```ts
car.on('blowout', ({ wheel, cause }) => console.log(wheel, cause));
car.onAny(({ name, event }) => log.push(name, event)); // for logs, replays and networking
```

The rain light flashes like on a race car and does not need the headlights. With `lights.rainLight.automatic: true` it also comes on by itself on ground named `wet`.

Headlights are three real spotlights per car. For traffic, set `lights.beams.enabled: false`: the lamps still glow.

## Tires and temperatures

Driving does not damage tires unless you turn it on:

```ts
const car = new Car({ tireDamage: { flatSpots: true, wear: true, blowouts: true } });
car.configure({ tireDamage: { rate: 3 } }); // three times as fast, from now on. 0 stops it
```

- **Flat spots:** a wheel that slides while locked grinds one spot flat. You can see the worn patch on the built-in wheels. The tire then thumps, tugs at `steeringTorque`, rolls less freely and brakes a little worse. ABS prevents most of it.
- **Wear:** tread wears off where tires slide, more on the edge that camber or cornering presses down. On the built-in wheels you see the pattern get shallower until the tire is bald at 0.8, then its cords. Bald tires are a little worse on dry ground and much worse on wet ground, snow and grass: `baldLoss` in `surfaces` says how much.
- **Blowouts:** from overheating, hitting a kerb fast, or wearing through. The car sinks onto the rim and pulls to that side. After about 250 m of driving the torn tire comes off, and the wheel runs on its bare rim with little grip.

```ts
car.wearTires(0.6); // puts used tires on. wearTires(0.8, 2, 3) makes only the rear ones bald
car.simulation.wheels[0].tire.tread; // wear on the inner edge, in the middle and on the outer edge
car.state.getState().baldTires; // [2, 3]
car.on('tireLost', ({ wheel }) => {}); // throw your own sparks: the playground shows how
```

`car.blowTire(0)` bursts a tire even with damage off. `car.repairTires()` fits new ones while you drive, or only some with `car.repairTires(0, 1)`. `car.repair()` mends everything. Limits are in `tires.front.flatSpots`, `tires.front.wear` and `tires.front.blowout`.

Tires trade heat with the air and the road, and grip depends on their temperature:

```ts
car.configure({ simulation: { ambientTemperature: 31, roadTemperature: 48 } });
car.temperatures; // in °C: air, engine, coolant, transmission, and per wheel: road, tires, brakes, brakeLines
```

Ice and snow have their own `temperature`. Give any entry in `surfaces` one.

### Dirt and snow

Loose ground fills the tread: dirt, grass, a little gravel, and snow most of all. In the rain it is mud, and there is more of it. You see it on the built-in wheels, first in the grooves, then all over.

Back on the road it lies between rubber and asphalt and costs up to a fifth of the grip, until it has come off after 50 to 100 m. Spinning wheels throw it off sooner, water washes it off, and snow melts. `TireEffects` draws the tracks and the bits that fly.

```ts
const { amount, of } = car.simulation.wheels[0].tire.coat; // 0.6, 'dirt'

new Car({
  surfaces: { mud: { grip: 0.45, looseness: 0.9, sticks: 1, color: '#4a3826' } }, // your own ground
  tires: { rear: { coat: { gripLoss: 0.3, cleansOver: 150 } } }, // share of the grip, and metres
});
```

`sticks: 0` keeps tires clean. `car.repairTires()` does it once.

The rest of the car heats up too. In normal driving nothing changes, but heat has a price when you overdo it:

| Temperature    | Heated by                           | Cooled by                               | Too hot                                    |
| -------------- | ----------------------------------- | --------------------------------------- | ------------------------------------------ |
| `engine`       | Combustion and friction             | Coolant                                 | Heats the coolant                          |
| `coolant`      | The engine                          | The radiator, once the thermostat opens | Above 115 °C the engine loses torque       |
| `transmission` | What the gearbox loses, and coolant | Air                                     | Above 135 °C the gearbox loses more        |
| `brakeLines`   | The discs, slowly                   | Air                                     | Above 230 °C the fluid boils: a soft pedal |

Cars start warm. For a cold start, which costs some torque until the coolant is warm:

```ts
const car = new Car({
  simulation: { ambientTemperature: -5 },
  engine: { thermal: { initialTemperature: -5 } },
  transmission: { thermal: { initialTemperature: -5 } },
});
```

Every limit is a curve in `engine.thermal`, `transmission.thermal` and `brakes.lines`. Set `enabled: false` in the first two to leave heat out, and `brakes.fade.enabled: false` for brakes that never fade. `car.reset()` brings everything back to its starting temperature. `car.repair()` cools down an engine or gearbox that is hotter than that.

## Leaks, engine, clutch and gearbox damage

Crashes and abuse do not harm the mechanics unless you turn it on:

```ts
const car = new Car({
  mechanicalDamage: { leaks: true, engine: true, gears: true, gearbox: true, clutch: true, differentials: true },
});
car.configure({ mechanicalDamage: { rate: 3 } }); // three times as fast, from now on. 0 stops it
```

- **Leaks:** hits at the nose cost coolant, those under the car engine oil and gearbox fluid, those at a wheel brake fluid, those at the back fuel. Nothing changes until about a quarter is left. Then:
  - without `coolant` the engine overheats,
  - without `engineOil` it loses torque and wears out,
  - without `transmissionFluid` the gearbox wastes power, heats up and breaks gears,
  - without `brakeFluid` only the handbrake works,
  - without `fuel` the engine stops, as soon as the tank is empty.
- **Engine:** heat, missing oil, too many revs (such as shifting down far too early) and hard hits wear it down. A `damaged` engine has less torque. A `seized` one stops until you repair it.
- **Gears:** the gear under load breaks when the gearbox runs hot or dry. A broken gear gives no drive. An automatic gearbox skips it, with a manual one you have to.
- **Gearbox:** crashes, heat, missing fluid and gears that break inside wear it. So do botched shifts: into first at speed, into reverse while rolling, or without the clutch when `autoClutch` is off. A `damaged` one shifts up to five times slower, wastes power and grinds. A `broken` one gives no drive in any gear.
- **Clutch:** slipping heats and wears it, and slipping while hot burns it. Holding full throttle against the brakes takes about half a minute. A `worn` one slips under high torque, and a `burnt` one gives no drive.
- **Differentials:** one wheel that spins for minutes, such as on ice with an `open` one, overheats and breaks it. The axle then gets no drive. With `awd`, the other axle carries on.

Heat counts even with the damage off: a hot clutch slips sooner, and a hot `limitedSlip` differential locks less. Normal driving never gets there.

You can also do all of this yourself, even with the damage off:

```ts
car.leak('coolant'); // also engineOil, transmissionFluid, brakeFluid, fuel
car.damageEngine(0.4); // a share of its health. Without a number it seizes
car.damageGearbox(0.4); // a share of its health. Without a number it breaks
car.breakGear(3); // -1 is reverse
car.wearClutch(0.7); // a share of its life. Without a number it burns through
car.breakDifferential('rear'); // or front, center

car.fluids; // { coolant: 0.62, engineOil: 1, transmissionFluid: 1, brakeFluid: 1, fuel: 1 }
car.state.getState(); // { engineCondition: 'damaged', leaks: { coolant: true, ... }, brokenGears: [3], ... }

car.refill('coolant'); // seals and fills up on the move. Everything without arguments
car.repair(); // mends all of it
```

Limits are in `engine.damage`, `transmission.damage`, `transmission.clutch`, the `thermal` part of each differential, and `mechanicalDamage`.

## Bumpers, mirrors and glass

The body always bends. Turn this on, and parts of it break as well:

```ts
const car = new Car({ bodyDamage: { panels: true, glass: true } });
const loose = new LooseParts(world);
loose.watch(car);
scene.add(car, loose);

// In your loop:
loose.update(deltaSeconds);
```

Hard hits take off bumpers and mirrors. Side and rear windows break out, and the windscreen cracks first. Windows also give way when the body bends around them. `bodyDamage.toughness` says how much it takes.

`LooseParts` lets the pieces fly. Bumpers and mirrors bounce off your world, tumble and slide, and every car that it watches knocks them about. The cars do not feel them. Leave `LooseParts` out, and pieces just disappear. To break something yourself, call `car.breakBodyPart('frontBumper')`, or `car.breakBodyPart('windscreen', 'crack')`. The event `bodyPart` and `car.state.getState().body` tell what is `intact`, `cracked` or `gone`. `car.repair()` puts everything back.

For your own model, name its pieces in `model.bodyParts`, such as `{ frontBumper: bumper, leftWindow: [front, rear] }`. They may be anywhere inside `body`.

## Fuel

The tank stays full unless you turn consumption on:

```ts
const car = new Car({ fuel: { consumption: true, capacity: 60, rate: 1 } });

car.fuel; // { litres: 41.2, capacity: 60, perHour: 9.7, per100km: 7.7 }
car.setFuel(20); // litres, such as for a pit stop
car.refill('fuel'); // full, and seals a leak
car.on('fuelLevel', ({ to }) => console.log(to)); // 'ok', 'low' or 'empty'
```

The engine burns what its power needs, so the default car uses about 8 l/100 km on a country road and 80 l/h flat out. `rate` speeds that up for short races. `chassis.mass` counts a full tank, so the car gets lighter as it empties. Below `fuel.reserve`, hard corners starve the engine for moments. Once the tank is empty it stops, and it starts again when you fill up.

`car.fuel` shows consumption even while it is off.

## Air, wind and rollovers

Drag depends on which way the car points, and much of the downforce is lost once the floor leaves the ground. `car.air` has the forces of the last step: `drag`, `downforceFront`, `downforceRear`, `lift` and `draft`.

Only your game knows where the other cars are, so it tells the car about their draft:

```ts
// 1 right behind another car, 0 in clean air. Stays until you change it.
const gap = 8; // metres to the car in front
car.emit('draft', { strength: Math.max(0, 1 - gap / 30) });
```

A draft takes away drag, and some downforce with it, most of it in front. `aero.draft` says how much. Like everything else it goes through the event spine, so `car.onAny` hears it and `car.state` has it.

Wind works the same way. It changes drag and downforce, pushes the car sideways, and turns its nose away:

```ts
car.emit('wind', { velocity: [8, 0, 0], gusts: 0.3 }); // m/s in world space, where it blows to
```

`gusts` lets its speed come and go by that share. It stays through a `reset`, because it belongs to your world.

- **Blowovers:** over a crest at high speed, air gets under the nose and can throw the car over backwards. `aero.floorArea: 0` rules that out.
- **Rollovers:** sliding broadside on gravel, dirt or grass, the tires dig in and the car can roll. `digIn` in `surfaces` says how much. Sliding sideways into a kerb does the same on any ground.
- **Kerbs:** wheels roll over them, gently when slow and hard when fast, and climbing one takes some speed. The event `kerb` tells which wheel hit one, how fast, and whether from the `front` or the `side`.

```ts
car.on('blowover', ({ speed }) => {});
car.on('rollover', ({ towards, speed }) => {}); // 'left', 'right', 'front' or 'rear'
car.state.subscribe(
  (s) => s.attitude,
  (way) => {},
); // 'upright', 'onSide' or 'onRoof'
car.recover(); // back onto the wheels where it lies, damage and all
```

## Rain

```ts
car.emit('rain', { water: 0.6, puddles: 5 }); // mm on the road, and how much deeper the puddles are
car.on('aquaplaning', ({ axle, speed }) => {}); // 'front' or 'rear' began to float

const { waterDepth, wet } = car.simulation.wheels[0];
wet.floating; // 0 to 1
```

0.3 mm is a wet road, 1 mm heavy rain. Like the wind, it stays through a `reset`, because it belongs to your world. Send it to every car.

- **Grip:** brakes need about 30% more room on wet tarmac. `wetGrip` in `surfaces` says how much is left on each kind of ground: a lot on gravel, less on dirt and grass.
- **Aquaplaning:** tread takes up the first millimetre. On deeper water, new tires begin to float at about 85 km/h, half-worn ones a little sooner, and bald ones at 60. They then neither steer nor brake. `tires.front.water` has the limits, which are fitted to published figures.
- **Drag:** deep water slows the car down. With only two wheels in a puddle it pulls to that side.
- Tires and road cool down, and with `lights.rainLight.automatic: true` the rain light comes on.

Puddles lie where `puddleAt(x, z)` says, from 0 to 1. It repeats every `PUDDLE_TILE` metres, so one small texture of it can draw them anywhere: [`Weather.ts`](examples/playground/Weather.ts) shows how. If your world knows better, set `hit.water` in `raycast`, or `mesh.userData.water` for a `MeshWorld`.

## Parts and scripts

Parts add behaviour, a look, or both. Two come with opencar:

```ts
import { activeAero, Car, popUpLights } from 'opencarjs';

const car = new Car({}, { parts: [activeAero({ raiseSpeed: 22 }), ...popUpLights()] });
car.send('wing.break');
car.state.getState().parts.popUpLeft; // 'down', 'up' or 'broken'
```

The wing rises with speed and stands up as an air brake. Pop-up lights follow the headlight switch. Both break when something hits near them, or when told to, and `car.repair()` mends them.

Write your own with `definePart`:

```ts
import { createMachine, definePart } from 'opencarjs';
import { Vector3 } from 'three';

const nitro = definePart({
  name: 'nitro',
  machine: createMachine('ready', {
    ready: { fire: 'burning', break: 'broken' },
    burning: { stop: 'ready', break: 'broken' },
    broken: { repair: 'ready' },
  }),
  // Optional: a hit this close and this fast sends 'break'.
  breakage: { position: [0, 0.4, -1.6], radius: 0.8, speed: 8 },
  create(car) {
    car.simulation.on('blowout', () => car.send('stop'));
    return {
      step() {
        if (car.state === 'burning') car.applyForce(new Vector3(0, 0, 6000), new Vector3(0, 0.4, 0));
      },
    };
  },
});
```

`create` runs once per car and may return:

- `step(dt)`, called on every physics step. Push the car with `applyForce`.
- `view()`, which returns an `object` to draw on the car, an `update()` for every frame, and a `dispose()`.

Leave out `machine` for a plain script. Read `context.state` when you need it instead of destructuring it, because it changes.

## Your own model

```ts
const car = new Car(config, {
  model: {
    body: gltf.scene, // +Z forward, origin on the ground midway between the axles
    wheels: [fl, fr, rl, rr], // optional; each centred on its own origin, spinning around X. They may be part of body
    calipers: [cfl, cfr, crl, crr], // optional; inside the wheels, but they do not spin
    brakeDiscs: [dfl, dfr, drl, drr], // optional; these glow
    lamps: { tail: [tailL, tailR], brake: [tailL, tailR], left: blinkerL, right: blinkerR }, // optional
  },
});
```

The car moves the wheels to its own hubs, so where they are in the model does not matter. One model serves one car at a time: clone it for more, and look up its lamps, wheels and parts in the clone. `car.dispose()` hands everything back as it was.

The body bends in crashes without any preparation. Set `chassis` and `tires` sizes to match your model. Return `false` from `deformable(mesh)` for parts that should stay rigid.

## Several cars

Cars in a `CarGroup` can hit each other. Update the group instead of its cars:

```ts
import { Car, CarGroup } from 'opencarjs';

const group = new CarGroup([player, rival], { draft: true });

// In your loop:
group.update(deltaSeconds);

player.on('collision', ({ object, speed, first }) => {
  if (first && object === rival) console.log(`Hit at ${speed} m/s`);
});
```

The event comes in every physics step for as long as they touch. `first` marks the start of each contact.

Both cars crumple, and the heavier one pushes the lighter one along. `draft: true` works out who drives in whose draft; leave it off to send it yourself. Add and remove cars at any time, and take a car out before you dispose it. For traffic, set `lights.beams.enabled: false`, which saves three lights per car.

`SimulationGroup` does the same for `CarSimulation`s.

## Controls, camera and effects

All of these are optional, and none of them needs the others.

```ts
const controls = new DriverControls({
  // Changes and adds to the layout in `driverBindings`. `null` takes something away.
  bindings: { reset: { keys: ['KeyR'], pad: ['view'] }, clutch: null },
  onAction: (action) => car.reset(), // 'reset': everything that is not for the car itself
});
controls.paused = true; // while a menu is open
```

- **`DriverControls`** reads the keyboard and controllers: pedals, steering, gears and lights. A controller also shakes with kerbs, crashes, ABS, shifts and sliding tires: `rumble` says how much, from 0 to 1, and is 0.42 unless you change it. For your own controls, `new Rumble().update(car, dt)` does only that. Firefox and some controllers cannot, and then it does nothing.
- **`ChaseCamera`** follows closely, stays above the ground and out of walls. `chase.view++` goes through near, far, bonnet and bumper, or through your own `views`. Crashes shake it and speed widens its view, except for people who ask their system for less motion. `shake` and `widen` decide for everybody.
- **`TireEffects`** draws for as many cars as it watches, with a fixed budget that they share. Ground that you named yourself gets its looks from `surfaces`, as in `new TireEffects({ surfaces: { mud: { cloud: '#6b5138' } } })`. Turn `brightness` down at night. It needs `WebGLRenderer`.

## Multiplayer

Whoever drives a car simulates it, and sends the others 50 to 90 bytes about 20 times a second:

```ts
import { packCar, RemoteCar } from 'opencarjs';

// Where it is driven:
socket.send(packCar(car, performance.now() / 1000));

// Everywhere else:
const remote = new RemoteCar(config); // the same config and parts as over there
scene.add(remote);
socket.binaryType = 'arraybuffer';
socket.onmessage = ({ data }) => remote.receive(data);

// Every frame:
remote.update(dt);
if (remote.silentFor > 5) remote.dispose(); // gone, most likely
```

A `RemoteCar` is a `Car` in every way but driving: it has lamps, sound, state and events, and `TireEffects` can watch it. It plays 0.1 to 0.3 s in the past, just enough for your connection, so late and lost packets do not show. Clocks need not agree. `receive` returns `false` for anything that is not a good packet, and never throws.

In a `CarGroup`, your car can hit it. It does not give way, because its own player decides where it goes. Dents do not travel, but lost bumpers, broken glass and burst tires do. opencar brings no server: any that passes messages on will do, and the [example](examples/multiplayer/main.ts) shows the two lines to change.

## Ghosts

```ts
import { GhostCar, GhostLap, GhostRecorder } from 'opencarjs';

const recorder = new GhostRecorder(car);
recorder.record(dt); // every frame, after car.update
const lap = recorder.finish(); // at the line. The next lap begins at once

const ghost = new GhostCar(lap, config, { opacity: 0.35 });
scene.add(ghost);
ghost.time = secondsSinceTheLine;

localStorage.setItem('lap', JSON.stringify(lap));
const again = GhostLap.from(JSON.parse(localStorage.getItem('lap')!));
```

A minute takes about 20 KB. Ghosts are see-through, cast no shadow, and nothing can hit them. `recorder.back(seconds)` goes along with a `Rewind`.

## Drivers

```ts
import { AutoDriver, Route } from 'opencarjs';

const route = new Route(points, { closed: true, width: 11 }); // down the middle of the road

const racer = new AutoDriver(car, route, { skill: 0.9 });
const traffic = new AutoDriver(van, route, { lane: -2, skill: 0.2, maxSpeed: 14 }); // keeps right
const police = new AutoDriver(cop, player, { gap: 4 }); // goes after a car, or anything with a position

// In your loop, before the cars:
for (const driver of [racer, traffic, police]) driver.update(dt, cars);
```

A driver works the pedals and the wheel, nothing else, so it obeys the same physics as you. It finds a racing line, works out from the config how fast the car can take each bend, and brakes in time. It sees how the road leans, and is faster in banked bends and careful in off-camber ones. In the rain it slows down, puddles included. Given the other cars, it passes them or keeps its distance. It backs out when it is stuck, and puts a car that has rolled over back on its wheels.

`skill` goes from 0, a careful driver on a public road, to 1, who uses nearly everything: the default car laps the demo's track in 102 s with 0 and in 73 s with 1. All options can be changed while driving, `goal` too: `null` parks the car. The same inputs give the same drive. Call `driver.reset()` after you move its car.

Drivers need an automatic gearbox. They do not see walls and other obstacles before they touch them, so keep those off the route.

## Save, load and rewind

```ts
const save = car.save(); // plain data
localStorage.setItem('car', JSON.stringify(save));

car.load(JSON.parse(localStorage.getItem('car')!));
```

A save holds everything about the car: where it is and how fast, dents, wear, heat, fluids, switches and broken parts. With the same config, world and pedals, a loaded car drives on exactly as it would have. It takes about 7 KB as JSON, or about 80 KB once the body is bent.

It does not hold the config. Keep `car.config` along with it if players can tune their car. `load` throws and changes nothing if a save does not fit. Saves may stop working with a new minor version of this library until 1.0.

`Rewind` remembers the last seconds of one or more cars:

```ts
import { Rewind } from 'opencarjs';

const rewind = new Rewind([car], { seconds: 20 });

// In your loop:
if (rewinding && rewind.back(deltaSeconds)) car.render(deltaSeconds);
else {
  car.update(deltaSeconds);
  rewind.record(deltaSeconds);
}
```

For a group, give it all the cars, record after `group.update()`, and call `render` on each car after `back`. It needs about 3 MB per car for 20 seconds. Parts with a memory of their own can take part with `save` and `load`, next to `step`.

## Your own physics world

Anything that can cast a ray can carry the car:

```ts
import type { VehicleWorld } from 'opencarjs';

// Rapier finds nothing before its first step, and the car would fall.
rapierWorld.step();

const world: VehicleWorld = {
  raycast(origin, direction, maxDistance, hit) {
    const result = rapierWorld.castRayAndGetNormal(new RAPIER.Ray(origin, direction), maxDistance, true);
    if (!result) return false;
    hit.distance = result.timeOfImpact;
    hit.normal.copy(result.normal);
    hit.object = result.collider;
    return true;
  },
};
```

To let the car push your bodies, give `hit.body` an object with `velocityAt`, `effectiveMass` and `applyImpulseAt`. The car then pushes as hard as it is pushed, and crumples less on light things. [`RapierWorld.ts`](examples/rapier/RapierWorld.ts) does all of this for Rapier.

Add the optional `mayOverlap` to skip bodywork rays when nothing is near.

## Reference

|                                                                                                                         |                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `car.input`                                                                                                             | `throttle`, `brake`, `steer`, `handbrake`, `clutch`                                                                                                                                                                                                                                                                                                                                    |
| `car.speed`, `rpm`, `gear`                                                                                              | m/s, rpm, and -1 for reverse                                                                                                                                                                                                                                                                                                                                                           |
| `car.simulation.wheels`                                                                                                 | Load, slip, temperatures and more per wheel, front left first                                                                                                                                                                                                                                                                                                                          |
| `car.simulation.steeringTorque`                                                                                         | For force feedback                                                                                                                                                                                                                                                                                                                                                                     |
| `car.on(name, fn)`                                                                                                      | `shift`, `collision`, `stall`, `start`, `repair`, `lights`, `part`, `flatSpot`, `bald`, `blowout`, `tireLost`, `tireRepair`, `leak`, `refill`, `engineDamage`, `fuelLevel`, `bodyPart`, `load`, `gearBreak`, `gearboxDamage`, `clutchDamage`, `differentialBreak`, `kerb`, `draft`, `wind`, `rain`, `aquaplaning`, `blowover`, `rollover`, `attitude`. Returns an unsubscribe function |
| `car.send(command)`, `car.state`                                                                                        | Switches and parts, and the store they live in                                                                                                                                                                                                                                                                                                                                         |
| `car.repairTires(...wheels)`                                                                                            | New tires while driving. All of them without arguments                                                                                                                                                                                                                                                                                                                                 |
| `car.emit('draft', { strength })`                                                                                       | Tells the car about another's draft, 0 to 1                                                                                                                                                                                                                                                                                                                                            |
| `car.emit('wind', { velocity, gusts })`                                                                                 | Tells the car about the wind, in m/s                                                                                                                                                                                                                                                                                                                                                   |
| `car.air`                                                                                                               | Drag, downforce, lift and draft                                                                                                                                                                                                                                                                                                                                                        |
| `car.recover()`                                                                                                         | Back onto the wheels, damage and all                                                                                                                                                                                                                                                                                                                                                   |
| `car.temperatures`                                                                                                      | Air, road, tires, brakes, brake fluid, engine, coolant, gearbox, clutch and differentials in °C                                                                                                                                                                                                                                                                                        |
| `car.fluids`                                                                                                            | What is left of each fluid, from 1 to 0                                                                                                                                                                                                                                                                                                                                                |
| `car.breakBodyPart(part, how)`                                                                                          | A bumper, mirror or window                                                                                                                                                                                                                                                                                                                                                             |
| `car.fuel`, `setFuel(litres)`                                                                                           | What is in the tank and what the engine burns                                                                                                                                                                                                                                                                                                                                          |
| `car.leak(fluid)`, `refill(...fluids)`                                                                                  | Open a leak, or seal and fill up                                                                                                                                                                                                                                                                                                                                                       |
| `car.damageEngine(amount)`, `damageGearbox(amount)`, `breakGear(gear)`, `wearClutch(amount)`, `breakDifferential(name)` | Until `car.repair()`                                                                                                                                                                                                                                                                                                                                                                   |
| `car.wearTires(wear, ...wheels)`                                                                                        | Used tires, 0 (new) to 1 (worn through)                                                                                                                                                                                                                                                                                                                                                |
| `car.blowTire(wheel)`                                                                                                   | 0 to 3, front left first                                                                                                                                                                                                                                                                                                                                                               |
| `car.shiftUp()`, `shiftDown()`                                                                                          | Only with `transmission.mode: 'manual'`. The car then starts in neutral                                                                                                                                                                                                                                                                                                                |
| `car.reset({ position, quaternion, speed })`                                                                            | Move, repair, and optionally start rolling                                                                                                                                                                                                                                                                                                                                             |
| `car.save()`, `load(save)`                                                                                              | Everything about the car as plain data                                                                                                                                                                                                                                                                                                                                                 |
| `car.repair()`, `configure()`, `dispose()`                                                                              |                                                                                                                                                                                                                                                                                                                                                                                        |

Hold the brake at a standstill to reverse. Turn that off with `assists.autoReverse: false`.

`CarSimulation` is the physics alone. It needs no DOM, so it runs in Node or a worker. Given the same inputs and steps, it gives the same result on the same machine.

```ts
import { CarSimulation, FlatWorld, resolveCarConfig } from 'opencarjs';

const simulation = new CarSimulation(resolveCarConfig({ chassis: { mass: 1200 } }), new FlatWorld());
simulation.input.throttle = 1;
for (let i = 0; i < 240; i++) simulation.step(1 / 240);
console.log(simulation.forwardSpeed); // after one second
```

## Performance

In the JavaScript engine of Chrome, on a fast desktop computer, a car takes about 0.6% of one core on a race track, 3% while it crashes, and 6% while it crashes with `feels.crash`. For many cars:

- `simulation: { rate: 120 }` more than halves the cost. `softBody: { enabled: false }` saves another 5 to 20%, for cars that need no dents.
- `lights: { beams: { enabled: false } }` saves three lights per car.
- Turn sound on for the nearest cars only.

## Limits

- Cars only hit each other inside a `CarGroup`, and at least one of the two needs its soft body. Their wheels are not part of the shape others feel.
- Steps up to 8 cm higher than the ground clearance lift the car. Anything higher is a wall.
- Loose bumpers and mirrors do not push cars or each other, and splinters ignore cars.
- The model is meant as a good default, not a replica of any real car. Neither are the physics of a preset.

## Development

Needs [Bun](https://bun.com) 1.5 or later.

The playground drives like Forza Horizon 5: same default keys, and an Xbox One or Elite controller works as soon as you press a button. `Esc` or the Menu button opens the menu, where you can change the car. A parked car keeps running meanwhile, a moving one freezes. `M` or the View button opens a ring of shortcuts, such as repairs and the weather. [`controls.ts`](examples/playground/controls.ts) has the layout, and is yours to copy.

`T` or the d-pad down opens the telemetry: first a panel with one page, then everything the car knows about itself at once. Page Up and Page Down, or the sides of the d-pad, turn the pages. [`readings.ts`](examples/playground/hud/readings.ts) has every value and where it comes from.

`examples/terrain` uses the same gauges, menus and controls: [`Cockpit.ts`](examples/playground/hud/Cockpit.ts) puts them on a page, and the menu offers what the page can do.

In the menu you can switch the weather, race the ghost of your best lap, let the car drive itself, and copy a link that brings others to your exact car.

Its looks are yours to copy, too: [`Picture.ts`](examples/playground/Picture.ts) adds ambient occlusion, reflections on the road, glow and motion blur to any three.js scene, [`Sky.ts`](examples/playground/Sky.ts) draws a photographed sky from 142 KB, and [`Grass.ts`](examples/playground/Grass.ts) grows grass wherever a `VehicleWorld` has some. [`Weather.ts`](examples/playground/Weather.ts) brings clouds, rain and wet roads. On slow machines the demo turns the effects off by itself. They are not part of the package.

```sh
bun install
bun run dev        # playground
bun run test
bun run bench      # what a car costs. Bun is quicker at this than browsers are
bun run build
bun run build:wasm # only after changing native/; needs Zig (pip install ziglang)
```

To put the playground online, import the repository in [Vercel](https://vercel.com/new). [`vercel.json`](vercel.json) has all the settings, and builds with the Bun version from `package.json`.

To release, set the version in `package.json`, add a matching `CHANGELOG.md` entry, merge, and push a tag such as `v0.1.0`. GitHub Actions then checks, publishes to npm through [trusted publishing](https://docs.npmjs.com/trusted-publishers), without any token, and creates the GitHub release.

## Licence

[MIT](LICENSE). Includes firing-order, MIT, © 2026 Meenic: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
