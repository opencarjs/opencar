import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  DoubleSide,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  TetrahedronGeometry,
  TorusGeometry,
  Vector3,
} from 'three';

import type { Car } from '../../src/index.js';

const BITS = 800,
  SPARKS = 700;
const GRAVITY = 9.81;
const FORWARD = new Vector3(0, 0, 1),
  HIDDEN = new Matrix4().makeScale(0, 0, 0);

export const ramp = (v: number, from: number, to: number): number => Math.max(0, Math.min(1, (v - from) / (to - from)));

/** What each tire throws around, in pieces per second. */
export interface Debris {
  /** Little rolls of rubber that a sliding tire leaves on dry pavement. */
  readonly crumbs: number;
  /** Pieces of a burst tire that is coming apart. */
  readonly chunks: number;
  /** Stones, earth, blades of grass or snow. */
  readonly dirt: number;
  /** Drops of water. */
  readonly drops: number;
  /** From a bare rim on hard ground. */
  readonly sparks: number;
}
const NOTHING: Debris = { crumbs: 0, chunks: 0, dirt: 0, drops: 0, sparks: 0 };

/** @param skids how hard each tire slides, 0 to 1 */
export function debrisOf(car: Car, skids: readonly number[]): Debris[] {
  const speed = car.simulation.body.velocity.length(),
    conditions = car.state.getState().tires;
  return car.simulation.wheels.map((w, i) => {
    if (!w.grounded || w.load <= 0) return NOTHING;
    const skid = skids[i]!,
      turning = Math.max(speed, Math.abs(w.spin) * w.rollingRadius),
      { looseness } = w.surface;
    const wet = w.surfaceName === 'wet',
      hard = looseness < 0.3 && w.surfaceName !== 'ice',
      gone = conditions[i] === 'gone';
    return {
      crumbs: hard && !wet && !gone ? skid * (14 + 30 * ramp(w.tire.temperature, 80, 180)) : 0,
      chunks: conditions[i] === 'blown' ? ramp(turning, 2, 25) * (5 + 25 * w.tire.shredded) : 0,
      dirt: hard || w.surfaceName === 'ice' ? 0 : looseness * (30 * ramp(turning, 4, 30) + 60 * skid),
      drops: wet ? 130 * ramp(turning, 4, 30) + 40 * skid : 0,
      sparks: gone && hard ? (wet ? 0.4 : 1) * (420 * ramp(turning, 1.5, 22) + 200 * skid) : 0,
    };
  });
}

const DIRT: Readonly<Record<string, readonly string[]>> = {
  gravel: ['#9c8a6b', '#75664c', '#b5a88e'],
  dirt: ['#5e4a33', '#3f3122'],
  grass: ['#4f6b2f', '#6b8440', '#4a3a26'],
  snow: ['#f4f8fb'],
};
const RUBBER = ['#0d0d0e', '#1a1a1b'],
  WATER = ['#cfe0ea'];

interface Flying {
  readonly position: Vector3;
  readonly velocity: Vector3;
  readonly turn: Euler;
  readonly size: Vector3;
  /** Height of the ground under it. */
  floor: number;
  age: number;
  life: number;
}
const createFlying = (): Flying => ({
  position: new Vector3(),
  velocity: new Vector3(),
  turn: new Euler(),
  size: new Vector3(),
  floor: 0,
  age: 1,
  life: 0,
});

/** A burst tire after it left the wheel. */
interface Carcass extends Flying {
  readonly mesh: Mesh;
  /** 0 rolls upright, a quarter turn lies flat. */
  tilt: number;
  rolled: number;
  heading: number;
  radius: number;
}

/** Everything solid that tires throw around: rubber, stones, water and sparks, and the tires themselves. */
export class TireParticles extends Group {
  private readonly bits = Array.from({ length: BITS }, createFlying);
  private readonly sparks = Array.from({ length: SPARKS }, createFlying);
  private readonly bitMesh: InstancedMesh;
  private readonly sparkMesh: InstancedMesh;
  private readonly carcasses: readonly Carcass[];
  /** Lights up the ground around the sparks. */
  private readonly light = new PointLight('#ffb060', 0, 9, 2);
  private readonly owed = Array.from({ length: 4 }, () => ({ crumbs: 0, chunks: 0, dirt: 0, drops: 0, sparks: 0 }));
  private nextBit = 0;
  private nextSpark = 0;
  /** How many sparks fly off right now, 0 to 1. */
  private heat = 0;
  private readonly placed = new Matrix4();
  private readonly facing = new Quaternion();
  private readonly way = new Vector3();
  private readonly size = new Vector3();
  private readonly color = new Color();

