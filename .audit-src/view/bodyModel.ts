import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  SphereGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { type BodyStyle, type Keys, type Stretch, styleOf } from '../config/bodyStyles.js';
import type { CarConfig } from '../config/index.js';
import { clamp, lerp, smoothstep } from '../physics/math.js';
import type { BodyPart, LampName } from '../state/carState.js';
import { TriangleBvh } from '../world/TriangleBvh.js';
import { type BodyKit, drawFront, drawRear, drawTop } from './bodyDetails.js';
import { CRACK_SCALE, crackTexture } from './crackTexture.js';
import type { LampMaterials } from './lamps.js';
import { plateTexture } from './plateTexture.js';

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
/** Row of the roof from which an open bed goes down. */
const RAIL = 2;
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
  constructor(
    readonly config: CarConfig,
    readonly style: BodyStyle = styleOf(config),
  ) {
    const c = config.chassis;
    this.length = c.length / 2;
    this.half = c.width / 2;
    this.low = c.groundClearance;
    this.tall = c.height - c.groundClearance;
  }
  /** Whether an open bed is there instead of a roof. */
  isOpen(s: number): boolean {
    const { bed } = this.style;
    return bed !== undefined && s >= bed.from && s <= bed.to;
  }
  /** How much of the hollow in the doors is there, 0 to 1. It ends before the wheel arches. */
  private hollow(s: number): number {
    const { chassis, tires } = this.config,
      room = (end: 1 | -1): number =>
        chassis.wheelbase / 2 - end * s * this.length - (end > 0 ? tires.front : tires.rear).radius * 1.13;
    return smoothstep(0, 0.3, Math.min(room(1), room(-1)));
  }
  /** Outline of the left half at `s`, as x and y pairs, one more than there are rows. */
  section(s: number): readonly (readonly [number, number])[] {
    const { half, low, tall, style } = this,
      y = (k: Keys): number => low + tall * spline(k, s);
    const w = half * spline(style.width, s),
      top = y(style.roofline),
      bottom = y(style.underside),
      // Details have a fixed size, but shrink rather than fold over on a very flat body.
      belt = Math.min(y(style.belt), top - Math.min(0.01, (top - bottom) * 0.1)),
      rise = Math.min(0.075, (belt - bottom) * 0.3),
      topWidth = Math.min(w * 0.97, half * spline(style.topWidth, s));
    const edge = top - Math.min(0.035, (top - belt) * 0.88);
    const middle = lerp(bottom, belt, 0.5),
      hollow = style.hollow * this.hollow(s),
      // Deepest a little below the middle of the door, and gone at the shoulder.
      dent = (height: number): number => 1 - hollow * Math.sin(Math.PI * Math.min(1, height / 0.86)) ** 2;
    const open = this.isOpen(s),
      floor = low + tall * (style.bed?.floor ?? 0);
    const corners: Record<Part, (t: number) => [number, number]> = {
      floor: (t) => [w * 0.9 * t, bottom],
      sill: (t) => [w * (0.9 + 0.075 * Math.sin((t * Math.PI) / 2)), bottom + rise * (1 - Math.cos((t * Math.PI) / 2))],
      // The flank tucks in low down and turns over towards the shoulder.
      lower: (t) => [w * (0.975 + 0.025 * Math.sin((t * Math.PI) / 2)) * dent(t / 2), lerp(bottom + rise, middle, t)],
      upper: (t) => [w * (1 - 0.055 * t ** 2.6) * dent(0.5 + t / 2), lerp(middle, belt, t)],
      window: (t) => [lerp(w * 0.945, topWidth, t ** 1.12), lerp(belt, edge, 1 - (1 - t) ** 1.15)],
      roof: (t) => {
        if (!open) return [topWidth * Math.cos((t * Math.PI) / 2), edge + (top - edge) * Math.sin((t * Math.PI) / 2)];
        // The rail of the bed, down its inner wall, and along its floor.
        const k = Math.round(t * PARTS.roof);
        if (k <= RAIL) return [topWidth * (1 - 0.035 * k), k === 0 ? edge : top];
        return k === RAIL + 1
          ? [topWidth * 0.925, lerp(top, floor, 0.5)]
          : [topWidth * 0.92 * (1 - (k - RAIL - 2) / (PARTS.roof - RAIL - 2)), floor];
      },
    };
    return [...ROWS.map(({ part, step }) => corners[part](step / PARTS[part])), [0, open ? floor : top] as const];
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

/** How thick the ends of a bed are, as a share of half the length. */
const WALL = 0.003;

/** Lofts the shell, leaves out the wheel openings and sorts faces by material. */
function shell(shape: BodyShape): Piece[] {
  const { config, length, style } = shape,
    { windscreen, rearWindow, sideWindows, bed } = style,
    { chassis, tires } = config;
  const arches = [1, -1].map((end) => {
    const t = end > 0 ? tires.front : tires.rear;
    return { z: (end * chassis.wheelbase) / 2, y: t.radius - 0.01, r: t.radius * 1.13 + 0.012 };
  });

  // Stations along the car, with one exactly on every window edge.
  const marks = [-1, -0.94, ...rearWindow, ...sideWindows.flat(), ...windscreen, 0.94, 1];
  // The walls at the ends of a bed stand between two stations next to each other.
  if (bed) marks.push(bed.from - WALL, bed.from, bed.to, bed.to + WALL);
  marks.sort((a, b) => a - b);
  const stations: number[] = [];
  marks.forEach((mark, i) => {
    const next = marks[i + 1];
    if (next === undefined) return void stations.push(mark);
    const n = Math.max(1, Math.ceil((next - mark) / 0.0165));
    const between = Array.from({ length: n + 1 }, (_, k) => lerp(mark, next, k / n));
    // Steep glass needs more of them, or what it mirrors gets kinks.
    const height = (s: number): number => shape.tall * spline(style.roofline, s);
    for (let k = 0; k < n; k++) {
      const [from, to] = [between[k]!, between[k + 1]!],
        rows = next - mark < WALL * 1.01 ? 1 : Math.max(1, Math.ceil(Math.abs(height(to) - height(from)) / 0.045));
      for (let row = 0; row < rows; row++) stations.push(lerp(from, to, row / rows));
    }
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

  const faces = new Map<string, { skin: Skin; part: BodyPart | null; open: boolean; index: number[] }>();
  const rowsBelow = ({ top }: { readonly top: number }, s: number): number =>
    shape.section(s).findIndex(([, y]) => y > shape.low + shape.tall * top);
  const bumperRows = { front: rowsBelow(BUMPERS.front, 0.97), rear: rowsBelow(BUMPERS.rear, -0.97) };
  const between = (s: number, [a, b]: Stretch): boolean => s > a && s < b;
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
        const open =
          bed !== undefined &&
          shrink === 1 &&
          part === 'roof' &&
          step >= RAIL &&
          between(s, [bed.from - WALL, bed.to + WALL]);
        if (open) skin = 'trim';
        else if (shrink === 1) {
          if (part === 'roof' && (between(s, windscreen) || between(s, rearWindow))) {
            skin = 'glass';
            piece = between(s, windscreen) ? 'windscreen' : 'rearWindow';
          }
          if (part === 'window' && step > 0 && step < PARTS.window - 1 && sideWindows.some((w) => between(s, w))) {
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
        const key = `${skin} ${piece ?? ''} ${open}`;
        let group = faces.get(key);
        if (!group) faces.set(key, (group = { skin, part: piece, open, index: [] }));
        group.index.push(...quad);
      }

  // Shade everything as one smooth surface before splitting it by material.
  const whole = new BufferGeometry();
  whole.setAttribute('position', new Float32BufferAttribute(position, 3));
  // A bed has hard edges, so it is shaded by itself.
  whole.setIndex([...faces.values()].flatMap((f) => (f.open ? [] : f.index)));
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
  return [...faces.values()].map(({ skin, part, open, index }) => {
    if (!open) return { skin, part, geometry: pick(index) };
    const geometry = pick(index).toNonIndexed();
    geometry.computeVertexNormals();
    return { skin, part, geometry };
  });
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

/** The side of the car that something is laid on. */
export type Side = 'front' | 'rear' | 'left' | 'right' | 'top';

/** Lays flat panels onto the shell by projecting them along an axis. */
export class Projector {
  private readonly bvh: TriangleBvh;
  constructor(geometries: readonly BufferGeometry[]) {
    this.bvh = new TriangleBvh(
      new Float32Array(
        geometries.flatMap((g) => Array.from((g.getIndex() ? g.toNonIndexed() : g).getAttribute('position').array)),
      ),
    );
  }
  /** `outline` maps the unit square to the two coordinates across the projection axis. */
  panel(
    axis: Side,
    outline: (u: number, v: number) => readonly [number, number],
    columns: number,
    rows: number,
    lift: number | ((u: number, v: number) => number) = 0.004,
  ): BufferGeometry {
    const sign = axis === 'rear' || axis === 'right' ? -1 : 1,
      lengthwise = axis === 'front' || axis === 'rear',
      far = 20;
    const points: ([number, number, number] | null)[] = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= columns; i++) {
        const [a, b] = outline(i / columns, j / rows);
        const hit = lengthwise
          ? this.bvh.raycast(a, b, sign * far, 0, 0, -sign, far)
          : axis === 'top'
            ? this.bvh.raycast(a, far, b, 0, -1, 0, far)
            : this.bvh.raycast(sign * far, b, a, -sign, 0, 0, far);
        const depth =
          sign * (far - this.bvh.distance + (typeof lift === 'number' ? lift : lift(i / columns, j / rows)));
        points.push(hit < 0 ? null : lengthwise ? [a, b, depth] : axis === 'top' ? [a, depth, b] : [depth, b, a]);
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

/** Joins the meshes that never come off or light up, by material, because every mesh costs time to draw. */
function joined(group: Group, pieces: BodyPieces): Group {
  const loose = new Set<Object3D>([...pieces.values()].flatMap(({ outside, inside }) => outside.concat(inside))),
    fixed = new Map<Material, Mesh<BufferGeometry, Material>[]>();
  for (const mesh of group.children as Mesh<BufferGeometry, Material>[]) {
    // Plates have a picture, whose place on them would be lost.
    if (loose.has(mesh) || mesh.geometry.hasAttribute('uv')) continue;
    const same = fixed.get(mesh.material);
    if (same) same.push(mesh);
    else fixed.set(mesh.material, [mesh]);
  }
  for (const meshes of fixed.values()) {
    const [first] = meshes;
    if (!first || meshes.length < 2) continue;
    const plain = meshes.map(({ geometry }) => {
      const copy = new BufferGeometry();
      copy.setAttribute('position', geometry.getAttribute('position'));
      copy.setAttribute('normal', geometry.getAttribute('normal'));
      copy.setIndex(
        geometry.getIndex() ?? Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i),
      );
      return copy;
    });
    const all = mergeGeometries(plain);
    for (const { geometry } of meshes) geometry.dispose();
    first.geometry = all;
    group.remove(...meshes.slice(1));
  }
  return group;
}

export type BodyMaterials = {
  readonly paint: MeshPhysicalMaterial;
  readonly glass: MeshPhysicalMaterial;
  readonly trim: MeshStandardMaterial;
  readonly chrome: MeshStandardMaterial;
  readonly plate: MeshStandardMaterial;
  readonly stripes: MeshPhysicalMaterial;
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
    plate: new MeshStandardMaterial({ map: plateTexture(v.plate), roughness: 0.5, side: DoubleSide }),
    stripes: new MeshPhysicalMaterial({
      color: v.stripes ?? '#ffffff',
      roughness: v.paintRoughness,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      side: DoubleSide,
    }),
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

  const project = new Projector(skin.map((each) => each.geometry)),
    { style } = shape;
  const y = (fraction: number): number => low + tall * fraction;
  const kit: BodyKit = { config, shape, project, materials: m, lamps, y, add, lamp };
  drawFront(kit);
  drawRear(kit);
  drawTop(kit);
  for (const side of [1, -1] as const) {
    const indicator: LampName = side > 0 ? 'left' : 'right',
      flank = side > 0 ? 'left' : 'right';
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
    const [back, front] = [L * style.door[0], L * style.door[1]];
    gap([front, y(0.13)], [front + 0.02, y(0.6)]);
    gap([back - 0.05, y(0.2)], [back, y(0.63)]);
    gap([back - 0.05, y(0.2)], [back + 0.05, y(0.125)]);
    gap([back + 0.05, y(0.125)], [front, y(0.13)]);
    add(
      project.panel(flank, (u, v) => [back + lerp(0.07, 0.24, u), y(lerp(0.535, 0.558, v))], 6, 2, 0.012),
      m.paint,
      'door handle',
    );

    const { at, height, size } = style.mirror,
      outline = shape.section(at),
      // Where the glass begins. The mirror stands out from there.
      shoulder = outline.find(([, py]) => py >= y(height) - 0.02)?.[0] ?? W * 0.9,
      outwards = Math.max(W * 0.965, shoulder + 0.03) + (size - 1) * 0.06;
    const mirror = new SphereGeometry(1, 16, 12);
    mirror.scale(0.095 * size, 0.055 * size, 0.06 * size).translate(side * outwards, y(height), L * at);
    const ofMirror: BodyPart = side > 0 ? 'leftMirror' : 'rightMirror';
    add(mirror, m.paint, 'mirror', ofMirror);
    const repeater = new SphereGeometry(1, 12, 8);
    repeater.scale(0.05, 0.009, 0.03).translate(side * (outwards + 0.048 * size), y(height), L * at);
    lamp(repeater, indicator, { part: ofMirror });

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
        const { flare } = style;
        lip.push(
          ...out(0.034 + flare, -0.002),
          ...out(0.016 + flare * 0.5, 0.007 + flare),
          ...out(-0.003, 0.009 + flare),
          ...out(-0.008, -0.03),
        );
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
  return { group: joined(group, pieces), pieces };
}
