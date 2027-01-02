import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  type Material,
  Shape,
} from 'three';

import type { CarConfig } from '../config/index.js';
import { lerp, smoothstep } from '../physics/math.js';
import type { BodyPart, LampName } from '../state/carState.js';
import type { BodyMaterials, BodyShape, Projector, Side } from './bodyModel.js';
import type { LampMaterials } from './lamps.js';

/** What the two ends and the top of a body are drawn with. */
export interface BodyKit {
  readonly config: CarConfig;
  readonly shape: BodyShape;
  readonly project: Projector;
  readonly materials: BodyMaterials;
  readonly lamps: LampMaterials;
  /** Height in metres from a share of the height of the body. */
  readonly y: (fraction: number) => number;
  readonly add: (geometry: BufferGeometry, material: Material, name: string, part?: BodyPart | null) => unknown;
  readonly lamp: (
    geometry: BufferGeometry,
    name: LampName,
    options?: { readonly part?: BodyPart | null; readonly material?: Material },
  ) => void;
}
type Range = readonly [from: number, to: number];
type Draw = (kit: BodyKit) => void;

const SIDES = [1, -1] as const;
const indicatorOf = (side: 1 | -1): LampName => (side > 0 ? 'left' : 'right');

/** A rectangle on one end of the car: widths as shares of half the width, heights as shares of the body's. */
function plane(
  { project, shape, y }: BodyKit,
  end: Side,
  [x0, x1]: Range,
  [y0, y1]: Range,
  lift: number,
  /** How much higher the outer end is. */
  rise = 0,
): BufferGeometry {
  const across = Math.max(2, Math.ceil(Math.abs(x1 - x0) * 60)),
    up = Math.max(2, Math.ceil(Math.abs(y1 - y0) * 90));
  return project.panel(
    end,
    (u, v) => [shape.half * lerp(x0, x1, u), y(lerp(y0, y1, v) + rise * u * u)],
    across,
    up,
    lift,
  );
}

/** A disc, or a ring, on one end of the car. */
function disc(
  { project, shape, y }: BodyKit,
  end: Side,
  x: number,
  height: number,
  radius: number,
  lift: number,
  inner = 0,
): BufferGeometry {
  return project.panel(
    end,
    (u, v) => {
      const r = lerp(inner, radius, v),
        a = u * 2 * Math.PI;
      return [shape.half * x + r * Math.cos(a), y(height) + r * Math.sin(a)];
    },
    28,
    inner > 0 ? 1 : 4,
    lift,
  );
}

/** A line on the body, such as the gap around a bonnet, from place to place in metres. */
function line({ project, materials, add }: BodyKit, side: Side, points: readonly Range[]): void {
  for (let i = 0; i + 1 < points.length; i++) {
    const [a0, b0] = points[i]!,
      [a1, b1] = points[i + 1]!,
      across = Math.hypot(a1 - a0, b1 - b0),
      na = (-(b1 - b0) / across) * 0.003,
      nb = ((a1 - a0) / across) * 0.003;
    add(
      project.panel(
        side,
        (u, v) => [lerp(a0, a1, v) + na * (u * 2 - 1), lerp(b0, b1, v) + nb * (u * 2 - 1)],
        1,
        Math.max(4, Math.ceil(across / 0.05)),
        0.0015,
      ),
      materials.trim,
      'panel gap',
    );
  }
}

function exhausts({ shape, add, materials, y }: BodyKit, at: readonly number[], height: number, radius: number): void {
  for (const side of SIDES)
    for (const x of at)
      add(
        new CylinderGeometry(radius, radius, 0.12, 24, 1, true)
          .rotateX(Math.PI / 2)
          .translate(side * shape.half * x, y(height), -shape.length + 0.045),
        materials.chrome,
        'exhaust',
      );
}

/** A number plate: half a metre wide and a fifth as high. */
function plate(kit: BodyKit, end: 'front' | 'rear', height: number, part: BodyPart | null, width = 0.46): void {
  // From the left of whoever reads it.
  const half = ((end === 'front' ? 1 : -1) * width) / 2 / kit.shape.half,
    tall = width / 4.4 / kit.shape.tall;
  const geometry = plane(kit, end, [-half, half], [height - tall / 2, height + tall / 2], 0.014),
    position = geometry.getAttribute('position'),
    uv: number[] = [];
  for (let i = 0; i < position.count; i++)
    uv.push(
      position.getX(i) / (2 * half * kit.shape.half) + 0.5,
      (position.getY(i) - kit.y(height - tall / 2)) / (tall * kit.shape.tall),
    );
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  kit.add(geometry, kit.materials.plate, 'plate', part);
}

