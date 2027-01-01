import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { noise3, smoothstep } from '../../src/physics/math.js';
import { ACCESS, type Circuit, INFIELD, LAND, ROAD, SHOULDER } from './circuit.js';
import { mirrors } from './Picture.js';

/** The same landscape on every visit. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

function paint(size: number, draw: (c: CanvasRenderingContext2D, random: () => number) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, createRandom(11));
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
/** Scatters small strokes that go on across the edges of the picture, so that it repeats without a seam. */
function speckle(
  c: CanvasRenderingContext2D,
  random: () => number,
  count: number,
  color: () => string,
  width: number,
  height: number,
): void {
  const size = c.canvas.width;
  for (let i = 0; i < count; i++) {
    c.fillStyle = color();
    const x = random() * size,
      y = random() * size;
    for (const dx of [0, -size]) for (const dy of [0, -size]) c.fillRect(x + dx, y + dy, width, height);
  }
}
/** Stones of all greys in dark binder, round and fine enough that no single one catches the eye. */
const tarmac = (): CanvasTexture =>
  paint(1024, (c, random) => {
    c.fillStyle = '#7a7772';
    c.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 60_000; i++) {
      const v = 70 + random() ** 1.5 * 120,
        x = random() * 1024,
        y = random() * 1024,
        r = 0.7 + random() * 1.5;
      c.fillStyle = `rgba(${v},${v * 0.99},${v * 0.97},0.38)`;
      for (const dx of [0, -1024])
        for (const dy of [0, -1024]) {
          if (dx + x < -4 || dy + y < -4) continue;
          c.beginPath();
          c.ellipse(x + dx, y + dy, r, r * (0.6 + 0.4 * random()), random() * 3, 0, 7);
          c.fill();
        }
    }
  });
const grass = (): CanvasTexture =>
  paint(512, (c, random) => {
    c.fillStyle = '#7f9a55';
    c.fillRect(0, 0, 512, 512);
    speckle(
      c,
      random,
      26_000,
      () => `hsla(${72 + random() * 26},${30 + random() * 24}%,${30 + random() * 26}%,0.42)`,
      1.4,
      4.5,
    );
  });
const gravel = (): CanvasTexture =>
  paint(256, (c, random) => {
    c.fillStyle = '#b3a283';
    c.fillRect(0, 0, 256, 256);
    speckle(
      c,
      random,
      9000,
      () => `hsla(${34 + random() * 10},${14 + random() * 16}%,${40 + random() * 40}%,0.6)`,
      2.2,
      2,
    );
  });

