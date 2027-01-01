import {
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';

/** Moves the leaves. Advance it by the time that passes. */
export const breeze = { value: 0 };

function createRandom(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

function picture(size: number, draw: (c: CanvasRenderingContext2D, random: () => number) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, createRandom(5));
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** A twig full of leaves. */
const leaves = (): CanvasTexture =>
  picture(256, (c, random) => {
    for (let i = 0; i < 420; i++) {
      const r = 112 * Math.sqrt(random()),
        a = random() * 6.283,
        // Darker inside and below, where the sky does not reach.
        light = 20 + 20 * random() + 10 * (r / 112) - 5 * Math.sin(a);
      c.save();
      c.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r * 0.92);
      c.rotate(random() * 6.283);
      c.fillStyle = `hsl(${78 + random() * 26},${30 + random() * 18}%,${light}%)`;
      c.beginPath();
      c.ellipse(0, 0, 5 + random() * 6, 3 + random() * 3, 0, 0, 7);
      c.fill();
      c.restore();
    }
  });

/** A branch of a fir, from the trunk at the bottom to its tip at the top. */
const needles = (): CanvasTexture =>
  picture(256, (c, random) => {
    const twig = (x: number, y: number, angle: number, length: number, depth: number): void => {
      const steps = Math.max(4, Math.round(length / 3));
      for (let i = 0; i < steps; i++) {
        const t = i / steps,
          px = x + Math.sin(angle) * length * t,
          py = y - Math.cos(angle) * length * t;
        for (const side of [-1, 1]) {
          const a = angle + side * (0.7 + random() * 0.5),
            long = (9 + random() * 7) * (1 - 0.5 * t);
          c.strokeStyle = `hsl(${104 + random() * 34},${24 + random() * 16}%,${19 + random() * 17 + 8 * t}%)`;
          c.lineWidth = 2.2;
          c.beginPath();
          c.moveTo(px, py);
          c.lineTo(px + Math.sin(a) * long, py - Math.cos(a) * long);
          c.stroke();
        }
        if (depth > 0 && i % 4 === 2)
          for (const side of [-1, 1])
            twig(px, py, angle + side * (0.85 - 0.25 * t), length * 0.5 * (1.05 - t), depth - 1);
      }
      c.strokeStyle = '#3a2c20';
      c.lineWidth = 1 + depth * 1.5;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.sin(angle) * length * 0.9, y - Math.cos(angle) * length * 0.9);
      c.stroke();
    };
    twig(128, 252, 0, 236, 2);
  });

/** Square cards, each with a place, a turn, a size, and the direction that it is lit from. */
class Cards {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly color: number[] = [];
  private readonly index: number[] = [];