/** A third brake light at the top of the rear window. */
function highBrake(kit: BodyKit, [y0, y1]: Range, half = 0.17): void {
  kit.lamp(plane(kit, 'rear', [-half, half], [y0, y1], 0.01), 'brake', { material: kit.lamps.thirdBrake });
}

const fronts: Readonly<Record<CarConfig['visuals']['body'], Draw>> = {
  coupe(kit) {
    const { shape, project, materials, y, add, lamp } = kit,
      W = shape.half;
    for (const side of SIDES) {
      // Swept-back headlights: a dark housing with the high beam inside, the low beam next to it, the indicator at
      // the end and the daytime running light below. `u` runs outwards and `v` upwards.
      const headlamp = (u: number, v: number): readonly [number, number] => [
        side * W * lerp(0.42, 0.71, u),
        y(lerp(0.29, 0.337, v) + 0.03 * u ** 2),
      ];
      const unit = (name: LampName, [u0, u1]: Range, [v0, v1]: Range, columns: number): void =>
        lamp(
          project.panel('front', (u, v) => headlamp(lerp(u0, u1, u), lerp(v0, v1, v)), columns, 5, 0.011),
          name,
        );
      add(project.panel('front', headlamp, 30, 8, 0.008), materials.trim, 'headlamp housing');
      unit('highBeam', [0.04, 0.34], [0.36, 0.92], 12);
      unit('lowBeam', [0.38, 0.76], [0.36, 0.92], 14);
      unit(indicatorOf(side), [0.8, 0.97], [0.36, 0.92], 8);
      unit('drl', [0.03, 0.97], [0.08, 0.26], 30);
      add(
        project.panel(
          'front',
          (u, v) => [side * W * lerp(0.47, 0.66 - 0.03 * v, u), y(lerp(0.165, 0.235 + 0.012 * u, v))],
          14,
          8,
          0.006,
        ),
        materials.trim,
        'intake',
        'frontBumper',
      );
      lamp(plane(kit, 'front', [side * 0.5, side * 0.61], [0.178, 0.206], 0.014), 'frontFog', { part: 'frontBumper' });
    }
    add(
      project.panel(
        'front',
        (u, v) => [W * lerp(-0.4, 0.4, u) * (1 - 0.12 * v), y(lerp(0.165, 0.262, v))],
        40,
        10,
        0.006,
      ),
      materials.trim,
      'grille',
      'frontBumper',
    );
  },

  hatchback(kit) {
    const { shape, project, materials, y, add, lamp } = kit,
      W = shape.half;
    for (const side of SIDES) {
      const headlamp = (u: number, v: number): readonly [number, number] => [
        side * W * lerp(0.42, 0.79, u),
        y(lerp(0.335 + 0.03 * u, 0.405 + 0.05 * u, v)),
      ];
      const unit = (name: LampName, [u0, u1]: Range, [v0, v1]: Range, columns: number): void =>
        lamp(
          project.panel('front', (u, v) => headlamp(lerp(u0, u1, u), lerp(v0, v1, v)), columns, 6, 0.011),
          name,
        );
      add(project.panel('front', headlamp, 30, 10, 0.007), materials.trim, 'headlamp housing');
      unit('highBeam', [0.08, 0.36], [0.3, 0.84], 10);
      unit('lowBeam', [0.42, 0.74], [0.3, 0.84], 12);
      unit(indicatorOf(side), [0.8, 0.95], [0.3, 0.84], 8);
      unit('drl', [0.04, 0.96], [0.06, 0.2], 30);
      add(
        plane(kit, 'front', [side * 0.62, side * 0.79], [0.15, 0.25], 0.006, 0.02),
        materials.trim,
        'intake',
        'frontBumper',
      );
      lamp(plane(kit, 'front', [side * 0.64, side * 0.75], [0.175, 0.205], 0.014), 'frontFog', { part: 'frontBumper' });
    }
    add(plane(kit, 'front', [-0.4, 0.4], [0.352, 0.398], 0.006), materials.trim, 'upper grille');
    add(
      project.panel(
        'front',
        (u, v) => [W * lerp(-0.54, 0.54, u) * (1 - 0.16 * v), y(lerp(0.145, 0.262, v))],
        44,
        10,
        0.006,
      ),
      materials.trim,
      'grille',
      'frontBumper',
    );
    plate(kit, 'front', 0.3, null, 0.46);
  },

  rally(kit) {
    fronts.hatchback(kit);
    const { shape, materials, add, lamp } = kit,
      { length, half } = shape;
    // Four spotlights on a bar, which shine with the high beam.
    const z = length * 0.93,
      radius = 0.078,
      height = shape.section(0.93).at(-1)![1] + radius * 0.75;
    add(
      new CylinderGeometry(0.012, 0.012, half * 1.15, 8).rotateZ(Math.PI / 2).translate(0, height, z - 0.05),
      materials.trim,
      'lamp bar',
    );
    for (const x of [-0.46, -0.16, 0.16, 0.46]) {
      const at = [x * half * 1.05, height, z] as const;
      add(
        new CylinderGeometry(radius, radius * 0.7, 0.09, 24).rotateX(Math.PI / 2).translate(...at),
        materials.trim,
        'lamp housing',
      );
      lamp(
        new CylinderGeometry(radius * 0.88, radius * 0.88, 0.012, 24)
          .rotateX(Math.PI / 2)
          .translate(at[0], at[1], z + 0.046),
        'highBeam',
      );
    }
  },

  muscle(kit) {
    const { shape, project, materials, y, add, lamp } = kit,
      W = shape.half;
    // One dark mouth from side to side, with round lamps in it.
    add(
      project.panel(
        'front',
        (u, v) => [W * lerp(-0.8, 0.8, u) * (1 - 0.03 * v), y(lerp(0.375, 0.53, v))],
        70,
        10,
        0.005,
      ),
      materials.trim,
      'mouth',
    );
    for (const at of [0.366, 0.534])
      add(plane(kit, 'front', [-0.81, 0.81], [at, at + 0.011], 0.009), materials.chrome, 'chrome trim');
    for (const side of SIDES) {
      lamp(disc(kit, 'front', side * 0.67, 0.453, 0.074, 0.016), 'lowBeam');
      lamp(disc(kit, 'front', side * 0.67, 0.453, 0.087, 0.014, 0.078), 'drl');
      lamp(disc(kit, 'front', side * 0.47, 0.453, 0.062, 0.016), 'highBeam');
      add(disc(kit, 'front', side * 0.47, 0.453, 0.071, 0.014, 0.063), materials.chrome, 'chrome trim');
      lamp(plane(kit, 'front', [side * 0.6, side * 0.76], [0.285, 0.315], 0.011), indicatorOf(side));
      lamp(disc(kit, 'front', side * 0.66, 0.2, 0.05, 0.012), 'frontFog', { part: 'frontBumper' });
    }
    for (let i = 1; i < 4; i++) {
      const at = lerp(0.377, 0.534, i / 4);
      add(plane(kit, 'front', [-0.36, 0.36], [at, at + 0.006], 0.009), materials.chrome, 'grille bar');
    }
    add(
      project.panel(
        'front',
        (u, v) => [W * lerp(-0.52, 0.52, u) * (1 - 0.1 * v), y(lerp(0.15, 0.25, v))],
        44,
        8,
        0.006,
      ),
      materials.trim,
      'grille',
      'frontBumper',
    );
  },

  pickup(kit) {
    const { materials, add, lamp } = kit;
    add(plane(kit, 'front', [-0.52, 0.52], [0.3, 0.505], 0.006), materials.trim, 'mouth');
    for (const at of [0.295, 0.395, 0.5])
      add(
        plane(
          kit,
          'front',
          at === 0.395 ? [-0.52, 0.52] : [-0.535, 0.535],
          [at, at + (at === 0.395 ? 0.022 : 0.012)],
          0.012,
        ),
        materials.chrome,
        'grille bar',
      );
    for (const side of SIDES) {
      add(plane(kit, 'front', [side * 0.555, side * 0.885], [0.345, 0.5], 0.006), materials.trim, 'headlamp housing');
      lamp(plane(kit, 'front', [side * 0.6, side * 0.77], [0.432, 0.487], 0.012), 'highBeam');
      lamp(plane(kit, 'front', [side * 0.6, side * 0.77], [0.363, 0.42], 0.012), 'lowBeam');
      lamp(plane(kit, 'front', [side * 0.568, side * 0.588], [0.355, 0.49], 0.012), 'drl');
      lamp(plane(kit, 'front', [side * 0.79, side * 0.865], [0.363, 0.487], 0.012), indicatorOf(side));
      lamp(plane(kit, 'front', [side * 0.62, side * 0.75], [0.185, 0.22], 0.016), 'frontFog', { part: 'frontBumper' });
      // Hooks for towing.
      add(plane(kit, 'front', [side * 0.38, side * 0.44], [0.165, 0.2], 0.02), materials.chrome, 'hook', 'frontBumper');
    }
    add(plane(kit, 'front', [-0.84, 0.84], [0.165, 0.258], 0.008), materials.trim, 'grille', 'frontBumper');
    plate(kit, 'front', 0.215, 'frontBumper', 0.44);
  },
};

