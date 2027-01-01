import {
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SphereGeometry,
} from 'three';

import type { CarConfig } from '../config/index.js';
import { clamp, lerp } from '../physics/math.js';
import type { BodyPart, LampName } from '../state/carState.js';
import { TriangleBvh } from '../world/TriangleBvh.js';
import { CRACK_SCALE, crackTexture } from './crackTexture.js';
import type { LampMaterials } from './lamps.js';

/** Keys run from the tail (-1) to the nose (+1). Heights are fractions of body height, widths of half the width. */
type Keys = readonly (readonly [at: number, value: number])[];
const ROOFLINE: Keys = [
  [-1, 0.7],
  [-0.93, 0.745],
  [-0.8, 0.742],
  [-0.64, 0.78],
  [-0.42, 0.905],
  [-0.22, 0.982],
  [-0.08, 1],
  [0.06, 0.975],
  [0.22, 0.85],
  [0.38, 0.69],
  [0.5, 0.655],
  [0.68, 0.615],
  [0.85, 0.54],
  [0.95, 0.45],
  [1, 0.38],
];
const BELT: Keys = [
  [-1, 0.64],
  [-0.8, 0.69],
  [-0.58, 0.7],
  [-0.25, 0.655],
  [0.1, 0.635],
  [0.38, 0.625],
  [0.62, 0.59],
  [0.85, 0.49],
  [0.95, 0.41],
  [1, 0.35],
];
const WIDTH: Keys = [
  [-1, 0.83],
  [-0.94, 0.9],
  [-0.8, 0.96],
  [-0.6, 1],
  [-0.35, 0.965],
  [0, 0.945],
  [0.3, 0.955],
  [0.6, 0.99],
  [0.78, 0.96],
  [0.92, 0.87],
  [1, 0.74],
];
const TOP_WIDTH: Keys = [
  [-1, 0.76],
  [-0.8, 0.79],
  [-0.6, 0.7],
  [-0.3, 0.6],
  [-0.05, 0.575],
  [0.1, 0.59],
  [0.38, 0.72],
  [0.6, 0.78],
  [0.85, 0.72],
  [1, 0.58],
];
const UNDERSIDE: Keys = [
  [-1, 0.2],
  [-0.9, 0.09],
  [-0.7, 0.02],
  [0, 0],
  [0.75, 0.01],
  [0.92, 0.04],
  [1, 0.1],
];

/** Where glass starts and stops along the car. */
const WINDSCREEN = [0.085, 0.365] as const,
  REAR_WINDOW = [-0.62, -0.25] as const,
  SIDE_WINDOWS = [
    [-0.5, -0.135],
    [-0.105, 0.27],
  ] as const;

