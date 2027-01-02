import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  type Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  type Material,
  Mesh,
  MeshStandardMaterial,
  Shape,
  TorusGeometry,
  Vector2,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { BrakeConfig, CarConfig, TireConfig } from '../config/index.js';
import type { FlatSpots } from '../physics/FlatSpots.js';
import { clamp, smoothstep } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import { CoatLook } from './coatLook.js';
import { GROOVE_HALF, GROOVES, SIDEWALL, TILES, TREAD_HALF, treadShade, TreadTexture } from './treadTexture.js';

const AROUND = 72;
/** Flat spots are a few millimetres deep. Drawn like that nobody would see them, so they are drawn deeper. */
const SHOWN_DEPTH = 5,
  MOST_SHOWN = 0.03;
/** How much lighter a fresh flat spot is than the sidewall. */
const SCUFF = [16, 14.5, 13] as const;
/** Depth of the grooves in a new tire, in metres. */
const GROOVE_DEPTH = 0.008;
/** Where a burst tire is torn open: the angle in radians, half the length of the tear, and its depth as a share of the sidewall. */
const TEARS = [
  [0.9, 0.34, 0.62],
  [3.1, 0.16, 0.35],
  [4.6, 0.24, 0.5],
] as const;
/** Turning further than this between two pictures, in radians, the pattern would flicker, so it smears. */
const SMEAR_FROM = Math.PI / TILES / 2;

interface ProfilePoint {
  readonly x: number;
  readonly r: number;
  readonly nx: number;
  readonly nr: number;
}

/** A tire whose tread flattens on the road and wears off, and whose sidewalls lean under side force. */
export class TireMesh extends Mesh<BufferGeometry, MeshStandardMaterial> {
  /** From the inner bead, up the sidewall, across the grooved tread and down again. */
  private profile: readonly ProfilePoint[] = [];
  private readonly texture = new TreadTexture();
  private readonly rubber: Color;
  private readonly coat: CoatLook;
  /** How full of dirt or snow its tread is, and the colour of that. */
  private readonly stuck = { amount: 0, color: '#000000' };
  private lastKey = '';
  private shape = -1;
  /** Goes up whenever something about the tire changes that turns with it. */
  private revision = 0;
  private tread: readonly [number, number, number] = [0, 0, 0];
  private torn = false;
  private stale = true;
  private rotationBefore = 0;
  /** Around the tire: tread missing in metres, angle of the flat face there, and how scuffed it is. */
  private readonly worn = Array.from({ length: AROUND + 1 }, () => ({ missing: 0, face: 0, scuff: 0 }));