const rears: Readonly<Record<CarConfig['visuals']['body'], Draw>> = {
  coupe(kit) {
    const { shape, project, materials, y, add, lamp } = kit,
      W = shape.half;
    for (const side of SIDES) {
      lamp(plane(kit, 'rear', [side * 0.28, side * 0.42], [0.345, 0.362], 0.009), 'reverse');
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
      rear(indicatorOf(side), 0.625, 0.79);
    }
    exhausts(kit, [0.46, 0.57], 0.278, 0.036);
    highBrake(kit, [0.938, 0.95]);
    plate(kit, 'rear', 0.435, null);
    lamp(plane(kit, 'rear', [-0.07, 0.07], [0.262, 0.298], 0.016), 'rearFog', { part: 'rearBumper' });
    add(
      project.panel(
        'rear',
        (u, v) => [W * lerp(-0.64, 0.64, u) * (1 - 0.1 * v), y(lerp(0.232, 0.33, v))],
        48,
        10,
        0.006,
      ),
      materials.trim,
      'diffuser',
      'rearBumper',
    );
  },

  hatchback(kit) {
    const { shape, project, materials, y, add, lamp } = kit,
      W = shape.half;
    for (const side of SIDES) {
      add(plane(kit, 'rear', [side * 0.5, side * 0.845], [0.455, 0.57], 0.005), materials.trim, 'lamp housing');
      lamp(plane(kit, 'rear', [side * 0.67, side * 0.83], [0.517, 0.56], 0.01), 'brake');
      lamp(plane(kit, 'rear', [side * 0.67, side * 0.83], [0.466, 0.478], 0.01), 'tail');
      lamp(plane(kit, 'rear', [side * 0.67, side * 0.83], [0.484, 0.511], 0.01), indicatorOf(side));
      lamp(plane(kit, 'rear', [side * 0.52, side * 0.655], [0.517, 0.56], 0.01), 'tail');
      lamp(plane(kit, 'rear', [side * 0.52, side * 0.655], [0.466, 0.511], 0.01), 'reverse');
    }
    line(kit, 'rear', [
      [-W * 0.66, y(0.44)],
      [-W * 0.6, y(0.37)],
      [W * 0.6, y(0.37)],
      [W * 0.66, y(0.44)],
    ]);
    exhausts(kit, [0.5, 0.61], 0.262, 0.038);
    roofSpoiler(kit);
    highBrake(kit, [0.892, 0.903], 0.2);
    plate(kit, 'rear', 0.475, null);
    lamp(plane(kit, 'rear', [-0.07, 0.07], [0.25, 0.285], 0.016), 'rearFog', { part: 'rearBumper' });
    add(
      project.panel(
        'rear',
        (u, v) => [W * lerp(-0.7, 0.7, u) * (1 - 0.1 * v), y(lerp(0.225, 0.315, v))],
        48,
        10,
        0.006,
      ),
      materials.trim,
      'diffuser',
      'rearBumper',
    );
  },

  rally(kit) {
    rears.hatchback(kit);
    const { config, shape, materials, add } = kit,
      { chassis, tires } = config,
      thin = 0.008;
    // Flaps that keep stones off the cars behind.
    for (const side of SIDES)
      for (const axle of ['front', 'rear'] as const) {
        const { radius, width } = tires[axle],
          x = (axle === 'front' ? chassis.trackFront : chassis.trackRear) / 2,
          z = ((axle === 'front' ? 1 : -1) * chassis.wheelbase) / 2 - radius * 1.13 - 0.05,
          top = shape.low + 0.06,
          bottom = 0.07;
        add(
          new BoxGeometry(width * 1.15, top - bottom, thin).translate(side * (x + 0.01), (top + bottom) / 2, z),
          materials.trim,
          'mud flap',
        );
      }
  },

  muscle(kit) {
    const { shape, project, materials, y, add, lamp } = kit,
      W = shape.half;
    add(plane(kit, 'rear', [-0.84, 0.84], [0.475, 0.625], 0.005), materials.trim, 'mouth');
    for (const at of [0.468, 0.624])
      add(plane(kit, 'rear', [-0.85, 0.85], [at, at + 0.009], 0.009), materials.chrome, 'chrome trim');
    for (const side of SIDES) {
      // Three upright bars on each side.
      const bar = (name: LampName, x: number): void =>
        lamp(plane(kit, 'rear', [side * x, side * (x + 0.095)], [0.492, 0.608], 0.011), name);
      bar('brake', 0.715);
      bar('tail', 0.595);
      bar(indicatorOf(side), 0.475);
      lamp(plane(kit, 'rear', [side * 0.3, side * 0.43], [0.492, 0.52], 0.011), 'reverse');
    }
    exhausts(kit, [0.5, 0.6], 0.262, 0.04);
    lipSpoiler(kit);
    highBrake(kit, [0.93, 0.942], 0.15);
    plate(kit, 'rear', 0.395, null);
    lamp(plane(kit, 'rear', [-0.07, 0.07], [0.25, 0.285], 0.016), 'rearFog', { part: 'rearBumper' });
    add(
      project.panel(
        'rear',
        (u, v) => [W * lerp(-0.68, 0.68, u) * (1 - 0.08 * v), y(lerp(0.225, 0.315, v))],
        48,
        10,
        0.006,
      ),
      materials.trim,
      'diffuser',
      'rearBumper',
    );
  },

  pickup(kit) {
    const { shape, materials, y, add, lamp } = kit,
      W = shape.half;
    for (const side of SIDES) {
      add(plane(kit, 'rear', [side * 0.79, side * 0.925], [0.33, 0.58], 0.005), materials.trim, 'lamp housing');
      lamp(plane(kit, 'rear', [side * 0.805, side * 0.91], [0.495, 0.57], 0.011), 'brake');
      lamp(plane(kit, 'rear', [side * 0.805, side * 0.91], [0.44, 0.488], 0.011), indicatorOf(side));
      lamp(plane(kit, 'rear', [side * 0.805, side * 0.91], [0.395, 0.433], 0.011), 'reverse');
      lamp(plane(kit, 'rear', [side * 0.805, side * 0.91], [0.34, 0.388], 0.011), 'tail');
    }
    // The tailgate and its handle.
    line(kit, 'rear', [
      [-W * 0.75, y(0.59)],
      [-W * 0.75, y(0.33)],
      [W * 0.75, y(0.33)],
      [W * 0.75, y(0.59)],
    ]);
    add(plane(kit, 'rear', [-0.13, 0.13], [0.53, 0.565], 0.008), materials.trim, 'tailgate handle');
    add(plane(kit, 'rear', [-0.88, 0.88], [0.205, 0.29], 0.012), materials.chrome, 'diffuser', 'rearBumper');
    plate(kit, 'rear', 0.247, 'rearBumper', 0.44);
    lamp(plane(kit, 'rear', [-0.5, -0.38], [0.225, 0.255], 0.018), 'rearFog', { part: 'rearBumper' });
    highBrake(kit, [0.945, 0.957], 0.1);
  },
};

