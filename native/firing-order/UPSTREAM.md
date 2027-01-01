Copy of https://github.com/Meenic/firing-order
commit dc060b54060f8f32d71622f90b04ef992350fa6d, MIT licensed (see LICENSE), with the changes below.

## Changes

### Top speeds

`vmax` is the road speed at the redline in top gear, and the car tops out a little below it. Four engines missed the top speed they were meant to have. Measured at full throttle in firing-order's own car:

| Engine                | `vmax`     | Top speed before | Top speed after | Meant to be                 |
| --------------------- | ---------- | ---------------- | --------------- | --------------------------- |
| `1.9-tdi`             | 255 -> 210 | 243 km/h         | 200 km/h        | near 200 (its own comment)  |
| `vw-type-1-flat-four` | 132 -> 103 | 130 km/h         | 101 km/h        | near 100 (its own comment)  |
| `porsche-911-gt3-rs`  | 320 -> 306 | 310 km/h         | 296 km/h        | 296, as the real car        |
| `toyota-gr-yaris`     | 285 -> 240 | 273 km/h         | 230 km/h        | 230, as the real car        |

This does not change what opencar plays, because opencar brings its own car and only uses the engine.

### Expansion chamber of two-strokes

`Engine::build()` in `firing-order.cpp` made the second-last exhaust section ring like a muffler shell. On `two-stroke-dirt-bike` that section is the thin stinger, so nothing rang. Two-strokes with five or more sections now use everything between the header and the stinger as one chamber. It rings, but without the damping of muffler packing, because it is bare steel. All other engines sound exactly as before.

### Comment in `yamaha-r1.inc`

Says that the cylinders are listed in firing order, as in every other engine. The numbers are upstream's.

## Updating

Replace `firing-order.cpp`, `engines/` and `LICENSE`, change the commit above, and reapply the changes that upstream does not have yet. Then run `bun run build:wasm`.
