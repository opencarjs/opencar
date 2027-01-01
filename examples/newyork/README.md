# New York

Opencar's taxi in [Slop New York](https://github.com/mrdoob/slop-newyork), a city by [Mr.doob](https://github.com/mrdoob). [Drive it](https://opencarjs.vercel.app/newyork/). It needs WebGPU, so a recent Chrome, Edge or Safari.

[`taxi.ts`](taxi.ts) is all there is to it: a `VehicleWorld` that answers opencar's rays from the city's own walls, kerbs, park and traffic, and a driver that tells the city where its taxi is. The cab itself is the city's model. It bends because opencar bends any mesh.

## The city

`city/` is a copy of commit [`83b9a95`](https://github.com/mrdoob/slop-newyork/tree/83b9a951b2bae0a91cdf8458f0f4e204e22c7b0b) under its own [MIT licence](city/LICENSE), without its tools and tests. Changed for opencar, and marked there with `opencar`:

- `index.html`: the import of `taxi.js`, the title and the credits
- `js/controllers.js`: opencar drives the taxi, in place of `updateCar`
- `js/traffic.js`: cars can be pushed
- `js/audio-system.js`, `js/audio-sources.js`: opencar's engine in the city's mix
- `js/main.js`, `js/interface.js`: one line each, and `F` repairs

Map data: NYC Open Data, MTA, USGS 3D Elevation Program, and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), partly through Overture Maps.