/** A wing seen from the side, thick in front and thin behind, as wide as `span`. */
function foil(span: number, chord: number, thick: number): BufferGeometry {
  const profile = new Shape();
  profile.moveTo(chord * 0.3, 0);
  profile.bezierCurveTo(chord * 0.3, thick, 0, thick * 1.1, -chord * 0.7, thick * 0.55);
  profile.lineTo(-chord * 0.7, thick * 0.2);
  profile.closePath();
  return new ExtrudeGeometry(profile, { depth: span, bevelEnabled: false, curveSegments: 10 })
    .rotateY(-Math.PI / 2)
    .translate(span / 2, 0, 0);
}

/** Carries the roof on over the rear window. */
function roofSpoiler({ config, shape, materials, add }: BodyKit): void {
  const at = shape.style.rearWindow[1] + 0.02,
    outline = shape.section(at),
    edge = outline.at(-7)![0],
    top = outline.at(-1)![1],
    rally = config.visuals.body === 'rally',
    chord = rally ? 0.3 : 0.25;
  add(
    foil(edge * 2, chord, 0.03)
      .rotateX(rally ? 0.12 : 0.02)
      .translate(0, top - 0.02, at * shape.length - chord * 0.3),
    materials.paint,
    'spoiler',
  );
  if (!rally) return;
  // A second wing above it, on two plates.
  const height = top + 0.13,
    z = at * shape.length - 0.2;
  add(
    foil(edge * 2.05, 0.27, 0.026)
      .rotateX(0.16)
      .translate(0, height, z),
    materials.trim,
    'spoiler',
  );
  for (const side of SIDES)
    add(new BoxGeometry(0.014, 0.19, 0.25).translate(side * edge, height - 0.06, z - 0.05), materials.paint, 'spoiler');
}

