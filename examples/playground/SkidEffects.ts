import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';

import type { Car } from '../../src/index.js';
import { ramp, TireParticles } from './TireParticles.js';

const MARKS = 1500,
  PUFFS = 500;

/** What sliding tires leave behind: marks on the ground, and smoke, spray or dust in the air. */
const LOOKS: Readonly<Record<string, { readonly mark: string; readonly puff: string }>> = {
  ice: { mark: '#eef8fd', puff: '#ffffff' },
  grass: { mark: '#3b3323', puff: '#8a8060' },
  gravel: { mark: '#5d4f38', puff: '#b39c75' },
  dirt: { mark: '#3d3022', puff: '#8f7857' },
  snow: { mark: '#c9d6de', puff: '#ffffff' },
  wet: { mark: '#1d2023', puff: '#e6eef3' },
};
const PAVEMENT = { mark: '#0c0d0f', puff: '#dfe3e6' },
  /** What a bare rim scratches into the ground. */
  SCRATCH = '#a9adb0';

/** How hard each tire slides, 0 to 1: needs both a sliding tread and real speed between tread and ground. */
export const skidAmounts = (car: Car): number[] =>
  car.simulation.wheels.map((w) => {
    if (!w.grounded || w.load <= 0) return 0;
    const speed = w.tire.slidingPower / (w.load * Math.max(0.05, w.surface.grip));
    return ramp(w.tire.slip, 1, 2) * ramp(speed, 0.6, 4);
  });

/** How much spray or dust each tire raises just by rolling, 0 to 1. */
export const raisedAmounts = (car: Car): number[] => {
  const speed = car.simulation.body.velocity.length();
  return car.simulation.wheels.map((w) => {
    if (!w.grounded || w.load <= 0) return 0;
    if (w.surfaceName === 'wet') return ramp(speed, 5, 30);
    return w.surface.looseness < 0.3 ? 0 : w.surface.looseness * ramp(speed, 7, 30);
  });
};

export class SkidEffects extends Group {
  private readonly particles = new TireParticles();
  private readonly marks = new BufferGeometry();
  private readonly puffs = new BufferGeometry();
  /** Per puff: velocity and age, from 0 to 1. */
  private readonly flight = Array.from({ length: PUFFS }, () => ({ velocity: new Vector3(), age: 1 }));
  /** Where each wheel's mark goes on from: left and right edge, and how strong it was. */
  private readonly ends: ({ left: Vector3; right: Vector3; middle: Vector3; alpha: number } | null)[] = [];
  private readonly owed = [0, 0, 0, 0];
  private readonly markMaterial: MeshBasicMaterial;
  private readonly puffMaterial: ShaderMaterial;
  private nextMark = 0;
  private nextPuff = 0;

