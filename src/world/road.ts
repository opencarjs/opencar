import { BufferGeometry, Float32BufferAttribute, Group, type Material, Mesh, MeshStandardMaterial } from 'three';

import type { Route } from '../drive/Route.js';
import { lerp, smoothstep } from '../physics/math.js';

export interface RoadOptions {
  /**
   * Width in metres of the strip on both sides that leads from the edge of a road that leans to the height of the
   * points you gave. Defaults to 0, which leaves it out. In tight bends it is narrower on the inside.
   */
  readonly verge?: number;
  /** Names of what they are made of, from `config.surfaces`. Default to `'asphalt'` and `'grass'`. */
  readonly surface?: string;
  readonly vergeSurface?: string;
  /** Textures repeat once per metre, across and along the road. */
  readonly material?: Material;
  readonly vergeMaterial?: Material;
}

/** Strips that make up the road and each verge, side by side. */
const ROAD_STRIPS = 8,
  VERGE_STRIPS = 5;

/**
 * A road along a route, as wide and banked as that says. Cars drive on exactly what you see:
 *
 * ```ts
 * const route = new Route(points, { width: 10, bank: [0, 0, 12, 12, 0], crown: 1.5, pivot: 'lowerEdge' });
 * const road = createRoad(route, { verge: 6 });
 * scene.add(road);
 * const car = new Car(presets.gt, { world: new MeshWorld(road) });
 * ```
 *
 * It is a group with the meshes `road` and `verge`. Dispose of their geometries when you take it away.
 */
export function createRoad(
  route: Route,
  { verge = 0, surface = 'asphalt', vergeSurface = 'grass', material, vergeMaterial }: RoadOptions = {},
): Group {
  const group = new Group();
  const add = (name: string, geometry: BufferGeometry, look: Material, made: string): void => {
    const mesh = new Mesh(geometry, look);
    mesh.name = name;
    mesh.userData['surface'] = made;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const asphalt = [
    loft(route, ROAD_STRIPS, (i, t) => {
      const left = (0.5 - t) * route.widths[i]!;
      return [left, route.rise(i, left)];
    }),
  ];
  add('road', joined(asphalt), material ?? new MeshStandardMaterial({ color: '#4a4c50', roughness: 0.95 }), surface);
  if (verge > 0) {
    const sides = ([1, -1] as const).map((side) =>
      loft(route, VERGE_STRIPS, (i, t) => {
        const edge = route.widths[i]! / 2,
          // Further in than the middle of the bend, it would fold over.
          inside = route.curvature[i]! * side > 0 ? 0.9 / Math.abs(route.curvature[i]!) - edge : Infinity,
          out = Math.max(0.05, Math.min(verge, inside)) * (side > 0 ? 1 - t : t),
          left = side * (edge + out);
        return [left, lerp(route.rise(i, side * edge), -route.lifts[i]!, smoothstep(0, verge, out))];
      }),
    );
    add(
      'verge',
      joined(sides),
      vergeMaterial ?? new MeshStandardMaterial({ color: '#57743a', roughness: 1 }),
      vergeSurface,
    );
  }
  return group;
}

interface Strip {
  readonly position: readonly number[];
  readonly uv: readonly number[];
  readonly index: readonly number[];
}

/** Pulls a cross-section along the route. `at` gives its points from left to right, as metres to the left and height. */
function loft(
  route: Route,
  strips: number,
  at: (i: number, t: number) => readonly [left: number, height: number],
): Strip {
  const position: number[] = [],
    uv: number[] = [],
    index: number[] = [],
    count = route.closed ? route.points.length + 1 : route.points.length;
  for (let k = 0; k < count; k++) {
    const i = route.index(k),
      { x, y, z } = route.points[i]!,
      { x: lx, z: lz } = route.lefts[i]!;
    for (let j = 0; j <= strips; j++) {
      const [left, height] = at(i, j / strips);
      position.push(x + lx * left, y + height, z + lz * left);
      uv.push(-left, k * route.spacing);
      if (k + 1 === count || j === strips) continue;
      const a = k * (strips + 1) + j,
        b = a + strips + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  return { position, uv, index };
}

function joined(strips: readonly Strip[]): BufferGeometry {
  const geometry = new BufferGeometry(),
    index: number[] = [];
  let before = 0;
  for (const strip of strips) {
    for (const i of strip.index) index.push(i + before);
    before += strip.position.length / 3;
  }
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      strips.flatMap((s) => s.position),
      3,
    ),
  );
  geometry.setAttribute(
    'uv',
    new Float32BufferAttribute(
      strips.flatMap((s) => s.uv),
      2,
    ),
  );
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