  constructor() {
    super();
    this.bitMesh = new InstancedMesh(
      new TetrahedronGeometry(1),
      new MeshStandardMaterial({ roughness: 0.9, flatShading: true }),
      BITS,
    );
    this.sparkMesh = new InstancedMesh(
      new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }),
      SPARKS,
    );
    for (const mesh of [this.bitMesh, this.sparkMesh]) {
      for (let n = 0; n < mesh.count; n++) {
        mesh.setMatrixAt(n, HIDDEN);
        mesh.setColorAt(n, this.color);
      }
      // They move around with the car, far from where they started.
      mesh.frustumCulled = false;
    }
    const rubber = new MeshStandardMaterial({ color: '#161617', roughness: 0.95, side: DoubleSide }),
      // Torn open, so not a full circle.
      ring = new TorusGeometry(0.82, 0.18, 8, 40, 5.5);
    this.carcasses = Array.from({ length: 4 }, () => {
      const mesh = new Mesh(ring, rubber);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.visible = false;
      return { ...createFlying(), mesh, tilt: 0, rolled: 0, heading: 0, radius: 0 };
    });
    this.add(this.bitMesh, this.sparkMesh, this.light, ...this.carcasses.map(({ mesh }) => mesh));
  }

  /** @param skids how hard each tire slides, 0 to 1 */
  update(car: Car, skids: readonly number[], dt: number): void {
    debrisOf(car, skids).forEach((debris, i) => {
      const owed = this.owed[i]!;
      for (const kind of ['crumbs', 'chunks', 'dirt', 'drops', 'sparks'] as const) {
        owed[kind] += debris[kind] * dt;
        for (; owed[kind] >= 1; owed[kind]--)
          if (kind === 'sparks') this.spark(car, i);
          else this.bit(car, i, kind);
      }
    });
    this.fly(dt);
    this.flySparks(dt);
    for (const carcass of this.carcasses) this.roll(carcass, dt);
  }

  /** Throws rubber in all directions. */
  burst(car: Car, wheel: number): void {
    for (let n = 0; n < 45; n++) this.bit(car, wheel, 'chunks', 3);
  }

  /** Sends what is left of a tire on its own way. */
  lose(car: Car, wheel: number): void {
    const w = car.simulation.wheels[wheel]!,
      carcass = this.carcasses[wheel]!,
      { radius, width } = w.tireConfig,
      { velocity } = car.simulation.body;
    carcass.position.copy(w.contactPoint).addScaledVector(w.contactNormal, radius);
    // Off the rim means away from the car.
    carcass.velocity
      .set(w.side * (2.5 + Math.random() * 1.5), 2.4 + Math.random(), 0)
      .applyQuaternion(car.quaternion)
      .addScaledVector(velocity, 0.8);
    carcass.floor = w.contactPoint.y;
    carcass.heading = Math.atan2(carcass.velocity.x, carcass.velocity.z);
    carcass.age = carcass.tilt = carcass.rolled = 0;
    carcass.life = 25;
    carcass.radius = radius;
    carcass.mesh.scale.set(radius, radius, width * 2.2);
    carcass.mesh.visible = true;
    for (let n = 0; n < 25; n++) this.bit(car, wheel, 'chunks', 2);
  }

  private bit(car: Car, i: number, kind: 'crumbs' | 'chunks' | 'dirt' | 'drops', force = 1): void {
    const w = car.simulation.wheels[i]!,
      n = this.nextBit,
      bit = this.bits[n]!,
      some = (): number => Math.random() - 0.5;
    this.nextBit = (n + 1) % BITS;
    const { velocity: moving } = car.simulation.body;
    // The tread leaves the ground backwards as fast as it turns, seen from the car.
    const tread = w.spin * w.rollingRadius;
    const thrown = -Math.sign(tread) * Math.min(18, Math.abs(tread)) * (0.1 + Math.random() * 0.35);
    bit.velocity
      .set(some() * 3 * force, (0.6 + Math.random() * 2.2) * force, thrown)
      .applyQuaternion(car.quaternion)
      .addScaledVector(moving, kind === 'dirt' || kind === 'drops' ? 0.35 : 0.6);
    bit.position.copy(w.contactPoint);
    bit.position.x += some() * w.tireConfig.width;
    bit.position.y += 0.03 + (kind === 'chunks' ? Math.random() * 0.3 : 0);
    bit.position.z += some() * w.tireConfig.width;
    bit.turn.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    const size = { crumbs: 0.009, chunks: 0.03, dirt: 0.014, drops: 0.011 }[kind] * (0.6 + Math.random());
    // Blades of grass, strips of tire and rolled-up rubber are all long and thin.
    const long = kind === 'chunks' || kind === 'crumbs' || w.surfaceName === 'grass' ? 2.2 : 1;
    bit.size.set(size * long, size, size * (kind === 'chunks' ? 1.6 : 1));
    bit.floor = w.contactPoint.y;
    bit.age = 0;
    bit.life = { crumbs: 6, chunks: 12, dirt: 2, drops: 0.9 }[kind];
    const colors = kind === 'dirt' ? (DIRT[w.surfaceName] ?? DIRT['dirt']!) : kind === 'drops' ? WATER : RUBBER;
    this.bitMesh.setColorAt(n, this.color.set(colors[Math.floor(Math.random() * colors.length)]!));
    this.bitMesh.instanceColor!.needsUpdate = true;
  }

  private spark(car: Car, i: number): void {
    const w = car.simulation.wheels[i]!,
      spark = this.sparks[this.nextSpark]!,
      some = (): number => Math.random() - 0.5;
    this.nextSpark = (this.nextSpark + 1) % SPARKS;
    const tread = w.spin * w.rollingRadius;
    spark.velocity
      .set(some() * 3.5, 0.5 + Math.random() ** 2 * 4.5, -Math.sign(tread) * Math.min(14, Math.abs(tread)) * 0.3)
      .applyQuaternion(car.quaternion)
      .addScaledVector(car.simulation.body.velocity, 0.25 + Math.random() * 0.5);
    spark.position.copy(w.contactPoint).addScaledVector(w.contactNormal, 0.015);
    spark.size.setScalar(0.003 + Math.random() * 0.004);
    this.light.position.copy(spark.position).y += 0.12;
    this.heat = Math.min(1, this.heat + 0.05);
    spark.floor = w.contactPoint.y;
    spark.age = 0;
    spark.life = 0.25 + Math.random() ** 2 * 0.9;
  }

  /** Falls, and bounces off the ground. */
  private fall(one: Flying, bounce: number, grip: number, dt: number): void {
    one.velocity.y -= GRAVITY * dt;
    one.position.addScaledVector(one.velocity, dt);
    if (one.position.y > one.floor) return;
    one.position.y = one.floor;
    one.velocity.y = Math.abs(one.velocity.y) < 0.6 ? 0 : Math.abs(one.velocity.y) * bounce;
    one.velocity.x *= grip;
    one.velocity.z *= grip;
  }

  private fly(dt: number): void {
    let moved = false;
    this.bits.forEach((bit, n) => {
      if (bit.age >= bit.life) return;
      moved = true;
      bit.age += dt;
      this.fall(bit, 0.3, Math.exp(-dt * 9) * 0.97, dt);
      const pace = bit.velocity.length();
      bit.turn.x += pace * dt * 4;
      bit.turn.z += pace * dt * 3;
      // Shrinks away at the end instead of vanishing.
      const left = bit.age >= bit.life ? 0 : Math.min(1, (bit.life - bit.age) * 3);
      this.placed.compose(
        bit.position,
        this.facing.setFromEuler(bit.turn),
        this.size.copy(bit.size).multiplyScalar(left),
      );
      this.bitMesh.setMatrixAt(n, this.placed);
    });
    if (moved) this.bitMesh.instanceMatrix.needsUpdate = true;
  }

  private flySparks(dt: number): void {
    let moved = false;
    this.sparks.forEach((spark, n) => {
      if (spark.age >= spark.life) return;
      spark.age += dt;
      this.fall(spark, 0.45, 0.8, dt);
      const pace = spark.velocity.length(),
        glow = Math.max(0, 1 - spark.age / spark.life);
      // As long as the way it flies while the eye takes one look.
      this.size.set(spark.size.x, spark.size.y, Math.max(spark.size.x, pace * 0.018));
      if (glow === 0) this.size.setScalar(0);
      this.facing.setFromUnitVectors(FORWARD, this.way.copy(spark.velocity).divideScalar(pace || 1));
      this.sparkMesh.setMatrixAt(n, this.placed.compose(spark.position, this.facing, this.size));
      // Yellow at first, then orange, red and out.
      this.sparkMesh.setColorAt(n, this.color.setRGB(1.6 * glow ** 0.5, 0.8 * glow ** 1.2, 0.3 * glow ** 3));
      moved = true;
    });
    if (moved) this.sparkMesh.instanceMatrix.needsUpdate = this.sparkMesh.instanceColor!.needsUpdate = true;
    this.heat *= Math.exp(-dt * 8);
    this.light.intensity = this.heat * (2 + Math.random() * 2);
  }

  /** Rolls along like a hoop, until it slows down and falls over. */
  private roll(carcass: Carcass, dt: number): void {
    const { mesh, velocity, position, radius } = carcass;
    if (carcass.age >= carcass.life) return;
    carcass.age += dt;
    mesh.visible = carcass.age < carcass.life;
    const pace = Math.hypot(velocity.x, velocity.z);
    if (pace < 3 || carcass.age > 5) carcass.tilt = Math.min(Math.PI / 2, carcass.tilt + dt * (0.3 + 3 * carcass.tilt));
    // Its middle stays this high above the ground.
    const height = radius * Math.cos(carcass.tilt) + 0.08 * Math.sin(carcass.tilt),
      ground = carcass.floor;
    carcass.floor += height;
    const lying = carcass.tilt > 1;
    this.fall(carcass, 0.5, Math.exp(-dt * (lying ? 5 : 0.4)), dt);
    carcass.floor = ground;
    carcass.rolled += (pace / radius) * dt;
    const wobble = lying ? 0 : 0.12 * Math.sin(carcass.age * 7);
    mesh.position.copy(position);
    // The ring turns around its own z, which points sideways while it rolls.
    mesh.rotation.set(0, carcass.heading + Math.PI / 2 + wobble, 0);
    mesh.rotateX(carcass.tilt + wobble).rotateZ(carcass.rolled);
  }
}
