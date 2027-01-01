# Changelog

## Unreleased

- State and events: `car.state` is a store in the style of zustand, `car.send()` drives typed state machines, and `car.onAny()` hears every event.
- Lights: daytime running lights, low and high beams that light the road, front and rear fog lamps, a flashing rain light, tail, brake and reverse lights, indicators and hazard lights. Your own model can have them too.
- Tires: flat spots from locked wheels, and blowouts from heat, kerbs, wear or `car.blowTire(0)`. Blowouts are on by default. Turn them off with `tires.front.blowout.enabled` and the same for `rear`.
- Parts: add scripts and moving parts with `definePart`. `activeAero()` and `popUpLights()` are included, and break in crashes or by command.
- `car.repair()` now also fits new tires.
- The spokes of the built-in wheels blur when they turn fast. They used to seem to stand still or roll slowly, which hid wheelspin.

## 0.1.0

First release.

- `Car`: physics, model and sound in one three.js object, with typed config, presets and live retuning.
- Physics: combined-slip tires with heat and wear, suspension with anti-roll bars and bump stops, engine, turbo, clutch, gearbox, differentials, brake heat and fade, ABS, traction and stability control.
- Soft body: crushable bodywork that slows the car as it deforms and bends any mesh, including your own model.
- Sound: 44 engines simulated by [firing-order](https://github.com/Meenic/firing-order), plus gear whine, shifts, tires, wind and impacts.
- Worlds: `FlatWorld`, `MeshWorld` for any static three.js scene, and an interface for everything else.
