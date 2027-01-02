# Changelog

## 0.5.0

Cars drive differently from 0.4.0. If you tuned yours on top of the defaults, drive it again after the update.

### New

- **Controls, camera and effects** are part of the library now, where you had to copy them from the demo: `DriverControls` for keyboard and controllers, with vibration (`Rumble`), `ChaseCamera`, which stays out of walls, and `TireEffects` for skid marks, smoke, dust, spray and sparks of any number of cars.
- **Drivers.** `AutoDriver` races a `Route`, drives in traffic or goes after another car, as well as its `skill` allows. It brakes for bends and for rain, and passes slower cars.
- **Banked and off-camber roads.** `Route` takes a `bank` and a `crown`, and `createRoad` builds the road, with verges that lead down to the ground. Drivers see how any ground leans: they use banked bends and slow down for off-camber ones. The demo's track has one of each.
- **Dirt and snow stick to tires.** The tread fills up on loose ground. Back on the road, tires leave tracks, throw bits and have up to a fifth less grip, until they are clean again after 50 to 100 m. `sticks` and `color` in `surfaces` say how much there is and what it looks like, `tires.front.coat` what it does. The demo's infield has a field of snow.
- **Multiplayer.** `packCar` puts a car into 50 to 90 bytes, and `RemoteCar` shows it elsewhere, smoothly over bad connections. [Try it](https://opencarjs.vercel.app/multiplayer/) with two windows.
- **Ghosts.** `GhostRecorder` records a lap in about 20 KB per minute, and `GhostCar` drives it again.
- **Terrain.** `HeightWorld` drives on a height function or a height map, endless if you like, and `CombinedWorld` puts several worlds together, such as hills and houses.
- **Rain.** `car.emit('rain', { water: 0.6, puddles: 5 })` wets every road, in mm. Brakes need about 30% more room, puddles pull at the steering, and above about 85 km/h tires begin to float on deep water, worn ones sooner. The event is `aquaplaning`. `puddleAt` tells where the puddles are, so that you can draw them in the same places. `tires.*.water` and `surfaces.*.wetGrip` tune it, and `mesh.userData.water` makes a ford.
- **Body styles.** `visuals.body` is `coupe`, `hatchback`, `muscle`, `rally` or `pickup`, and each preset wears its own. There are number plates with your text (`visuals.plate`) and stripes (`visuals.stripes`).
- **A pickup:** `presets.pickup`, with four-wheel drive, leaf springs and an open bed.

### Changed

- **The demo has a new interface.** Menus are grouped, explain every setting, mark what you changed and take it back with one button. All of it works with a controller. Telemetry is on the d-pad, as a panel or with everything at once. The View button, which used to repair the car, opens a ring of shortcuts with the repair on top.
- **The endless hills** have the same interface as the race track, with all cars, rewinding and damage. On the race track, the other cars race from the start. The New York demo is gone.
- `presets.muscle` has a solid rear axle on leaf springs. `suspension: { rear: { type: 'independent' } }` brings the old one back.
- Tires warm up as they roll, to about 40 °C on a country road, where they used to stay near 30. In `feels.simulation` they start cold.
- Every strip of tread grips by itself, so a tire that is bald on one edge has less grip in corners.
- The built-in car is drawn with fewer meshes. Windows and mirrors break where each body has them.
- `engine.position: 'rear'` with front-wheel drive has 41% of the weight at the front instead of 39%, as its gearbox sits there.
- `lateralGrip` of all built-in tires is 2 to 4% lower, which keeps cars at the cornering grip that magazines measure. Lower your own values in the same way.
- `digIn` of dirt, gravel, grass and snow is about a fifth lower. With the right amount of weight moving, cars still roll over at the same speeds. Lower your own values in the same way.
- Driving on meshes takes a quarter to a third less computing time, and `MeshWorld` loads about twice as fast.

### Fixed

- Air and the forces of parts push the whole car. They used to leave out the mass of the wheels and axles, so drag and side winds were 12 to 15% too strong. Most cars are faster at the top: the default car reaches 288 km/h instead of 274.
- `chassis.frontWeight` is the share of the whole car, as in data sheets. Heavy axles used to shift it: `presets.muscle` had 52% of its weight at the front instead of 55%, and now pushes a little more in corners. A share that is less than what the wheels and beam of an axle weigh is an error.
- Braking and corners move as much weight from wheel to wheel as `chassis.mass` and `chassis.centerOfMassHeight` say. It was up to 18% too little, so cars dive and lean a bit more.
- Cars that lean or dive get all of the force of their tires. Up to 9% of it went missing in corners and 2% while braking.
- Crashes count the whole car, with its wheels. It used to hit as if it were 10 to 13% lighter, so dents are about a tenth deeper, and `impulse` in the `collision` event is larger.
- A car continues from a save at exactly the same place, where the last digit could differ.
- A perfectly level car could miss the ground of a `MeshWorld` at single places.
- Bent metal that hangs down touches the ground of a `MeshWorld`, too.

Saves from 0.2.0 to 0.4.0 still load.

## 0.4.0

Cars drive differently from 0.3.0. If you tuned yours on top of the defaults, drive it again after the update.

### Changed

- **Cars are calmer to drive,** above all with a thumb stick. At high speed the wheels turn less far, the default car has more grip at the rear, and stability control is on by default, except in `presets.rally`, `feels.simulation` and `feels.drift`. A quick flick left and right at 144 km/h used to spin the default car. `assists.stabilityControl: false` turns it off.
- **Cars answer sooner.** At 100 km/h the default car turns 84 ms after the stick moves, where it took 134. Its tires bite earlier, and cars turn more willingly than a box of their size (`chassis.inertiaScale`).
- **Traction control knows about cornering.** It leaves each tire only the grip that the corner does not need. Full throttle in a corner used to push the default car 16 degrees sideways, now at most 6. The default rear differential locks less, too.
- Road tires have full grip from 50 °C instead of 85. They used to get colder and lose grip in normal driving.
- The body sits firmly on its wheels. Treads are drawn at most 2 cm aside in corners instead of 4.5, and the three road cars have stiffer anti-roll bars, so they lean less.

### New

- **All-wheel drive systems:** `awdSystems` has six to layer over any car, from a mechanical center differential to clutches that a computer opens and closes (`centerDifferential.type: 'clutch'`, `drivetrain.centerClutch`). `drivetrain.frontShare` tells how much torque reaches the front.
- **Suspension types:** `suspension.front.type` and `suspension.rear.type` take `macPherson`, `doubleWishbone`, `multiLink`, `solidAxle` or `leafSpring`. The last two join both wheels with a beam. More options: `bumpSteer`, `beamMass`, `springSpacing`, `springFriction` and `windUp`.
- **Engine position:** `engine.position` is `front`, `middle` or `rear`, and sets weight distribution and inertia.
- **Brake balance:** `brakes.balance` is the share at the front.
- `steering.curve` bends the input, for thumb sticks. `steering.response` says how fast the wheels turn, against speed.

### Fixed

- Stability control waits while the handbrake is on, and knows how slippery the ground is. It used to spin cars on snow, grass and gravel.
- A locking center differential no longer works against the car when front and rear tires differ in size.

Saves from 0.2.0 and 0.3.0 still load.

## 0.3.0

### New

- **Gearboxes wear out and break** with `mechanicalDamage.gearbox`, off by default. Crashes, heat, missing fluid and botched shifts harm the gearbox as a whole. A `damaged` one shifts slowly, wastes power and grinds, a `broken` one gives no drive. `car.state` has `gearboxCondition`, the event is `gearboxDamage`, and `car.damageGearbox()` does it by command. `feels.simulation` and `feels.crash` turn it on.
- Broken gears and botched shifts can be heard.

### Fixed

- **ABS works backwards, too.** It used to take the brakes away after reversing under power, which made the way to a stop more than half as long again.
- Calipers of a scaled model sit in the right place, and `car.dispose()` puts the body back under its parent.
- Cancelling the signal of `enableAudio` after the sound has loaded does nothing. It used to leave an engine running that nothing could stop.
- A car that leaves its `CarGroup` in the middle of a step loses its draft.
- Loose parts ride on lifts, fall with `simulation.gravity`, and work far below zero.
- Engines that rev lower than `transmission.launchRpm` close their clutch.

Saves from 0.2.0 still load.

## 0.2.0

Try it at [opencarjs.vercel.app](https://opencarjs.vercel.app), or copy from the [examples](https://github.com/opencarjs/opencar#examples).

### Changed for everyone

- **Handling** is closer to real cars, checked against magazine tests. ABS stops from 100 km/h are 3 to 5 m shorter on asphalt and a little longer on snow, launches are quicker, and tires lose grip more gradually. ABS also works on ice now, so the car still steers while braking.
- **Countersteer:** in a slide you can always steer as far into it as the car is going.
- **Heat:** tires trade heat with the road. Engine, coolant, gearbox and brake fluid have temperatures too. Cars start warm, so normal driving feels the same, but minutes of full-throttle donuts overheat the engine, which then loses power. `engine.thermal.enabled: false` turns that off.
- **Kerbs:** wheels roll over the edge instead of jumping onto it, so the hit depends on speed. Tall kerbs lift the nose instead of stopping the car like a wall.
- **`simulation.rate`** starts at 80 Hz. Below that, a car on its roof sank into the ground.
- **`MeshWorld`** leaves cars out, so it can read your whole scene.
- **Collision listeners** are called after the damage is done, so a repair in one of them lasts. The event's new `first` marks the start of each contact, for counting crashes and playing sounds.
- **Inputs** that are not numbers count as 0, and `reset()` always brings the car back. One bad reading from a controller used to break the car for good.
- The spokes of the built-in wheels blur when they turn fast. They used to seem to stand still or roll slowly.

### New

- **Feels.** `feels` say how a car plays, whichever car it is: `arcade`, `simcade`, `simulation`, `crash` or `drift`, as in `new Car([presets.muscle, feels.drift])`.
- **Cars hit each other.** Put them in a `CarGroup` and update that. Both crumple, and `draft: true` works out their draft. `hit.body` lets the car push bodies of your own physics engine in the same way.
- **State and events.** `car.state` is a store in the style of zustand, `car.send()` drives typed state machines, and `car.onAny()` hears every event.
- **Lights.** Daytime running lights, low and high beams that light the road, fog lamps, a rain light, tail, brake and reverse lights, indicators and hazard lights. Your own model can have them too.
- **Air.** Drag from every side, downforce that fades when the floor leaves the ground, draft, wind and gusts. Cars can blow over at high speed over crests and roll over when they slide broadside. `car.recover()` puts them back on their wheels.
- **Save, load and rewind.** `car.save()` and `car.load()` keep everything about a car as plain data, and `Rewind` plays the last seconds backwards.
- **Parts.** Add scripts and moving parts with `definePart`. `activeAero()` and `popUpLights()` are included, and break in crashes or by command.
- **Your own models** can have lamps, calipers that do not spin, bumpers and mirrors that come off, and glass that breaks. Wheels keep the size they have in the model.
- **Sound.** A damaged engine knocks and misses beats. `car.disableAudio()` turns sound off again.

### Damage and wear, all off until you ask for it

- **Tires:** `tireDamage.flatSpots`, `tireDamage.blowouts` and `tireDamage.wear`, with a `rate` you can change while driving. Flat spots and worn treads can be seen and felt. Burst tires tear open and come off.
- **Bodywork:** `bodyDamage.panels` and `bodyDamage.glass`. `LooseParts` lets the pieces fly, bounce off walls, and be knocked about by cars.
- **Mechanics:** `mechanicalDamage.leaks`, `engine`, `gears`, `clutch` and `differentials`.
- **Fuel:** `fuel.consumption` empties the tank by the power the engine makes, and the car gets lighter.
- `car.repair()` mends all of it, and `car.repairTires()` just the tires.

## 0.1.0

First release.

- `Car`: physics, model and sound in one three.js object, with typed config, presets and live retuning.
- Physics: combined-slip tires with heat and wear, suspension with anti-roll bars and bump stops, engine, turbo, clutch, gearbox, differentials, brake heat and fade, ABS, traction and stability control.
- Soft body: crushable bodywork that slows the car as it deforms and bends any mesh, including your own model.
- Sound: 44 engines simulated by [firing-order](https://github.com/Meenic/firing-order), plus gear whine, shifts, tires, wind and impacts.
- Worlds: `FlatWorld`, `MeshWorld` for any static three.js scene, and an interface for everything else.