/** A strip along the road. `across` lists its cross-section from left to right, as distance to the left and height. */
function loft(
  circuit: Circuit,
  from: number,
  to: number,
  across: (i: number, t: number) => readonly (readonly [left: number, height: number])[],
  texel: number,
): BufferGeometry {
  const position: number[] = [],
    uv: number[] = [],
    index: number[] = [],
    p = new Vector3();
  const rows = to - from;
  let width = 0;
  for (let k = 0; k <= rows; k++) {
    const profile = across(from + k, k / rows);
    width = profile.length;
    for (const [left, height] of profile) {
      circuit.place(from + k, left, p);
      position.push(p.x, p.y + height, p.z);
      uv.push(left / texel, (k * circuit.spacing) / texel);
    }
  }
  for (let k = 0; k < rows; k++)
    for (let j = 0; j + 1 < width; j++) {
      const a = k * width + j,
        b = a + width;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Colour of the grass. `patch` is about -0.7 to 0.7, from dry to lush. */
const meadow = (color: Color, patch: number): Color =>
  color.setHSL(0.205 + 0.03 * patch, 0.27 + 0.08 * patch, 0.42 - 0.05 * patch).multiplyScalar(1.2);

interface Bend {
  readonly from: number;
  readonly to: number;
  /** 1 turns left, -1 right. */
  readonly side: 1 | -1;
  readonly radius: number;
}
function bendsOf(circuit: Circuit, radius: number): Bend[] {
  const bends: Bend[] = [],
    n = circuit.points.length;
  let start = -1;
  // Starts on the long straight, so no bend is cut in two.
  for (let i = 30; i <= n + 30; i++) {
    const { curvature } = circuit.point(i),
      bends1 = Math.abs(curvature) > 1 / radius && i < n + 30;
    if (bends1 && start < 0) start = i;
    else if (start >= 0 && (!bends1 || Math.sign(curvature) !== Math.sign(circuit.point(start).curvature))) {
      let tightest = 0;
      for (let k = start; k < i; k++) tightest = Math.max(tightest, Math.abs(circuit.point(k).curvature));
      if (i - start > 3)
        bends.push({ from: start, to: i, side: circuit.point(start).curvature > 0 ? 1 : -1, radius: 1 / tightest });
      start = bends1 ? i : -1;
    }
  }
  return bends;
}

/** The race track, hills, trees and everything beside the road. Meshes name their surface for `MeshWorld`. */
export function createScenery(circuit: Circuit): Group {
  const scenery = new Group(),
    random = createRandom(3);
  const add = (
    geometry: BufferGeometry,
    material: Material | Material[],
    surface: string,
    options: { shadow?: boolean; map?: string; solid?: boolean } = {},
  ): Mesh => {
    const mesh = new Mesh(geometry, material);
    Object.assign(mesh.userData, { surface, map: options.map ?? 'none', solid: options.solid ?? true });
    mesh.receiveShadow = true;
    mesh.castShadow = options.shadow ?? false;
    scenery.add(mesh);
    return mesh;
  };
  const n = circuit.points.length,
    grassMap = grass(),
    stones = tarmac();
  const standard = (color: string, roughness = 0.9): MeshStandardMaterial =>
    new MeshStandardMaterial({ color, roughness });

  // Land, in squares of 5 m. The infield has a floor of its own.
  const cells = 208,
    size = (2 * LAND) / cells;
  const land: number[] = [],
    tint: number[] = [],
    landUv: number[] = [],
    faces: number[] = [];
  const shade = new Color();
  for (let j = 0; j <= cells; j++)
    for (let i = 0; i <= cells; i++) {
      const x = -LAND + i * size,
        z = -LAND + j * size;
      land.push(x, circuit.ground(x, z), z);
      landUv.push(x / 7, z / 7);
      const patch = noise3(x / 46, 1.5, z / 46) * 0.5 + noise3(x / 13, 4.5, z / 13) * 0.28;
      // Patches fade out towards the road, where the verge has one colour.
      const near = circuit.nearest(x, z, 30),
        plain = near ? smoothstep(10, 28, near.distance) : 1;
      meadow(shade, patch * plain);
      tint.push(shade.r, shade.g, shade.b);
      if (i === cells || j === cells) continue;
      const a = j * (cells + 1) + i,
        b = a + cells + 1;
      const inside = x > INFIELD.x0 && x + size < INFIELD.x1 && z > INFIELD.z0 && z + size < INFIELD.z1;
      if (!inside) faces.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const ground = new BufferGeometry();
  ground.setAttribute('position', new Float32BufferAttribute(land, 3));
  ground.setAttribute('color', new Float32BufferAttribute(tint, 3));
  ground.setAttribute('uv', new Float32BufferAttribute(landUv, 2));
  ground.setIndex(faces);
  ground.computeVertexNormals();
  add(ground, new MeshStandardMaterial({ map: grassMap, vertexColors: true, roughness: 1 }), 'grass');

  // The road, its edge lines, and a strip of grass that hides the step down to the land.
  const road = add(
    loft(circuit, 0, n, () => [4, 2, 0, -2, -4].map((k) => [(k / 4) * ROAD, 0] as const), 3.5),
    new MeshStandardMaterial({ map: stones, color: '#9b9a98', roughness: 0.96, envMapIntensity: 0.55 }),
    'asphalt',
    { map: 'road' },
  );
  road.name = 'road';
  // Patches of older and newer tarmac, and darker where everybody drives.
  mirrors(
    road.material as Material,
    'shine * (0.3 + 0.5 * smoothstep(0.5, 0.8, hills(at.xz * 0.13)))',
    '(0.86 + 0.2 * hills(at.xz * 0.11) + 0.08 * hills(at.xz * 0.9)) * (1.0 - 0.13 * smoothstep(3.6, 1.2, abs(vMapUv.x * 3.5)))',
  );
  const white = new MeshStandardMaterial({
    color: '#f1f1ec',
    roughness: 0.75,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const verge = new MeshStandardMaterial({ map: grassMap, color: meadow(new Color(), 0), roughness: 1 });
  for (const side of [1, -1] as const) {
    const strip = (...profile: (readonly [number, number])[]): readonly (readonly [number, number])[] => {
      const turned = profile.map(([left, height]) => [left * side, height] as const);
      return side > 0 ? turned.toReversed() : turned;
    };
    add(
      loft(circuit, 0, n, () => strip([ROAD - 0.32, 0.006], [ROAD - 0.17, 0.006]), 1),
      white,
      'asphalt',
      { solid: false },
    );
    add(
      loft(circuit, 0, n, () => strip([ROAD, -0.004], [ROAD + 3, -0.05], [ROAD + 7, -0.24]), 7),
      verge,
      'grass',
    );
  }

  add(
    new PlaneGeometry(ACCESS.to - ACCESS.from, ACCESS.half * 2)
      .rotateX(-Math.PI / 2)
      .translate((ACCESS.from + ACCESS.to) / 2, -0.012, ACCESS.z),
    new MeshStandardMaterial({ map: stones, color: '#9b9a98', roughness: 0.96, envMapIntensity: 0.55 }),
    'asphalt',
    { map: 'access' },
  );

  // Kerbs: inside each bend, and outside where cars run wide on the way out.
  const red: BufferGeometry[] = [],
    pale: BufferGeometry[] = [];
  const kerb = (from: number, to: number, side: 1 | -1): void => {
    for (let i = from; i < to; i++) {
      const rise = (k: number): number => 0.055 * smoothstep(0, 3, Math.min(k - from, to - k));
      const stripe = loft(
        circuit,
        i,
        i + 1,
        (k) => {
          const h = rise(k);
          const profile = [
            [ROAD - 0.05, 0.002],
            [ROAD + 0.3, h * 0.8],
            [ROAD + 0.9, h],
            [ROAD + 1.25, -0.06],
          ].map(([left, height]) => [left! * side, height!] as const);
          return side > 0 ? profile.toReversed() : profile;
        },
        2,
      );
      (i % 2 === 0 ? red : pale).push(stripe);
    }
  };
  const bends = bendsOf(circuit, 130);
  for (const { from, to, side } of bends) {
    kerb(from + 1, to - 1, side);
    const middle = Math.round((from + to) / 2);
    kerb(middle + 2, to + 4, side > 0 ? -1 : 1);
  }
  add(mergeGeometries(red), standard('#c3322b', 0.7), 'concrete');
  add(mergeGeometries(pale), standard('#eceae4', 0.7), 'concrete');

  // Gravel where cars would leave the road.
  const traps = bends
    .filter((b) => b.radius < 62 && b.to - b.from > 7)
    .map(({ from, to, side }) => {
      const out = side > 0 ? -1 : 1,
        start = Math.round(from + (to - from) * 0.25),
        end = to + 8;
      return loft(
        circuit,
        start,
        end,
        (_, t) => {
          const wide = Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 0.6;
          const profile = [
            [ROAD + 2.2, -0.045],
            [ROAD + 2.2 + 5 * wide, -0.06],
            [ROAD + 2.2 + 11 * wide, -0.06],
          ].map(([left, height]) => [left! * out, height!] as const);
          return out > 0 ? profile.toReversed() : profile;
        },
        3,
      );
    });
  if (traps.length > 0)
    add(
      mergeGeometries(traps),
      new MeshStandardMaterial({
        map: gravel(),
        roughness: 1,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      'gravel',
    );

  // Barriers on both sides, except where another part of the road comes close.
  const rails: BufferGeometry[] = [],
    posts: Matrix4[] = [];
  for (const side of [1, -1] as const) {
    const left = side * (SHOULDER - 1.5);
    const free = (i: number): boolean => {
      const p = circuit.place(i, left);
      // The way into the infield.
      if (side > 0 && p.x < ACCESS.to && Math.abs(p.z - ACCESS.z) < ACCESS.half + 4) return false;
      const near = circuit.nearest(p.x, p.z, 40);
      return near !== null && near.distance > SHOULDER - 3.5;
    };
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const open = i < n && free(i);
      if (open && start < 0) start = i;
      if ((open && i < n) || start < 0) continue;
      if (i - start > 4)
        rails.push(
          loft(
            circuit,
            start,
            i - 1,
            () => {
              const t = 0.05;
              const profile = [
                [left + t, 0.3],
                [left + t, 0.95],
                [left - t, 0.95],
                [left - t, 0.3],
              ] as const;
              return profile;
            },
            3,
          ),
        );
      start = -1;
    }
    for (let i = 0; i < n; i++)
      if (free(i)) posts.push(new Matrix4().setPosition(circuit.place(i, left).add(new Vector3(0, 0.35, 0))));
  }
  const steel = new MeshStandardMaterial({ color: '#c3c8cb', roughness: 0.42, metalness: 0.65, side: 2 });
  add(mergeGeometries(rails), steel, 'concrete', { shadow: true });
  const post = new InstancedMesh(new BoxGeometry(0.1, 1.2, 0.1), standard('#7d8488'), posts.length);
  posts.forEach((m, i) => post.setMatrixAt(i, m));
  Object.assign(post.userData, { map: 'none', solid: false });
  scenery.add(post);

  scenery.add(createTrees(circuit, random), createPits(circuit), createMountains());
  return scenery;
}

/** Firs and round trees, denser in some places. Their trunks are solid. */
function createTrees(circuit: Circuit, random: () => number): Group {
  const forest = new Group();
  const firs: Matrix4[] = [],
    rounds: Matrix4[] = [],
    up = new Vector3(0, 1, 0);
  for (let tries = 0; tries < 9000 && firs.length + rounds.length < 2600; tries++) {
    const x = (random() * 2 - 1) * (LAND - 8),
      z = (random() * 2 - 1) * (LAND - 8);
    const far = Math.hypot(x, z),
      wood = noise3(x / 85, 9.5, z / 85) + 0.55 * smoothstep(250, 430, far);
    if (wood < random() * 0.55 - 0.02) continue;
    if (x > INFIELD.x0 - 14 && x < INFIELD.x1 + 14 && z > INFIELD.z0 - 14 && z < INFIELD.z1 + 14) continue;
    if (circuit.nearest(x, z, 29)) continue;
    // Room for the grandstand and the pits.
    if (x < -150 && x > -215 && z > -130 && z < 110) continue;
    const scale = 0.75 + random() * 0.75,
      place = new Matrix4().compose(
        new Vector3(x, circuit.ground(x, z) - 0.2, z),
        new Quaternion().setFromAxisAngle(up, random() * 6.3),
        new Vector3(scale, scale * (0.9 + random() * 0.35), scale),
      );
    (noise3(x / 120, 2.5, z / 120) + random() * 0.5 > 0.18 ? rounds : firs).push(place);
  }
  const grow = (
    geometry: BufferGeometry,
    places: readonly Matrix4[],
    colors: readonly string[] | null,
    color: string,
    solid: boolean,
  ): void => {
    const mesh = new InstancedMesh(
      geometry,
      new MeshStandardMaterial({ color, roughness: 1, flatShading: !solid }),
      places.length,
    );
    const shade = new Color();
    places.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      if (colors)
        mesh.setColorAt(
          i,
          shade.set(colors[Math.floor(random() * colors.length)]!).multiplyScalar(0.8 + random() * 0.4),
        );
    });
    Object.assign(mesh.userData, { surface: 'concrete', map: 'none', solid });
    mesh.castShadow = true;
    forest.add(mesh);
  };
  const cone = (radius: number, height: number, y: number): BufferGeometry =>
    new ConeGeometry(radius, height, 7).translate(0, y, 0).toNonIndexed();
  const fir = mergeGeometries([cone(2.1, 3.4, 3), cone(1.65, 3, 4.9), cone(1.1, 2.6, 6.7)]);
  const ball = (radius: number, x: number, y: number, z: number): BufferGeometry => {
    const g = new IcosahedronGeometry(radius, 1);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const k = 1 + 0.22 * noise3(p.getX(i) * 1.1 + x, p.getY(i) * 1.1, p.getZ(i) * 1.1 + z);
      p.setXYZ(i, p.getX(i) * k + x, p.getY(i) * k * 0.9 + y, p.getZ(i) * k + z);
    }
    return g;
  };
  const crown = mergeGeometries([ball(1.9, 0, 4.4, 0), ball(1.35, 1.1, 3.6, 0.5), ball(1.3, -0.9, 3.8, -0.8)]);
  crown.computeVertexNormals();
  const trunk = (radius: number, height: number): BufferGeometry =>
    new CylinderGeometry(radius * 0.7, radius, height, 6, 1, true).translate(0, height / 2, 0);
  grow(trunk(0.24, 2.2), firs, null, '#5b4634', true);
  grow(fir, firs, ['#3d5c38', '#466840', '#35553a', '#4d6b3c'], '#ffffff', false);
  grow(trunk(0.22, 3), rounds, null, '#6b5440', true);
  grow(crown, rounds, ['#6d8c3f', '#7c9a48', '#5f8040', '#94a04c'], '#ffffff', false);
  return forest;
}

function banner(text: string, back: string, front: string, width: number, height: number): MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((256 * width) / height);
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  c.fillStyle = back;
  c.fillRect(0, 0, canvas.width, 256);
  c.fillStyle = front;
  c.font = 'italic 800 170px "Barlow Condensed", "Arial Narrow", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, canvas.width / 2, 138);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  return new MeshStandardMaterial({ map, roughness: 0.7 });
}

/** Where the lap starts, as a point of the circuit. */
export const START = 42;

/** The line, the gantry above it, a grandstand and boards along the straight. */
function createPits(circuit: Circuit): Group {
  const pits = new Group();
  const { position, forward } = circuit.point(START);
  pits.position.copy(position);
  pits.rotation.y = Math.atan2(forward.x, forward.z);
  const add = (
    geometry: BufferGeometry,
    material: Material,
    options: { solid?: boolean; shadow?: boolean } = {},
  ): Mesh => {
    const mesh = new Mesh(geometry, material);
    Object.assign(mesh.userData, { surface: 'concrete', map: 'none', solid: options.solid ?? true });
    mesh.castShadow = options.shadow ?? true;
    mesh.receiveShadow = true;
    pits.add(mesh);
    return mesh;
  };
  const dark = new MeshStandardMaterial({ color: '#23282e', roughness: 0.6 }),
    pale = new MeshStandardMaterial({ color: '#d5d8da', roughness: 0.8 });

  // Chequered line.
  const line = document.createElement('canvas');
  line.width = 96;
  line.height = 16;
  const c = line.getContext('2d')!;
  for (let i = 0; i < 24; i++)
    for (let j = 0; j < 4; j++) {
      c.fillStyle = (i + j) % 2 ? '#f4f4f2' : '#17181a';
      c.fillRect(i * 4, j * 4, 4, 4);
    }
  const check = new CanvasTexture(line);
  check.colorSpace = SRGBColorSpace;
  check.magFilter = 1003;
  add(
    new PlaneGeometry(ROAD * 2 - 0.7, 1.2).rotateX(-Math.PI / 2).translate(0, 0.012, 0),
    new MeshStandardMaterial({ map: check, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3 }),
    { solid: false, shadow: false },
  );

  // Gantry.
  for (const x of [-9.5, 9.5]) add(new BoxGeometry(0.5, 6.4, 0.5).translate(x, 3.2, 0), dark);
  add(new BoxGeometry(19.5, 1.5, 0.5).translate(0, 6.6, 0), dark);
  const sign = banner('OPENCAR', '#e0196b', '#ffffff', 12, 1.3);
  for (const turn of [0, Math.PI])
    add(new PlaneGeometry(12, 1.3).rotateY(turn).translate(0, 6.6, turn === 0 ? 0.27 : -0.27), sign, { solid: false });

  // Grandstand on the right, seats in rows of colour.
  const stand: BufferGeometry[] = [],
    seats: BufferGeometry[][] = [[], [], []];
  const ROWS = 9,
    LONG = 74;
  for (let i = 0; i < ROWS; i++) {
    const x = -28 - i * 1.15,
      y = 1 + i * 0.62;
    stand.push(new BoxGeometry(1.15, y, LONG).translate(x, y / 2, 20));
    for (let k = 0; k < 24; k++)
      seats[(i * 5 + k * 3 + ((i * k) % 7)) % 3]!.push(
        new BoxGeometry(0.5, 0.42, LONG / 24 - 0.25).translate(
          x - 0.1,
          y + 0.21,
          20 - LONG / 2 + (k + 0.5) * (LONG / 24),
        ),
      );
  }
  add(mergeGeometries(stand), pale);
  (['#e0196b', '#f2f3f0', '#2b6fc2'] as const).forEach((color, i) =>
    add(mergeGeometries(seats[i]!), new MeshStandardMaterial({ color, roughness: 0.7 }), { solid: false }),
  );
  add(new BoxGeometry(13, 0.25, LONG + 4).rotateZ(-0.07).translate(-33.4, 10.3, 20), dark);
  for (let k = 0; k < 6; k++)
    add(new BoxGeometry(0.28, 10.2, 0.28).translate(-38.6, 5.1, 20 - LONG / 2 + 2 + k * 14), dark);

  // Boards in front of the barrier on the other side.
  const boards = [
    banner('OPENCAR', '#ffffff', '#15181c', 9, 1),
    banner('THREE.JS', '#15181c', '#ffffff', 9, 1),
    banner('OPEN SOURCE', '#e0196b', '#ffffff', 9, 1),
    banner('MIT LICENCE', '#2b6fc2', '#ffffff', 9, 1),
  ];
  for (let k = 0; k < 16; k++)
    add(new PlaneGeometry(9, 1).rotateY(-Math.PI / 2).translate(SHOULDER - 1.75, 0.68, -52 + k * 10), boards[k % 4]!, {
      solid: false,
      shadow: false,
    });
  return pits;
}

/** Hazy ridges on the horizon, too far away to reach. */
function createMountains(): Group {
  const range = new Group();
  const ridge = (radius: number, high: number, color: string, seed: number): void => {
    const position: number[] = [],
      index: number[] = [],
      parts = 180;
    for (let i = 0; i <= parts; i++) {
      const a = (i / parts) * Math.PI * 2,
        x = Math.cos(a),
        z = Math.sin(a);
      const top =
        high *
        (0.5 +
          0.55 * noise3(x * 3.1, seed, z * 3.1) +
          0.24 * noise3(x * 9, seed + 3, z * 9) +
          0.1 * noise3(x * 27, seed, z * 27));
      position.push(x * radius, -40, z * radius, x * radius, Math.max(8, top), z * radius);
      if (i < parts) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, side: 2, fog: false }));
    mesh.userData['map'] = 'none';
    mesh.userData['solid'] = false;
    mesh.userData['haze'] = true;
    range.add(mesh);
  };
  ridge(1500, 250, '#a5bccd', 1.5);
  ridge(1150, 150, '#8ca7b5', 5.5);
  ridge(860, 82, '#7b9a98', 8.5);
  return range;
}