/** Turns the end of the boot up a little. */
function lipSpoiler({ shape, materials, add }: BodyKit): void {
  const outline = shape.section(-0.965),
    edge = outline.at(-8)!;
  add(
    foil(edge[0] * 1.9, 0.14, 0.04)
      .rotateX(0.1)
      .translate(0, outline.at(-1)![1] - 0.022, -0.955 * shape.length),
    materials.paint,
    'spoiler',
  );
}

/** Lines, scoops and stripes on bonnet, roof and boot. */
function bonnet(kit: BodyKit, [back, front]: Range, half: Range): void {
  const { length: L, half: W } = kit.shape;
  for (const side of SIDES)
    line(kit, 'top', [
      [side * W * half[0], L * back],
      [side * W * half[1], L * front],
    ]);
  line(kit, 'top', [
    [-W * half[1], L * front],
    [W * half[1], L * front],
  ]);
}

/** A bump on the top of the car with a dark mouth in front. */
function scoop(kit: BodyKit, [back, front]: Range, half: number, height: number): void {
  const { project, shape, materials, add } = kit,
    { length: L, half: W } = shape;
  const rise = (v: number): number => smoothstep(0, 0.75, v);
  add(
    project.panel(
      'top',
      (u, v) => [W * half * (u * 2 - 1), L * lerp(back, front, Math.min(1, v * 1.04))],
      20,
      26,
      (u, v) => (v > 0.985 ? -0.01 : height * rise(v) * smoothstep(0, 0.22, 0.5 - Math.abs(u - 0.5)) - 0.002),
    ),
    materials.paint,
    'scoop',
  );
  const z = L * front,
    ground = shape.section(front).at(-1)![1];
  add(
    new BoxGeometry(W * half * 1.3, height * 0.55, 0.02).translate(0, ground + height * 0.45, z - 0.001),
    materials.trim,
    'scoop mouth',
  );
}