  constructor() {
    super();
    const attribute = (geometry: BufferGeometry, name: string, count: number, size: number): void =>
      void geometry.setAttribute(
        name,
        new BufferAttribute(new Float32Array(count * size), size).setUsage(DynamicDrawUsage),
      );
    attribute(this.marks, 'position', MARKS * 4, 3);
    attribute(this.marks, 'color', MARKS * 4, 4);
    this.marks.setIndex(
      Array.from({ length: MARKS }, (_, i) => [0, 1, 2, 2, 1, 3].map((corner) => i * 4 + corner)).flat(),
    );
    this.markMaterial = new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const marks = new Mesh(this.marks, this.markMaterial);
    attribute(this.puffs, 'position', PUFFS, 3);
    attribute(this.puffs, 'color', PUFFS, 4);
    attribute(this.puffs, 'size', PUFFS, 1);
    this.puffMaterial = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { halfHeight: { value: 540 }, brightness: { value: 1 } },
      vertexShader: `
          uniform float halfHeight;
          attribute vec4 color;
          attribute float size;
          varying vec4 tint;
          void main() {
            tint = color;
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * view;
            // Sizes are in metres.
            gl_PointSize = size * projectionMatrix[1][1] * halfHeight / max(0.3, -view.z);
          }`,
      fragmentShader: `
          uniform float brightness;
          varying vec4 tint;
          void main() {
            float soft = 1.0 - smoothstep(0.0, 0.5, length(gl_PointCoord - 0.5));
            gl_FragColor = vec4(tint.rgb * brightness, tint.a * soft);
            #include <colorspace_fragment>
          }`,
    });
    const puffs = new Points(this.puffs, this.puffMaterial);
    puffs.onBeforeRender = (renderer) => {
      puffs.material.uniforms['halfHeight']!.value = renderer.domElement.height / 2;
    };
    // They move around with the car, far from where they started.
    marks.frustumCulled = puffs.frustumCulled = false;
    puffs.renderOrder = 1;
    this.add(marks, puffs, this.particles);
  }

  /** Neither marks nor smoke are lit by the scene, so this dims them at night. */
  set brightness(value: number) {
    this.markMaterial.color.setScalar(value);
    this.puffMaterial.uniforms['brightness']!.value = value;
  }

  update(car: Car, dt: number): void {
    if (dt <= 0) return;
    const amounts = skidAmounts(car),
      raised = raisedAmounts(car),
      conditions = car.state.getState().tires;
    amounts.forEach((amount, i) => {
      const { tire, surface, load } = car.simulation.wheels[i]!,
        bare = conditions[i] === 'gone';
      // A rim scratches wherever it rolls.
      this.mark(car, i, bare && load > 0 && surface.looseness < 0.3 ? Math.max(0.5, amount) : amount);
      // Cold rubber hardly smokes. Steel does not at all.
      const smoke = surface.looseness >= 0.3 ? amount : bare ? 0 : amount * (0.5 + ramp(tire.temperature, 70, 170)),
        // Spray and dust rise all along the way, so they need more of it than smoke does.
        cloud = Math.max(smoke, 1.8 * raised[i]!);
      let owed = cloud > 0 ? (this.owed[i] ?? 0) + cloud * 45 * dt : 0;
      for (; owed >= 1; owed--) this.puff(car, i, Math.min(1.3, cloud));
      this.owed[i] = owed;
    });
    this.particles.update(car, amounts, dt);
    this.fly(car.simulation.air.wind, dt);
  }

  private mark(car: Car, i: number, amount: number): void {
    const w = car.simulation.wheels[i]!,
      last = this.ends[i];
    if (amount < 0.05) {
      this.ends[i] = null;
      return;
    }
    const middle = w.contactPoint.clone().addScaledVector(w.contactNormal, 0.006);
    const moved = last ? middle.distanceTo(last.middle) : 0;
    if (last && moved < 0.12) return;
    // Across the way the tire moves, so that a mark left sideways is as wide as the tire is long.
    const way =
      last && moved < 3 ? middle.clone().sub(last.middle) : new Vector3(0, 0, 1).applyQuaternion(car.quaternion);
    const bare = w.tire.bare > 0.5,
      across = way.cross(w.contactNormal).setLength(w.tireConfig.width * (bare ? 0.06 : 0.42));
    const end = { left: middle.clone().sub(across), right: middle.clone().add(across), middle, alpha: amount * 0.6 };
    this.ends[i] = end;
    // A jump, such as going back to the start, leaves no mark.
    if (!last || moved >= 3) return;
    const position = this.marks.getAttribute('position'),
      color = this.marks.getAttribute('color'),
      tint = new Color(bare ? SCRATCH : (LOOKS[w.surfaceName] ?? PAVEMENT).mark),
      at = this.nextMark * 4;
    [last.left, last.right, end.left, end.right].forEach((p, k) => {
      position.setXYZ(at + k, p.x, p.y, p.z);
      color.setXYZW(at + k, tint.r, tint.g, tint.b, k < 2 ? last.alpha : end.alpha);
    });
    position.needsUpdate = color.needsUpdate = true;
    this.nextMark = (this.nextMark + 1) % MARKS;
  }

  private puff(car: Car, i: number, amount: number): void {
    const w = car.simulation.wheels[i]!,
      n = this.nextPuff,
      { velocity } = this.flight[n]!;
    this.nextPuff = (n + 1) % PUFFS;
    const some = (): number => Math.random() - 0.5;
    // A spinning tread throws it backwards, a locked one drags it along.
    const thrown = (w.spin * w.rollingRadius - car.speed) * -0.16;
    velocity
      .set(0, 0, thrown)
      .applyQuaternion(car.quaternion)
      .addScaledVector(car.simulation.body.velocity, 0.25)
      .add(new Vector3(some() * 1.2, 0.5 + Math.random() * 0.8, some() * 1.2));
    this.flight[n]!.age = 0;
    const { x, y, z } = w.contactPoint;
    this.puffs.getAttribute('position').setXYZ(n, x + some() * 0.2, y + 0.08, z + some() * 0.2);
    const tint = new Color((LOOKS[w.surfaceName] ?? PAVEMENT).puff);
    this.puffs.getAttribute('color').setXYZW(n, tint.r, tint.g, tint.b, (w.surfaceName in LOOKS ? 0.2 : 0.13) * amount);
  }

  /** The cloud from a bursting tire. */
  burst(car: Car, wheel: number): void {
    for (let n = 0; n < 40; n++) this.puff(car, wheel, 1);
    this.particles.burst(car, wheel);
  }

  /** What is left of a burst tire leaves the wheel. */
  lose(car: Car, wheel: number): void {
    this.particles.lose(car, wheel);
  }

  private fly(wind: Vector3, dt: number): void {
    const position = this.puffs.getAttribute('position'),
      color = this.puffs.getAttribute('color'),
      size = this.puffs.getAttribute('size');
    this.flight.forEach((puff, n) => {
      if (puff.age >= 1) return;
      const before = puff.age;
      puff.age = Math.min(1, before + dt / 1.1);
      // Slows down until it drifts with the wind.
      puff.velocity
        .sub(wind)
        .multiplyScalar(Math.exp(-dt * 1.8))
        .add(wind);
      position.setXYZ(
        n,
        position.getX(n) + puff.velocity.x * dt,
        position.getY(n) + puff.velocity.y * dt,
        position.getZ(n) + puff.velocity.z * dt,
      );
      color.setW(n, (color.getW(n) * (1 - puff.age)) / (1 - before));
      size.setX(n, 0.3 + 1.5 * puff.age);
    });
    position.needsUpdate = color.needsUpdate = size.needsUpdate = true;
  }
}