/** Monotone cubic interpolation: smooth, and never overshoots its keys. */
function spline(keys: Keys, x: number): number {
  if (x <= keys[0]![0]) return keys[0]![1];
  const last = keys.length - 1;
  if (x >= keys[last]![0]) return keys[last]![1];
  let i = 0;
  while (x > keys[i + 1]![0]) i++;
  const slope = (k: number): number => (keys[k + 1]![1] - keys[k]![1]) / (keys[k + 1]![0] - keys[k]![0]);
  const tangent = (k: number): number => {
    if (k === 0 || k === last) return slope(Math.min(k, last - 1));
    const a = slope(k - 1),
      b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const [x0, y0] = keys[i]!,
    [x1, y1] = keys[i + 1]!,
    h = x1 - x0,
    t = (x - x0) / h;
  const a = t * t * (3 - 2 * t);
  return y0 * (1 - a) + y1 * a + h * (t * (1 - t) ** 2 * tangent(i) - t * t * (1 - t) * tangent(i + 1));
}

/** Rows of the half cross-section, from the middle of the floor over the side to the middle of the roof. */
const PARTS = { floor: 4, sill: 3, lower: 8, upper: 8, window: 9, roof: 9 } as const;
type Part = keyof typeof PARTS;
const PART_NAMES = Object.keys(PARTS) as readonly Part[];

interface Row {
  readonly part: Part;
  readonly step: number;
}
const ROWS: readonly Row[] = PART_NAMES.flatMap((part) =>
  Array.from({ length: PARTS[part] }, (_, step) => ({ part, step })),
);

export class BodyShape {
  readonly length: number;
  readonly half: number;
  readonly low: number;
  readonly tall: number;
  constructor(readonly config: CarConfig) {
    const c = config.chassis;
    this.length = c.length / 2;
    this.half = c.width / 2;
    this.low = c.groundClearance;
    this.tall = c.height - c.groundClearance;
  }
  /** Outline of the left half at `s`, as x and y pairs, one more than there are rows. */
  section(s: number): readonly (readonly [number, number])[] {
    const { half, low, tall } = this,
      y = (k: Keys): number => low + tall * spline(k, s);
    const w = half * spline(WIDTH, s),
      top = y(ROOFLINE),
      bottom = y(UNDERSIDE),
      // Details have a fixed size, but shrink rather than fold over on a very flat body.
      belt = Math.min(y(BELT), top - Math.min(0.01, (top - bottom) * 0.1)),
      rise = Math.min(0.075, (belt - bottom) * 0.3),
      topWidth = Math.min(w * 0.97, half * spline(TOP_WIDTH, s));
    const edge = top - Math.min(0.035, (top - belt) * 0.88);
    const middle = lerp(bottom, belt, 0.5);
    const corners: Record<Part, (t: number) => [number, number]> = {
      floor: (t) => [w * 0.9 * t, bottom],
      sill: (t) => [w * (0.9 + 0.075 * Math.sin((t * Math.PI) / 2)), bottom + rise * (1 - Math.cos((t * Math.PI) / 2))],
      // The flank tucks in low down and turns over towards the shoulder.
      lower: (t) => [w * (0.975 + 0.025 * Math.sin((t * Math.PI) / 2)), lerp(bottom + rise, middle, t)],
      upper: (t) => [w * (1 - 0.055 * t ** 2.6), lerp(middle, belt, t)],
      window: (t) => [lerp(w * 0.945, topWidth, t ** 1.12), lerp(belt, edge, 1 - (1 - t) ** 1.15)],
      roof: (t) => [topWidth * Math.cos((t * Math.PI) / 2), edge + (top - edge) * Math.sin((t * Math.PI) / 2)],
    };
    return [...ROWS.map(({ part, step }) => corners[part](step / PARTS[part])), [0, top] as const];
  }
}

type Skin = 'paint' | 'glass' | 'trim';
/** A stretch of the shell: its material, and the part it belongs to if that can break. */
interface Piece {
  readonly skin: Skin;
  readonly part: BodyPart | null;
  readonly geometry: BufferGeometry;
}
/** The bumpers reach this far up, as a share of the height of the body, and begin this far from the middle. */
const BUMPERS = { front: { top: 0.27, from: 0.82 }, rear: { top: 0.336, from: 0.84 } } as const;

/** Lofts the shell, leaves out the wheel openings and sorts faces by material. */
function shell(shape: BodyShape): Piece[] {
  const { config, length } = shape,
    { chassis, tires } = config;
  const arches = [1, -1].map((end) => {
    const t = end > 0 ? tires.front : tires.rear;
    return { z: (end * chassis.wheelbase) / 2, y: t.radius - 0.01, r: t.radius * 1.13 + 0.012 };
  });

  // Stations along the car, with one exactly on every window edge.
  const marks = [-1, -0.94, ...REAR_WINDOW, ...SIDE_WINDOWS.flat(), ...WINDSCREEN, 0.94, 1].sort((a, b) => a - b);
  const stations: number[] = [];
  marks.forEach((mark, i) => {
    const next = marks[i + 1];
    if (next === undefined) return void stations.push(mark);
    const n = Math.max(1, Math.ceil((next - mark) / 0.0165));
    for (let k = 0; k < n; k++) stations.push(lerp(mark, next, k / n));
  });
  // Round both ends off and close them.
  const CAP = 9;
  const rings: { s: number; shrink: number; z: number }[] = [];
  const cap = (end: -1 | 1): typeof rings =>
    Array.from({ length: CAP }, (_, k) => {
      const t = (k + 1) / CAP,
        a = Math.min(1, t * 1.6) * (Math.PI / 2);
      return {
        s: end,
        shrink: t < 0.625 ? 1 - 0.16 * (1 - Math.cos(a)) : 0.84 * (1 - ((t - 0.625) / 0.375) ** 1.0),
        z: end * (length - 0.055 + 0.055 * Math.sin(a)),
      };
    });
  rings.push(...cap(-1).reverse(), ...stations.map((s) => ({ s, shrink: 1, z: s * (length - 0.055) })), ...cap(1));

  const rows = ROWS.length + 1,
    position: number[] = [],
    inside: boolean[] = [];
  for (const side of [1, -1] as const)
    for (const ring of rings) {
      const outline = shape.section(ring.s),
        middle = (outline[0]![1] + outline[rows - 1]![1]) / 2;
      outline.forEach(([x0, y0], j) => {
        let y = middle + (y0 - middle) * ring.shrink,
          z = ring.z,
          within = false;
        for (const arch of arches) {
          const dz = z - arch.z,
            dy = y - arch.y,
            d = Math.hypot(dz, dy);
          if (d >= arch.r || j < PARTS.floor - 1) continue;
          within = true;
          // Push edge vertices out onto the circle for a clean opening.
          const k = arch.r / Math.max(d, 1e-4);
          z = arch.z + dz * k;
          y = Math.max(arch.y + dy * k, outline[0]![1]);
        }
        inside.push(within);
        position.push(side * x0 * ring.shrink, y, z);
      });
    }

  const faces = new Map<string, { skin: Skin; part: BodyPart | null; index: number[] }>();
  const rowsBelow = ({ top }: { readonly top: number }, s: number): number =>
    shape.section(s).findIndex(([, y]) => y > shape.low + shape.tall * top);
  const bumperRows = { front: rowsBelow(BUMPERS.front, 0.97), rear: rowsBelow(BUMPERS.rear, -0.97) };
  const between = (s: number, [a, b]: readonly [number, number]): boolean => s > a && s < b;
  for (const [flip, base] of [
    [false, 0],
    [true, rings.length * rows],
  ] as const)
    for (let i = 0; i + 1 < rings.length; i++)
      for (let j = 0; j + 1 < rows; j++) {
        const a = base + i * rows + j,
          b = a + 1,
          c = a + rows,
          d = c + 1;
        if (inside[a] && inside[b] && inside[c] && inside[d]) continue;
        const { part, step } = ROWS[j]!,
          shrink = Math.min(rings[i]!.shrink, rings[i + 1]!.shrink),
          s = (rings[i]!.s + rings[i + 1]!.s) / 2;
        let skin: Skin = (part === 'floor' || part === 'sill') && shrink > 0.839 ? 'trim' : 'paint';
        let piece: BodyPart | null = null;
        if (shrink === 1) {
          if (part === 'roof' && (between(s, WINDSCREEN) || between(s, REAR_WINDOW))) {
            skin = 'glass';
            piece = s > 0 ? 'windscreen' : 'rearWindow';
          }
          if (part === 'window' && step > 0 && step < PARTS.window - 1 && SIDE_WINDOWS.some((w) => between(s, w))) {
            skin = 'glass';
            piece = flip ? 'rightWindow' : 'leftWindow';
          }
        }
        if (!piece) {
          const z = (rings[i]!.z + rings[i + 1]!.z) / 2 / length,
            end = z > 0 ? 'front' : 'rear';
          // Whole rows, so that the seam is one clean line.
          if (Math.abs(z) > BUMPERS[end].from && j < bumperRows[end]) piece = `${end}Bumper`;
        }
        const quad = flip ? [a, c, b, b, c, d] : [a, b, c, b, d, c];
        const key = `${skin} ${piece ?? ''}`;
        let group = faces.get(key);
        if (!group) faces.set(key, (group = { skin, part: piece, index: [] }));
        group.index.push(...quad);
      }

  // Shade everything as one smooth surface before splitting it by material.
  const whole = new BufferGeometry();
  whole.setAttribute('position', new Float32BufferAttribute(position, 3));
  whole.setIndex([...faces.values()].flatMap((f) => f.index));
  whole.computeVertexNormals();
  const normal = Array.from(whole.getAttribute('normal').array);
  // Both halves meet in the middle: keep normals there free of a sideways part.
  for (let p = 0; p < position.length; p += 3) if (Math.abs(position[p]!) < 1e-6) normal[p] = 0;
  const pick = (index: readonly number[]): BufferGeometry => {
    const seen = new Map<number, number>(),
      p: number[] = [],
      n: number[] = [];
    const out = index.map((v) => {
      let id = seen.get(v);
      if (id === undefined) {
        seen.set(v, (id = seen.size));
        p.push(...position.slice(v * 3, v * 3 + 3));
        n.push(...normal.slice(v * 3, v * 3 + 3));
      }
      return id;
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(n, 3));
    g.setIndex(out);
    return g;
  };
  return [...faces.values()].map(({ skin, part, index }) => ({ skin, part, geometry: pick(index) }));
}

/** Lays the picture of the cracks on a window, from above or from the side, whichever it faces more. */
function mapCracks(geometry: BufferGeometry): void {
  const position = geometry.getAttribute('position'),
    normal = geometry.getAttribute('normal');
  let sideways = 0;
  for (let i = 0; i < normal.count; i++) sideways += Math.abs(normal.getX(i)) - Math.abs(normal.getY(i));
  const uv: number[] = [];
  for (let i = 0; i < position.count; i++)
    uv.push(position.getZ(i) / CRACK_SCALE, (sideways > 0 ? position.getY(i) : position.getX(i)) / CRACK_SCALE);
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
}

function inset(geometry: BufferGeometry, depth: number): BufferGeometry {
  const inner = geometry.clone(),
    position = inner.getAttribute('position'),
    normal = inner.getAttribute('normal');
  for (let i = 0; i < position.count; i++)
    position.setXYZ(
      i,
      position.getX(i) - normal.getX(i) * depth,
      position.getY(i) - normal.getY(i) * depth,
      position.getZ(i) - normal.getZ(i) * depth,
    );
  return inner;
}

/** Lays flat panels onto the shell by projecting them along an axis. */
class Projector {
  private readonly bvh: TriangleBvh;
  constructor(geometries: readonly BufferGeometry[]) {
    this.bvh = new TriangleBvh(
      new Float32Array(geometries.flatMap((g) => Array.from(g.toNonIndexed().getAttribute('position').array))),
    );
  }
  /** `outline` maps the unit square to the two coordinates across the projection axis. */
  panel(
    axis: 'front' | 'rear' | 'left' | 'right',
    outline: (u: number, v: number) => readonly [number, number],
    columns: number,
    rows: number,
    lift = 0.004,
  ): BufferGeometry {
    const sign = axis === 'front' || axis === 'left' ? 1 : -1,
      lengthwise = axis === 'front' || axis === 'rear',
      far = 20;
    const points: ([number, number, number] | null)[] = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= columns; i++) {
        const [a, y] = outline(i / columns, j / rows);
        const hit = lengthwise
          ? this.bvh.raycast(a, y, sign * far, 0, 0, -sign, far)
          : this.bvh.raycast(sign * far, y, a, -sign, 0, 0, far);
        const depth = sign * (far - this.bvh.distance + lift);
        points.push(hit < 0 ? null : lengthwise ? [a, y, depth] : [depth, y, a]);
      }
    const g = new BufferGeometry(),
      index: number[] = [];
    g.setAttribute(
      'position',
      new Float32BufferAttribute(
        points.flatMap((p) => p ?? [0, 0, 0]),
        3,
      ),
    );
    const flip = axis === 'front' || axis === 'right';
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++) {
        const a = j * (columns + 1) + i,
          b = a + 1,
          c = a + columns + 1,
          d = c + 1;
        if ([a, b, c, d].some((k) => points[k] === null)) continue;
        index.push(...(flip ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
      }
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }
}

export type BodyMaterials = {
  readonly paint: MeshPhysicalMaterial;
  readonly glass: MeshPhysicalMaterial;
  readonly trim: MeshStandardMaterial;
  readonly chrome: MeshStandardMaterial;
  /** Glass that is crazed all over. */
  readonly cracked: MeshStandardMaterial;
  /** What shows once a bumper or a window is gone. */
  readonly inside: MeshStandardMaterial;
};

/** The meshes of each part that can break. */
export type BodyPieces = ReadonlyMap<BodyPart, { readonly outside: Mesh[]; readonly inside: Mesh[] }>;

export function createBodyMaterials({ visuals: v }: CarConfig): BodyMaterials {
  return {
    paint: new MeshPhysicalMaterial({
      color: v.paint,
      metalness: v.paintMetalness,
      roughness: v.paintRoughness,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      side: DoubleSide,
    }),
    glass: new MeshPhysicalMaterial({
      color: v.glass,
      metalness: 0.1,
      roughness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      side: DoubleSide,
    }),
    trim: new MeshStandardMaterial({ color: v.trim, roughness: 0.7, metalness: 0.1, side: DoubleSide }),
    cracked: new MeshStandardMaterial({ map: crackTexture(), roughness: 0.4, side: DoubleSide }),
    inside: new MeshStandardMaterial({ color: '#0b0c0d', roughness: 1, side: DoubleSide }),
    chrome: new MeshStandardMaterial({ color: '#c4c6c9', metalness: 1, roughness: 0.22, side: DoubleSide }),
  };
}

/** Builds the bodywork in the car's frame. Every part bends with the soft body. */
export function createBodyModel(
  config: CarConfig,
  m: BodyMaterials,
  lamps: LampMaterials,
  /** Lamps that a part brings along instead. */
  without: ReadonlySet<LampName> = new Set(),
): { readonly group: Group; readonly pieces: BodyPieces } {
  const group = new Group(),
    shape = new BodyShape(config),
    { chassis, tires } = config;
  const { length: L, half: W, low, tall } = shape;
  const pieces = new Map<BodyPart, { outside: Mesh[]; inside: Mesh[] }>();
  const pieceOf = (part: BodyPart): { outside: Mesh[]; inside: Mesh[] } => {
    let piece = pieces.get(part);
    if (!piece) pieces.set(part, (piece = { outside: [], inside: [] }));
    return piece;
  };
  const add = (geometry: BufferGeometry, material: Material, name: string, part: BodyPart | null = null): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    if (part) pieceOf(part).outside.push(mesh);
    return mesh;
  };
  const lamp = (
    geometry: BufferGeometry,
    name: LampName,
    { part = null, material = lamps[name] }: { part?: BodyPart | null; material?: Material } = {},
  ): void => {
    if (!without.has(name)) add(geometry, material, name, part);
  };
  const skin = shell(shape);
  for (const { skin: material, part, geometry } of skin) {
    if (material === 'glass') mapCracks(geometry);
    add(geometry, m[material], material, part);
    if (!part) continue;
    // The structure behind it, a little further in.
    const behind = add(inset(geometry, material === 'glass' ? 0.03 : 0.05), m.inside, 'inside');
    behind.visible = false;
    pieceOf(part).inside.push(behind);
  }

  const project = new Projector(skin.map((s) => s.geometry));
  const y = (fraction: number): number => low + tall * fraction;
  for (const side of [1, -1] as const) {
    const indicator: LampName = side > 0 ? 'left' : 'right';
    // Swept-back headlights: a dark housing with the high beam inside, the low beam next to it, the indicator at
    // the end and the daytime running light below. `u` runs outwards and `v` upwards.
    const headlamp = (u: number, v: number): readonly [number, number] => [
      side * W * lerp(0.42, 0.71, u),
      y(lerp(0.29, 0.337, v) + 0.03 * u ** 2),
    ];
    const unit = (
      name: LampName,
      [u0, u1]: readonly [number, number],
      [v0, v1]: readonly [number, number],
      columns: number,
    ): void =>
      lamp(
        project.panel('front', (u, v) => headlamp(lerp(u0, u1, u), lerp(v0, v1, v)), columns, 5, 0.011),
        name,
      );
    add(project.panel('front', headlamp, 30, 8, 0.008), m.trim, 'headlamp housing');
    unit('highBeam', [0.04, 0.34], [0.36, 0.92], 12);
    unit('lowBeam', [0.38, 0.76], [0.36, 0.92], 14);
    unit(indicator, [0.8, 0.97], [0.36, 0.92], 8);
    unit('drl', [0.03, 0.97], [0.08, 0.26], 30);
    add(
      project.panel(
        'front',
        (u, v) => [side * W * lerp(0.47, 0.66 - 0.03 * v, u), y(lerp(0.165, 0.235 + 0.012 * u, v))],
        14,
        8,
        0.006,
      ),
      m.trim,
      'intake',
      'frontBumper',
    );
    lamp(
      project.panel('front', (u, v) => [side * W * lerp(0.5, 0.61, u), y(lerp(0.178, 0.206, v))], 8, 4, 0.014),
      'frontFog',
      { part: 'frontBumper' },
    );
    lamp(
      project.panel('rear', (u, v) => [side * W * lerp(0.28, 0.42, u), y(lerp(0.345, 0.362, v))], 10, 3, 0.009),
      'reverse',
    );
    // The tail light runs across the whole car: its outer parts brighten for the brakes and end in the indicators.
    const rear = (name: LampName, from: number, to: number): void =>
      lamp(
        project.panel(
          'rear',
          (u, v) => {
            const x = lerp(from, to, u);
            return [side * W * x, y(lerp(0.53, 0.562, v) - 0.02 * (x / 0.79) ** 4)];
          },
          20,
          4,
          0.008,
        ),
        name,
      );
    rear('tail', 0, 0.34);
    rear('brake', 0.345, 0.62);
    rear(indicator, 0.625, 0.79);
    const flank = side > 0 ? 'left' : 'right';
    const gap = (from: readonly [number, number], to: readonly [number, number]): void => {
      const across = Math.hypot(to[0] - from[0], to[1] - from[1]),
        nz = (-(to[1] - from[1]) / across) * 0.003,
        ny = ((to[0] - from[0]) / across) * 0.003;
      add(
        project.panel(
          flank,
          (u, v) => [lerp(from[0], to[0], v) + nz * (u * 2 - 1), lerp(from[1], to[1], v) + ny * (u * 2 - 1)],
          1,
          16,
          0.0015,
        ),
        m.trim,
        'panel gap',
      );
    };
    const front = L * 0.3,
      back = L * -0.215;
    gap([front, y(0.13)], [front + 0.02, y(0.6)]);
    gap([back - 0.05, y(0.2)], [back, y(0.63)]);
    gap([back - 0.05, y(0.2)], [back + 0.05, y(0.125)]);
    gap([back + 0.05, y(0.125)], [front, y(0.13)]);
    add(
      project.panel(flank, (u, v) => [back + lerp(0.07, 0.24, u), y(lerp(0.535, 0.558, v))], 6, 2, 0.012),
      m.paint,
      'door handle',
    );

    const mirror = new SphereGeometry(1, 16, 12);
    mirror.scale(0.095, 0.055, 0.06).translate(side * W * 0.965, y(0.662), L * 0.25);
    const ofMirror: BodyPart = side > 0 ? 'leftMirror' : 'rightMirror';
    add(mirror, m.paint, 'mirror', ofMirror);
    const repeater = new SphereGeometry(1, 12, 8);
    repeater.scale(0.05, 0.009, 0.03).translate(side * (W * 0.965 + 0.048), y(0.662), L * 0.25);
    lamp(repeater, indicator, { part: ofMirror });
    for (const offset of [0.46, 0.57])
      add(
        new CylinderGeometry(0.036, 0.036, 0.12, 24, 1, true)
          .rotateX(Math.PI / 2)
          .translate(side * W * offset, y(0.278), -L + 0.045),
        m.chrome,
        'exhaust',
      );

    for (const axle of ['front', 'rear'] as const) {
      const t = tires[axle],
        z = ((axle === 'front' ? 1 : -1) * chassis.wheelbase) / 2,
        r = t.radius * 1.13 + 0.012,
        centre = t.radius - 0.01;
      const track = (axle === 'front' ? chassis.trackFront : chassis.trackRear) / 2,
        inner = track - t.width / 2 - 0.07;
      const start = Math.asin(clamp((low + 0.055 - centre) / r, -1, 1)),
        well: number[] = [],
        index: number[] = [],
        lip: number[] = [],
        STEPS = 40;
      for (let i = 0; i <= STEPS; i++) {
        const a = lerp(start, Math.PI - start, i / STEPS),
          pz = z + Math.cos(a) * r,
          py = centre + Math.sin(a) * r;
        const outline = shape.section(clamp(pz / (L - 0.055), -1, 1));
        let x = W * 0.9;
        for (let j = PARTS.floor; j + 1 < outline.length; j++) {
          const [x0, y0] = outline[j]!,
            [x1, y1] = outline[j + 1]!;
          if (y0 <= py && y1 >= py) {
            x = lerp(x0, x1, (py - y0) / Math.max(1e-6, y1 - y0));
            break;
          }
        }
        // Flare, its outer edge, and the lining behind it.
        const out = (d: number, ox: number): number[] => [
          side * (x + ox),
          centre + Math.sin(a) * (r + d),
          z + Math.cos(a) * (r + d),
        ];
        lip.push(...out(0.034, -0.002), ...out(0.016, 0.007), ...out(-0.003, 0.009), ...out(-0.008, -0.03));
        well.push(side * (x - 0.02), py, pz, side * inner, py, pz, side * inner, centre, z);
        if (i === STEPS) continue;
        const k = i * 3;
        index.push(k, k + 3, k + 1, k + 1, k + 3, k + 4, k + 1, k + 4, k + 2);
      }
      const strip = (points: number[], width: number): BufferGeometry => {
        const g = new BufferGeometry(),
          f: number[] = [];
        g.setAttribute('position', new Float32BufferAttribute(points, 3));
        for (let i = 0; i < STEPS; i++)
          for (let j = 0; j + 1 < width; j++) {
            const a = i * width + j,
              c = a + width;
            f.push(...(side > 0 ? [a, c, a + 1, a + 1, c, c + 1] : [a, a + 1, c, a + 1, c + 1, c]));
          }
        g.setIndex(f);
        g.computeVertexNormals();
        return g;
      };
      const lining = new BufferGeometry();
      lining.setAttribute('position', new Float32BufferAttribute(well, 3));
      lining.setIndex(index);
      lining.computeVertexNormals();
      add(lining, m.trim, 'wheel well');
      add(strip(lip, 4), m.paint, 'arch');
    }
  }
  add(
    project.panel(
      'front',
      (u, v) => [W * lerp(-0.4, 0.4, u) * (1 - 0.12 * v), y(lerp(0.165, 0.262, v))],
      40,
      10,
      0.006,
    ),
    m.trim,
    'grille',
    'frontBumper',
  );
  // A third brake light at the top of the rear window, and the rear fog lamp low in the middle.
  lamp(
    project.panel('rear', (u, v) => [W * lerp(-0.17, 0.17, u), y(lerp(0.938, 0.95, v))], 12, 2, 0.01),
    'brake',
    { part: null, material: lamps.thirdBrake },
  );
  lamp(
    project.panel('rear', (u, v) => [W * lerp(-0.07, 0.07, u), y(lerp(0.262, 0.298, v))], 6, 4, 0.016),
    'rearFog',
    { part: 'rearBumper' },
  );
  add(
    project.panel('rear', (u, v) => [W * lerp(-0.64, 0.64, u) * (1 - 0.1 * v), y(lerp(0.232, 0.33, v))], 48, 10, 0.006),
    m.trim,
    'diffuser',
    'rearBumper',
  );
  return { group, pieces };
}
