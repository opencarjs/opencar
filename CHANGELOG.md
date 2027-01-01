# Changelog

## Unreleased

- Cars can hit each other: put them in a `CarGroup` and update that. Both crumple, and `draft: true` works out their draft. `hit.body` lets the car push bodies of your own physics engine the same way.
- State and events: `car.state` is a store in the style of zustand, `car.send()` drives typed state machines, and `car.onAny()` hears every event.
- Lights: daytime running lights, low and high beams that light the road, front and rear fog lamps, a flashing rain light, tail, brake and reverse lights, indicators and hazard lights. Your own model can have them too.
- Tire damage, off by default: `tireDamage.flatSpots`, `tireDamage.blowouts`, and a `rate` you can change while driving. Flat spots show on the built-in tires, pulse in `steeringTorque`, and cost some speed and grip. `car.repairTires()` fits new tires on the move, and `car.blowTire(0)` bursts one.
- Tire wear, off by default: `tireDamage.wear` wears the inner edge, the middle and the outer edge of each tread. The built-in tires have a tread pattern that gets shallower until they are bald and their cords show. Bald tires slip on wet ground, snow and grass. `tires.*.wear.rate` now has a default, and does nothing without the switch.
- Burst tires are torn open, come off after a while, and leave the wheel on its bare rim. `car.state` then says `gone`, and the event is `tireLost`.
- Air: drag from every side, downforce that fades when the floor leaves the ground, and draft, which your game sends with `car.emit('draft', { strength })`. Wind and gusts come the same way, with `car.emit('wind', { velocity, gusts })`. Read the forces from `car.air`.
- Blowovers at high speed over crests, and rollovers when sliding broadside on loose ground. `car.state.attitude` and events follow them, and `car.recover()` puts the car back on its wheels.
- Kerbs: wheels roll over the edge instead of jumping onto it, so the hit depends on speed. A car that slides into one sideways is stopped or tripped. The event `kerb` reports both.
- Temperatures: tires now also trade heat with the road (`simulation.roadTemperature`, and `temperature` per surface). Read them all from `car.temperatures`.
- Engine, coolant, gearbox fluid and brake fluid have temperatures too. An overheated engine loses torque, a hot gearbox loses more of it, and boiling brake fluid makes the pedal soft. Cars start warm, so normal driving is unchanged.
- Mechanical damage, off by default: `mechanicalDamage.leaks`, `mechanicalDamage.engine` and `mechanicalDamage.gears`. Crashes make coolant, engine oil, gearbox fluid and brake fluid leak, engines wear out and seize, and gears break. `car.leak()`, `car.damageEngine()` and `car.breakGear()` do it by command, `car.refill()` seals and fills up, and `car.fluids` tells what is left.
- Bumpers and mirrors come off and windows break, with `bodyDamage.panels` and `bodyDamage.glass`, both off by default. `LooseParts` lets the pieces fly, bounce off walls, and be knocked about by cars.
- A damaged engine knocks and misses beats.
- Kerbs up to 8 cm higher than the ground clearance lift the nose, instead of stopping the car like a wall.
- `car.save()` and `car.load()` keep everything about a car as plain data, and `Rewind` plays the last seconds backwards.
- Fuel, with consumption off by default: `fuel.consumption` empties the tank by the power the engine makes, and the car gets lighter. `car.fuel` tells litres and consumption, `car.setFuel()` fills it, and crashes at the back can make it leak.
- Clutch and differentials heat up when they slip. With `mechanicalDamage.clutch` and `mechanicalDamage.differentials`, both off by default, they also wear out, burn and break. `car.wearClutch()` and `car.breakDifferential()` do it by command.
- ABS works on ice and other slippery ground, so the car still steers while braking. Stops on asphalt get a little shorter, those on snow a little longer.
- Parts: add scripts and moving parts with `definePart`. `activeAero()` and `popUpLights()` are included, and break in crashes or by command.
- Handling closer to real cars, checked against magazine tests: ABS stops from 100 km/h are 3 to 5 m shorter, launches are quicker, and the tires answer less sharply and lose grip more gradually under load. New options: `suspension.*.antiPitch` and `steering.casterTrail`.
- In a slide, you can always steer as far into it as the car is going.
- Minutes of full-throttle donuts overheat the engine, which then loses power. `engine.thermal.enabled: false` turns that off.
- `simulation.rate` starts at 80 Hz. Below that, a car on its roof sank into the ground.
- Headlights light the road more evenly, without a white spot right in front of the car. Their settings mean the same as before.
- Collision events say whether they are the `first` of a contact.
- Inputs that are not numbers count as 0, and `reset()` always brings the car back. An empty `MeshWorld` warns you.
- `feels` say how a car plays, whichever car it is: `arcade`, `simcade`, `simulation`, `crash` or `drift`, as in `new Car([presets.muscle, feels.drift])`.
- `car.disableAudio()` turns sound off again.
- `model.calipers` keeps brake calipers of your own model from spinning with the wheels.
- Wheels of your own model keep the size and turn they have in the model, and textures of your own are never disposed.
- `MeshWorld` leaves cars out, so it can read your whole scene.
- Collision listeners are called after the damage is done, so a repair in one of them lasts.
- `car.repair()` now also fits new tires, mends engine and gearbox, and fills up all fluids.
- The spokes of the built-in wheels blur when they turn fast. They used to seem to stand still or roll slowly, which hid wheelspin.

## 0.1.0

First release.

- `Car`: physics, model and sound in one three.js object, with typed config, presets and live retuning.
- Physics: combined-slip tires with heat and wear, suspension with anti-roll bars and bump stops, engine, turbo, clutch, gearbox, differentials, brake heat and fade, ABS, traction and stability control.
- Soft body: crushable bodywork that slows the car as it deforms and bends any mesh, including your own model.
- Sound: 44 engines simulated by [firing-order](https://github.com/Meenic/firing-order), plus gear whine, shifts, tires, wind and impacts.
- Worlds: `FlatWorld`, `MeshWorld` for any static three.js scene, and an interface for everything else.