  /** Uses a copy of the material, because each tire wears by itself. */
  constructor(
    private readonly tire: TireConfig,
    material: MeshStandardMaterial,
  ) {
    const { radius: R, width: w } = tire,
      half = w / 2;
    const profile = profileOf(tire, [0, 0, 0]);
    const geometry = new BufferGeometry(),
      count = (AROUND + 1) * profile.length,
      index: number[] = [],
      uv = new Float32Array(count * 2);
    for (let i = 0; i <= AROUND; i++)
      for (let j = 0; j < profile.length; j++) {
        uv.set([(i / AROUND) * TILES, acrossPicture(profile[j]!, tire)], (i * profile.length + j) * 2);
        if (i === AROUND || j === profile.length - 1) continue;
        const a = i * profile.length + j,
          b = a + profile.length;
        index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    geometry.setIndex(index);
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('uv', new BufferAttribute(uv, 2));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 3).fill(1), 3));
    super(geometry, material.clone());
    this.rubber = material.color.clone();
    // The texture has the colour of the rubber in it.
    this.material.color.set('#ffffff');
    this.coat = new CoatLook(this.material);
    this.wearTo([0, 0, 0], false);
    this.pose(0, 0, 0, 0);
    geometry.computeBoundingSphere();
    geometry.boundingSphere!.radius = Math.hypot(R, half) * 1.15;
  }

  /**
   * Shows how used the tire is.
   * @param tread wear on its right edge, in the middle and on its left edge, as `Tire.tread` has it for a left wheel
   * @param torn whether it has burst
   */
  wearTo(tread: readonly [number, number, number], torn: boolean): void {
    // In steps too small to see, because drawing it takes a moment.
    const next = tread.map((t) => Math.round(t * 80) / 80) as [number, number, number];
    const same = this.profile.length > 0 && next.every((t, i) => t === this.tread[i]);
    if (same && torn === this.torn) return;
    this.torn = torn;
    this.stale = true;
    if (same) return;
    this.tread = next;
    const { baldAt } = this.tire.wear,
      [right, middle, left] = next;
    this.texture.draw(this.rubber, [left, middle, right], baldAt);
    this.profile = profileOf(this.tire, next);
  }

  /** Shows this much dirt or snow on it from the next pose on, from 0 to 1. */
  cover(amount: number, color = this.stuck.color): void {
    this.stuck.amount = amount;
    this.stuck.color = color;
  }

  override dispose(): void {
    this.texture.dispose();
    this.material.dispose();
  }

  /**
   * @param squash how far the contact patch is pushed in, in metres
   * @param lean sideways shift of the contact patch, towards +x
   * @param tilt camber in radians, so the flat spot lies on the road
   * @param rotation wheel spin in radians
   * @param spots flat spots, which turn with the wheel
   */
  pose(squash: number, lean: number, tilt: number, rotation: number, spots?: FlatSpots): void {
    const { sharp, smeared } = this.texture,
      turned = Math.abs(rotation - this.rotationBefore),
      look = turned > SMEAR_FROM ? smeared : sharp;
    this.rotationBefore = rotation;
    this.coat.show(this.stuck.amount, this.stuck.color, turned, look === smeared);
    this.material.map = look.map;
    this.material.bumpMap = look.bump;
    if (this.stale || (spots && spots.version !== this.shape)) this.wear(spots);
    const key = `${squash.toFixed(4)}|${lean.toFixed(4)}|${tilt.toFixed(3)}|${rotation.toFixed(3)}|${this.revision}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    const { radius: R, rimRadius: rim } = this.tire,
      { profile } = this;
    const position = this.geometry.getAttribute('position') as BufferAttribute,
      normal = this.geometry.getAttribute('normal') as BufferAttribute;
    const p = position.array as Float32Array,
      n = normal.array as Float32Array;
    const floor = R - squash,
      slope = Math.tan(tilt);
    for (let i = 0, o = 0; i <= AROUND; i++) {
      const own = (i / AROUND) * Math.PI * 2,
        angle = own - rotation,
        sin = Math.sin(angle),
        cos = Math.cos(angle);
      const { missing, face } = this.worn[i]!,
        // A flat face looks one way all over.
        nsin = missing > 0 ? Math.sin(face - rotation) : sin,
        ncos = missing > 0 ? Math.cos(face - rotation) : cos;
      for (const point of profile) {
        let x = point.x,
          y = -point.r * cos;
        const height = (point.r - rim) / (R - rim),
          lost = missing > 0 ? missing * smoothstep(0.55, 0.95, height) : 0,
          z = (point.r - lost) * sin;
        const below = -y - (floor - slope * x);
        // The patch shifts as a whole and blends out around the tire.
        const near = smoothstep(0.35, 1, cos) * height;
        x += lean * near;
        // What lies on the road stays there, although the spot is drawn deeper than it is.
        if (below > 0) y += below;
        else y += lost * cos;
        x +=
          Math.sign(point.x) *
          Math.min(0.05, squash * 1.1) *
          smoothstep(0.6, 1, cos) *
          Math.sin(Math.PI * clamp(height, 0, 1));
        p[o] = x;
        p[o + 1] = y;
        p[o + 2] = z;
        n[o] = point.nx;
        n[o + 1] = -point.nr * ncos;
        n[o + 2] = point.nr * nsin;
        o += 3;
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
  }

  /** Works out where rubber is missing, and scuffs it there. */
  private wear(spots?: FlatSpots): void {
    this.stale = false;
    this.revision++;
    this.shape = spots?.version ?? -1;
    const { radius: R, rimRadius: rim } = this.tire,
      wall = R - rim,
      color = this.geometry.getAttribute('color');
    // Tread that is grey already has less far to go.
    const shade = treadShade(Math.max(...this.tread) / this.tire.wear.baldAt);
    this.worn.forEach((at, i) => {
      const own = (i / AROUND) * Math.PI * 2;
      at.missing = at.scuff = 0;
      for (const { angle, depth } of spots?.faces ?? []) {
        const cos = Math.cos(own - angle),
          shown = Math.min(depth * SHOWN_DEPTH, MOST_SHOWN, wall * 0.4);
        const missing = cos > 0 ? R - (R - shown) / cos : 0;
        if (missing <= at.missing) continue;
        at.missing = missing;
        at.face = angle;
        at.scuff = smoothstep(0, 0.0015, depth) * smoothstep(0, 0.3, missing / shown);
      }
      for (const [angle, half, depth] of this.torn ? TEARS : []) {
        // Every other step sticks out, which makes the edge ragged.
        const off = Math.abs(own - angle) / half,
          missing = off < 1 ? wall * depth * (1 - off ** 2) * (i % 2 ? 1 : 0.6) : 0;
        if (missing <= at.missing) continue;
        at.missing = missing;
        at.face = own;
        at.scuff = 0.12;
      }
      this.profile.forEach((point, j) => {
        const worn = at.scuff * smoothstep(0.8, 0.97, (point.r - rim) / wall);
        color.setXYZ(
          i * this.profile.length + j,
          1 + (Math.max(1, SCUFF[0] / shade) - 1) * worn,
          1 + (Math.max(1, SCUFF[1] / shade) - 1) * worn,
          1 + (Math.max(1, SCUFF[2] / shade) - 1) * worn,
        );
      });
    });
    color.needsUpdate = true;
  }
}

/** The cross-section of a tire. Its grooves get shallower as the tread wears off. */
function profileOf(
  { radius: R, rimRadius: rim, width: w, wear: { baldAt } }: TireConfig,
  [right, middle, left]: readonly [number, number, number],
): readonly ProfilePoint[] {
  const points: [number, number][] = [
    [-0.4, 0],
    [-0.5, 0.3],
    [-0.515, 0.55],
    [-0.49, 0.84],
    [-0.45, 0.965],
    [-0.4, 0.995],
  ].map(([x, t]) => [x! * w, rim + (R - rim) * t!]);
  GROOVES.forEach((x, i) => {
    const bottom = R - GROOVE_DEPTH * (1 - clamp([right, middle, left][i]! / baldAt, 0, 1));
    points.push(
      [(x - GROOVE_HALF * 1.25) * w, R],
      [(x - GROOVE_HALF * 0.75) * w, bottom],
      [(x + GROOVE_HALF * 0.75) * w, bottom],
      [(x + GROOVE_HALF * 1.25) * w, R],
    );
  });
  points.push(
    ...points
      .slice(0, 6)
      .reverse()
      .map(([x, r]): [number, number] => [-x, r]),
  );
  return points.map(([x, r], i) => {
    const a = points[Math.max(0, i - 1)]!,
      b = points[Math.min(points.length - 1, i + 1)]!;
    const tx = b[0] - a[0],
      tr = b[1] - a[1],
      length = Math.hypot(tx, tr) || 1;
    return { x, r, nx: -tr / length, nr: tx / length };
  });
}

/** Where a point of the cross-section lies in the picture of the tread, from 0 to 1. */
function acrossPicture({ x, r }: ProfilePoint, { radius: R, rimRadius: rim, width }: TireConfig): number {
  const t = x / width / TREAD_HALF;
  if (Math.abs(t) <= 1.0001 && r > (R + rim) / 2) return 0.5 + t * (0.5 - SIDEWALL);
  const edge = (SIDEWALL * (r - rim)) / (R - rim);
  return x < 0 ? edge : 1 - edge;
}

/** From the middle of a rim to either of its edges, as a share of the width of the tire. */
export const RIM_HALF = 0.43;

/** A ten-spoke rim: what looks the same at any angle, and the spokes. The outer face points towards +x. */
function rimGeometry(tire: TireConfig): { readonly barrel: BufferGeometry; readonly spokes: BufferGeometry } {
  const r = tire.rimRadius + 0.004,
    half = tire.width * RIM_HALF;
  const lathe = (points: readonly (readonly [number, number])[]): BufferGeometry =>
    new LatheGeometry(
      points.map(([radius, x]) => new Vector2(radius, x)),
      48,
    ).rotateZ(-Math.PI / 2);
  const spokes: BufferGeometry[] = [];
  const barrel: BufferGeometry[] = [
    lathe([
      [r, -half],
      [r * 0.93, -half * 0.9],
      [r * 0.9, -half * 0.3],
      [r * 0.9, half * 0.7],
      [r * 0.95, half * 0.92],
      [r + 0.006, half],
      [r + 0.002, half * 1.05],
      [r * 0.95, half],
      [r * 0.9, half * 0.78],
    ]),
    new CylinderGeometry(r * 0.2, r * 0.24, half * 0.5, 24).rotateZ(-Math.PI / 2).translate(half * 0.62, 0, 0),
    new TorusGeometry(r * 0.96, 0.006, 8, 48).rotateY(Math.PI / 2).translate(half * 1.0, 0, 0),
  ];
  const spoke = new Shape();
  spoke.moveTo(-0.019, r * 0.14);
  spoke.lineTo(-0.011, r * 0.94);
  spoke.lineTo(0.011, r * 0.94);
  spoke.lineTo(0.019, r * 0.14);
  spoke.closePath();
  for (let i = 0; i < 5; i++)
    for (const side of [-1, 1]) {
      const g = new ExtrudeGeometry(spoke, {
        depth: 0.022,
        bevelEnabled: true,
        bevelSize: 0.004,
        bevelThickness: 0.004,
        bevelSegments: 1,
      });
      // Dish the spokes inwards at the hub.
      g.rotateZ(side * 0.11)
        .rotateX(0.045)
        .rotateY(Math.PI / 2)
        .translate(half * 0.62, 0, 0)
        .rotateX((i / 5) * Math.PI * 2);
      spokes.push(g);
    }
  const merge = (parts: readonly BufferGeometry[]): BufferGeometry => {
    const merged = mergeGeometries(
      parts.map((g) => {
        const flat = g.index ? g.toNonIndexed() : g;
        flat.deleteAttribute('uv');
        flat.clearGroups();
        return flat;
      }),
    );
    if (!merged) throw new Error('Could not build the rim');
    return merged;
  };
  return { barrel: merge(barrel), spokes: merge(spokes) };
}

/** What ten turning spokes look like to the eye: a disc, denser towards the hub where they are closer together. */
function smearGeometry(tire: TireConfig): BufferGeometry {
  const r = tire.rimRadius + 0.004,
    x = tire.width * RIM_HALF * 0.62 + 0.011;
  const geometry = new LatheGeometry(
    [0.2, 0.35, 0.5, 0.7, 0.92].map((k) => new Vector2(r * k, x + r * k * 0.045)),
    48,
  ).rotateZ(-Math.PI / 2);
  const position = geometry.getAttribute('position'),
    colors = new Float32Array(position.count * 4).fill(1);
  for (let i = 0; i < position.count; i++) {
    const around = 2 * Math.PI * Math.hypot(position.getY(i), position.getZ(i));
    colors[i * 4 + 3] = Math.min(0.9, (10 * 0.04) / around);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 4));
  return geometry;
}

/**
 * Spokes turning this far between two pictures seem to stand still or to turn backwards, because they
 * come to lie where others were. They blur before that.
 */
const BLUR_FROM = 0.25,
  BLUR_FULL = 0.55;

/** Spokes that melt into a disc when the wheel spins fast. */
export class Spokes extends Group {
  private readonly sharp: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly smear: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly materials: readonly Material[];
  private rotationBefore: number | null = null;
  private turn = 0;

  constructor(tire: TireConfig, spokes: BufferGeometry, rim: MeshStandardMaterial) {
    super();
    // Each wheel blurs on its own, so it needs its own materials.
    const own = rim.clone(),
      faint = rim.clone();
    own.transparent = faint.transparent = faint.vertexColors = true;
    faint.depthWrite = false;
    this.materials = [own, faint];
    this.sharp = new Mesh(spokes, own);
    this.smear = new Mesh(smearGeometry(tire), faint);
    this.sharp.castShadow = this.sharp.receiveShadow = this.smear.receiveShadow = true;
    this.add(this.sharp, this.smear);
    this.pose(0);
  }

  /** How blurred the spokes are, 0 to 1. */
  get blur(): number {
    return smoothstep(BLUR_FROM, BLUR_FULL, this.turn);
  }

  /** The wheel is about to jump to another angle, which is no fast turn. */
  jump(): void {
    this.rotationBefore = null;
    this.turn = 0;
  }

  /** Call once per picture with the wheel's rotation in radians. */
  pose(rotation: number): void {
    const turned = this.rotationBefore === null ? 0 : Math.abs(rotation - this.rotationBefore);
    this.rotationBefore = rotation;
    // Evens out pictures that come early or late.
    this.turn += (turned - this.turn) * 0.5;
    const { blur } = this;
    this.sharp.material.opacity = 1 - blur;
    // Half-faded spokes must not hide the disc behind them.
    this.sharp.material.depthWrite = blur === 0;
    this.smear.material.opacity = blur;
    this.sharp.visible = blur < 1;
    this.smear.visible = blur > 0;
  }
}

function discGeometry(brake: BrakeConfig, tire: TireConfig): BufferGeometry {
  const r = Math.min(brake.discRadius, tire.rimRadius * 0.84),
    t = 0.014;
  return new LatheGeometry(
    [
      [r * 0.55, -t],
      [r, -t],
      [r, t],
      [r * 0.55, t],
      [r * 0.5, t + 0.03],
      [r * 0.2, t + 0.03],
    ].map(([a, b]) => new Vector2(a, b)),
    48,
  ).rotateZ(-Math.PI / 2);
}

/** Standard, Physical, Lambert, Phong and Toon materials all qualify. */
export type GlowMaterial = Material & { color: Color; emissive: Color; emissiveIntensity: number };
export const canGlow = (material: Material): material is GlowMaterial =>
  'emissive' in material && 'color' in material && 'emissiveIntensity' in material;

export interface WheelModel {
  /** Steers, leans and travels with the hub. */
  readonly hub: Group;
  /** Spins. */
  readonly spinner: Group;
  readonly tire: TireMesh | null;
  readonly spokes: Spokes | null;
  /** Materials that light up with the brake, and their cold colour. */
  readonly glowing: readonly { readonly material: GlowMaterial; readonly color: Color }[];
}

export type WheelMaterials = {
  readonly rubber: MeshStandardMaterial;
  readonly rim: MeshStandardMaterial;
  readonly caliper: MeshStandardMaterial;
};

export function createWheelMaterials(config: CarConfig): WheelMaterials {
  return {
    rubber: new MeshStandardMaterial({ vertexColors: true, color: '#141416', roughness: 0.92, side: DoubleSide }),
    rim: new MeshStandardMaterial({ color: config.visuals.rim, metalness: 0.85, roughness: 0.3, side: DoubleSide }),
    caliper: new MeshStandardMaterial({ color: config.visuals.caliper, metalness: 0.2, roughness: 0.45 }),
  };
}

export function createWheelModel(wheel: Wheel, materials: WheelMaterials): WheelModel {
  const hub = new Group(),
    spinner = new Group(),
    { tireConfig, brake, side } = wheel;
  // Each disc glows on its own, so it needs its own material.
  const disc = new Mesh(
    discGeometry(brake, tireConfig),
    new MeshStandardMaterial({ color: '#8b8d90', metalness: 0.9, roughness: 0.42, side: DoubleSide }),
  );
  const geometry = rimGeometry(tireConfig),
    rim = new Mesh(geometry.barrel, materials.rim),
    spokes = new Spokes(tireConfig, geometry.spokes, materials.rim),
    tire = new TireMesh(tireConfig, materials.rubber);
  const r = Math.min(brake.discRadius, tireConfig.rimRadius * 0.84);
  const caliper = new Mesh(new BoxGeometry(0.075, r * 0.95, r * 0.4), materials.caliper);
  caliper.position.set(0, r * 0.12, -r * 0.82 * (wheel.axle === 'front' ? 1 : -1));
  caliper.rotation.x = wheel.axle === 'front' ? 0.15 : -0.15;
  if (side < 0) {
    rim.rotation.y = spokes.rotation.y = Math.PI;
    disc.rotation.y = Math.PI;
  }
  for (const mesh of [disc, rim, tire, caliper]) mesh.castShadow = mesh.receiveShadow = true;
  spinner.add(rim, spokes, disc);
  hub.add(spinner, tire, caliper);
  return { hub, spinner, tire, spokes, glowing: [{ material: disc.material, color: disc.material.color.clone() }] };
}