  add(at: Vector3, turn: Quaternion, wide: number, tall: number, lit: Vector3, shade: number, fromFoot = false): void {
    const first = this.position.length / 3,
      p = new Vector3();
    for (const [x, y] of [
      [-0.5, 0],
      [0.5, 0],
      [-0.5, 1],
      [0.5, 1],
    ] as const) {
      p.set(x * wide, (fromFoot ? y : y - 0.5) * tall, 0)
        .applyQuaternion(turn)
        .add(at);
      this.position.push(p.x, p.y, p.z);
      this.normal.push(lit.x, lit.y, lit.z);
      this.uv.push(x + 0.5, y);
      this.color.push(shade, shade, shade);
    }
    this.index.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** Foliage that lets a little sun through and moves with the breeze. Its instances may have colours. */
function foliage(map: CanvasTexture, sway: number): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    map,
    vertexColors: true,
    roughness: 1,
    envMapIntensity: 0.6,
    side: DoubleSide,
    // Less than half, because leaves get fewer with every smaller copy of the picture.
    alphaTest: 0.32,
    alphaToCoverage: true,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms['breeze'] = breeze;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float breeze;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 root = instanceMatrix[3].xyz;
        float gust = sin(breeze * 0.9 + root.x * 0.03 + root.z * 0.02) * 0.5 + 0.7;
        transformed.xz += vec2(0.8, 0.45) * gust * ${sway.toFixed(3)} * (position.y * 0.35 * sin(breeze * 1.6 + root.x) * 0.3
          + sin(breeze * 3.1 + position.x * 2.3 + position.y * 1.7 + root.z));`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      // Both sides of a leaf are as bright as the crown is there.
      'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;',
    );
  };
  material.customProgramCacheKey = () => `foliage ${sway}`;
  return material;
}

export interface Kind {
  readonly trunk: BufferGeometry;
  readonly crown: BufferGeometry;
  readonly leaves: MeshStandardMaterial;
  /** A simple shape for the shadow. */
}

/** About 9 m tall, with branches that droop. */
export function fir(): Kind {
  const cards = new Cards(),
    random = createRandom(3),
    euler = new Quaternion(),
    tilt = new Quaternion(),
    x = new Vector3(1, 0, 0),
    y = new Vector3(0, 1, 0);
  const whorls = 17;
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1),
      height = 0.9 + 7.4 * t ** 0.95,
      reach = 2.9 * (1 - t) ** 0.9 + 0.5,
      count = Math.round(9 - 4 * t);
    for (let k = 0; k < count; k++) {
      const a = (k / count) * 6.283 + i * 1.3 + random() * 0.4,
        droop = 1.75 - 0.95 * t + (random() - 0.5) * 0.2;
      euler.setFromAxisAngle(y, a).multiply(tilt.setFromAxisAngle(x, droop));
      const lit = new Vector3(Math.sin(a) * 0.75, 0.66, Math.cos(a) * 0.75).normalize();
      cards.add(
        new Vector3(0, height, 0),
        euler,
        reach * 0.95,
        reach * (0.9 + random() * 0.25),
        lit,
        0.72 + 0.4 * t + random() * 0.15,
        true,
      );
    }
  }
  for (let k = 0; k < 3; k++)
    cards.add(new Vector3(0, 8.1, 0), euler.setFromAxisAngle(y, k * 1.05), 0.75, 1.5, y, 1.15, true);
  return {
    trunk: new CylinderGeometry(0.05, 0.2, 8.4, 7, 1).translate(0, 4.2, 0),
    crown: cards.build(),
    leaves: foliage(needles(), 0.035),
  };
}

/** About 7 m tall, with a crown of several round parts. */
export function broadleaf(): Kind {
  const cards = new Cards(),
    random = createRandom(8),
    turn = new Quaternion(),
    axis = new Vector3();
  const parts = [
    [0, 4.9, 0, 1.75],
    [1.1, 4.1, 0.5, 1.35],
    [-1.05, 4.3, -0.45, 1.4],
    [0.1, 4.0, -1.15, 1.3],
    [-0.25, 3.9, 1.1, 1.3],
    [0.35, 6.0, 0.1, 1.15],
  ] as const;
  const middle = new Vector3(0, 4.3, 0);
  for (const [px, py, pz, r] of parts)
    for (let i = 0; i < Math.round(11 * r); i++) {
      // Evenly spread over the ball, near its surface.
      const h = 1 - (2 * (i + 0.5)) / Math.round(11 * r),
        a = i * 2.39996 + px * 5,
        flat = Math.sqrt(1 - h * h),
        out = new Vector3(Math.cos(a) * flat, h, Math.sin(a) * flat),
        at = new Vector3(px, py, pz).addScaledVector(out, r * (0.62 + random() * 0.3));
      turn.setFromAxisAngle(axis.set(random() - 0.5, random() - 0.5, random() - 0.5).normalize(), random() * 6.283);
      const lit = at
          .clone()
          .sub(middle)
          .normalize()
          .multiplyScalar(0.8)
          .add(out.multiplyScalar(0.4))
          .setY(at.y * 0.16 - 0.35)
          .normalize(),
        size = 1.35 + random() * 0.7;
      cards.add(at, turn, size, size, lit, 0.62 + 0.11 * (at.y - 2.5) + random() * 0.18);
    }
  return {
    trunk: new CylinderGeometry(0.11, 0.2, 4, 7, 1).translate(0, 2, 0),
    crown: cards.build(),
    leaves: foliage(leaves(), 0.03),
  };
}