function stripes(kit: BodyKit): void {
  const { config, shape, project, materials, add } = kit,
    { length: L, half: W, style } = shape;
  if (!config.visuals.stripes) return;
  const roof: Range = [style.rearWindow[1] + 0.005, style.windscreen[0] - 0.005],
    parts: readonly Range[] = [
      ...(style.bed ? [] : [[-0.985, style.rearWindow[0] - 0.01] as const]),
      roof,
      [style.windscreen[1] + 0.02, 0.985],
    ];
  for (const side of SIDES)
    for (const [back, front] of parts)
      if (front - back > 0.02)
        add(
          project.panel(
            'top',
            (u, v) => [side * W * lerp(0.05, 0.2, u), L * lerp(back, front, v)],
            4,
            Math.ceil((front - back) * 170),
            0.0025,
          ),
          materials.stripes,
          'stripe',
        );
}

const tops: Readonly<Record<CarConfig['visuals']['body'], Draw>> = {
  coupe: (kit) => bonnet(kit, [0.385, 0.9], [0.66, 0.6]),
  hatchback: (kit) => bonnet(kit, [0.475, 0.93], [0.7, 0.58]),
  rally(kit) {
    tops.hatchback(kit);
    scoop(kit, [-0.16, 0.06], 0.2, 0.085);
  },
  muscle(kit) {
    bonnet(kit, [0.28, 0.955], [0.68, 0.7]);
    scoop(kit, [0.33, 0.66], 0.24, 0.05);
  },
  pickup: (kit) => bonnet(kit, [0.39, 0.94], [0.74, 0.72]),
};

export const drawFront: Draw = (kit) => fronts[kit.config.visuals.body](kit);
export const drawRear: Draw = (kit) => rears[kit.config.visuals.body](kit);
export const drawTop: Draw = (kit) => {
  tops[kit.config.visuals.body](kit);
  stripes(kit);
};
