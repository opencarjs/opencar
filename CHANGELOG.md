# Changelog

## Unreleased

- The spokes of the built-in wheels blur when they turn fast. They used to seem to stand still or roll slowly, which hid wheelspin.

## 0.1.0

First release.

- `Car`: physics, model and sound in one three.js object, with typed config, presets and live retuning.
- Physics: combined-slip tires with heat and wear, suspension with anti-roll bars and bump stops, engine, turbo, clutch, gearbox, differentials, brake heat and fade, ABS, traction and stability control.
- Soft body: crushable bodywork that slows the car as it deforms and bends any mesh, including your own model.
- Sound: 44 engines simulated by [firing-order](https://github.com/Meenic/firing-order), plus gear whine, shifts, tires, wind and impacts.
- Worlds: `FlatWorld`, `MeshWorld` for any static three.js scene, and an interface for everything else.
