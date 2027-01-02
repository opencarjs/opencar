import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  type Color,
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

import type { CarSimulation } from '../physics/CarSimulation.js';
import type { Wheel } from '../physics/Wheel.js';

const FORWARD = new Vector3(0, 0, 1),
  HIDDEN = new Matrix4().makeScale(0, 0, 0);
const some = (): number => Math.random() - 0.5;

/** Small things that fly off tires: how big they are in metres, how long and thick for that, and how long they stay. */
const KINDS = {
  crumbs: { size: 0.009, long: 2.2, thick: 1, life: 6, carried: 0.6 },
  chunks: { size: 0.03, long: 2.2, thick: 1.6, life: 12, carried: 0.6 },
  dirt: { size: 0.014, long: 1, thick: 1, life: 2, carried: 0.35 },
  drops: { size: 0.007, long: 1, thick: 1, life: 0.9, carried: 0.4 },
} as const;
export type PieceKind = keyof typeof KINDS;
/** Seconds that pieces and sparks stay, to work out how many there is room for. */
export const pieceLife = (kind: PieceKind): number => KINDS[kind].life;
export const SPARK_LIFE = 0.55;

interface Flying {
  readonly position: Vector3;
  readonly velocity: Vector3;
  readonly turn: Euler;
  readonly size: Vector3;
  gravity: number;
  /** Height of the ground under it. */
  floor: number;
  age: number;
  life: number;
  /** How long it looks for each m/s, because it moves while the eye takes one look. 0 for things that tumble. */
  streak: number;
}
const createFlying = (): Flying => ({
  position: new Vector3(),
  velocity: new Vector3(),
  turn: new Euler(),
  size: new Vector3(),
  gravity: 0,
  floor: 0,
  age: 1,
  life: 0,
  streak: 0,
});
/** A burst tire after it left the wheel. */
interface Torn extends Flying {
  readonly mesh: Mesh;
  /** 0 rolls upright, a quarter turn lies flat. */
  tilt: number;
  rolled: number;
  heading: number;
  radius: number;
}

/** Everything solid that tires throw around: rubber, stones, water and sparks, and the tires themselves. */
export class Pieces extends Group {
  private readonly bits: readonly Flying[];
  private readonly sparks: readonly Flying[];
  private readonly bitMesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  private readonly sparkMesh: InstancedMesh<BufferGeometry, MeshBasicMaterial>;
  private readonly torn: readonly Torn[];
  private readonly rubber = new MeshStandardMaterial({ color: '#161617', roughness: 0.95, side: DoubleSide });
  /** Torn open, so not a full circle. */
  private readonly ring = new TorusGeometry(0.82, 0.18, 8, 40, 5.5);
  /** Lights up the ground around the sparks. */
  private readonly light: PointLight | null;
  private nextBit = 0;
  private nextSpark = 0;
  private nextTorn = 0;
  /** How many sparks fly off right now, 0 to 1. */
  private heat = 0;
  private readonly placed = new Matrix4();
  private readonly facing = new Quaternion();
  private readonly way = new Vector3();
  private readonly size = new Vector3();

  constructor(bits: number, sparks: number, tires: number, glow: boolean) {
    super();
    this.bits = Array.from({ length: bits }, createFlying);
    this.sparks = Array.from({ length: sparks }, () => ({ ...createFlying(), streak: 0.018 }));
    this.bitMesh = new InstancedMesh(
      new TetrahedronGeometry(1),
      new MeshStandardMaterial({ roughness: 0.9, flatShading: true }),
      bits,
    );
    this.sparkMesh = new InstancedMesh(
      new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }),
      sparks,
    );
    for (const mesh of [this.bitMesh, this.sparkMesh]) {
      for (let n = 0; n < mesh.count; n++) {
        mesh.setMatrixAt(n, HIDDEN);
        mesh.setColorAt(n, mesh.material.color);
      }
      // Nothing flies yet. The meshes stay in the scene all the same, so that their shaders are ready in time.
      mesh.count = 0;
      // They move around with the cars, far from where they started.
      mesh.frustumCulled = false;
      if (mesh.instanceMatrix.count > 0) this.add(mesh);
    }
    this.torn = Array.from({ length: tires }, () => {
      const mesh = new Mesh(this.ring, this.rubber);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.visible = false;
      this.add(mesh);
      return { ...createFlying(), mesh, tilt: 0, rolled: 0, heading: 0, radius: 0 };
    });
    this.light = glow ? new PointLight('#ffb060', 0, 9, 2) : null;
    if (this.light) this.add(this.light);
  }

  /** Throws a piece off a tire. `force` is 1 for one that just rolls. */
  throw(car: CarSimulation, w: Wheel, kind: PieceKind, color: Color, blades = false, force = 1): void {
    const bit = this.bits[this.nextBit];
    if (!bit) return;
    const { size, long, thick, life, carried } = KINDS[kind],
      { width } = w.tireConfig;
    // The tread leaves the ground backwards as fast as it turns, seen from the car.
    const tread = w.spin * w.rollingRadius,
      thrown = -Math.sign(tread) * Math.min(18, Math.abs(tread)) * (0.1 + Math.random() * 0.35);
    bit.velocity
      .set(some() * 3 * force, (0.6 + Math.random() * 2.2) * force, thrown)
      .applyQuaternion(car.quaternion)
      .addScaledVector(car.body.velocity, carried);
    bit.position.copy(w.contactPoint);
    bit.position.x += some() * width;
    bit.position.y += 0.03 + (kind === 'chunks' ? Math.random() * 0.3 : 0);
    bit.position.z += some() * width;
    bit.turn.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    const each = size * (0.6 + Math.random());
    bit.size.set(each * (blades ? 2.2 : long), each, each * thick);
    bit.streak = kind === 'drops' ? 0.016 : 0;
    this.launch(bit, car, w, life);
    this.bitMesh.setColorAt(this.nextBit, color);
    this.bitMesh.instanceColor!.needsUpdate = true;
    this.nextBit = (this.nextBit + 1) % this.bits.length;
  }

  private launch(one: Flying, car: CarSimulation, w: Wheel, life: number): void {
    one.gravity = car.config.simulation.gravity;
    one.floor = w.contactPoint.y;
    one.age = 0;
    one.life = life;
  }

  spark(car: CarSimulation, w: Wheel): void {
    const spark = this.sparks[this.nextSpark];
    if (!spark) return;
    this.nextSpark = (this.nextSpark + 1) % this.sparks.length;
    const tread = w.spin * w.rollingRadius;
    spark.velocity
      .set(some() * 3.5, 0.5 + Math.random() ** 2 * 4.5, -Math.sign(tread) * Math.min(14, Math.abs(tread)) * 0.3)
      .applyQuaternion(car.quaternion)
      .addScaledVector(car.body.velocity, 0.25 + Math.random() * 0.5);
    spark.position.copy(w.contactPoint).addScaledVector(w.contactNormal, 0.015);
    spark.size.setScalar(0.003 + Math.random() * 0.004);
    this.launch(spark, car, w, 0.25 + Math.random() ** 2 * 0.9);
    if (this.light) this.light.position.copy(spark.position).y += 0.12;
    this.heat = Math.min(1, this.heat + 0.05);
  }

  /** Sends what is left of a tire on its own way. */
  lose(car: CarSimulation, w: Wheel): void {
    const torn = this.torn[this.nextTorn];
    if (!torn) return;
    this.nextTorn = (this.nextTorn + 1) % this.torn.length;
    const { radius, width } = w.tireConfig;
    torn.position.copy(w.contactPoint).addScaledVector(w.contactNormal, radius);
    // Off the rim means away from the car.
    torn.velocity
      .set(w.side * (2.5 + Math.random() * 1.5), 2.4 + Math.random(), 0)
      .applyQuaternion(car.quaternion)
      .addScaledVector(car.body.velocity, 0.8);
    this.launch(torn, car, w, 25);
    torn.heading = Math.atan2(torn.velocity.x, torn.velocity.z);
    torn.tilt = torn.rolled = 0;
    torn.radius = radius;
    torn.mesh.scale.set(radius, radius, width * 2.2);
  }

  update(dt: number): void {
    this.fly(dt);
    this.glow(dt);
    for (let i = 0; i < this.torn.length; i++) this.roll(this.torn[i]!, dt);
  }

  /** Falls, and bounces off the ground. */
  private fall(one: Flying, floor: number, bounce: number, grip: number, dt: number): void {
    const { position, velocity } = one;
    velocity.y -= one.gravity * dt;
    position.addScaledVector(velocity, dt);
    if (position.y > floor) return;
    position.y = floor;
    velocity.y = Math.abs(velocity.y) < 0.6 ? 0 : Math.abs(velocity.y) * bounce;
    velocity.x *= grip;
    velocity.z *= grip;
  }

  private fly(dt: number): void {
    let moved = false;
    for (let n = 0; n < this.bits.length; n++) {
      const bit = this.bits[n]!;
      if (bit.age >= bit.life) continue;
      moved = true;
      bit.age += dt;
      this.fall(bit, bit.floor, 0.3, Math.exp(-dt * 9) * 0.97, dt);
      const pace = bit.velocity.length();
      if (bit.streak > 0) this.stretch(bit, pace);
      else {
        bit.turn.x += pace * dt * 4;
        bit.turn.z += pace * dt * 3;
        this.facing.setFromEuler(bit.turn);
        this.size.copy(bit.size);
      }
      // Shrinks away at the end instead of vanishing.
      this.size.multiplyScalar(bit.age >= bit.life ? 0 : Math.min(1, (bit.life - bit.age) * 3));
      this.bitMesh.setMatrixAt(n, this.placed.compose(bit.position, this.facing, this.size));
    }
    this.bitMesh.count = moved ? this.bits.length : 0;
    if (moved) this.bitMesh.instanceMatrix.needsUpdate = true;
  }

  /** Turns something fast into a streak along its way. */
  private stretch({ size, velocity, streak }: Flying, pace: number): void {
    this.size.set(size.x, size.y, Math.max(size.z, pace * streak));
    this.facing.setFromUnitVectors(FORWARD, pace > 0 ? this.way.copy(velocity).divideScalar(pace) : FORWARD);
  }

  private glow(dt: number): void {
    const { color } = this.sparkMesh.material;
    let moved = false;
    for (let n = 0; n < this.sparks.length; n++) {
      const spark = this.sparks[n]!;
      if (spark.age >= spark.life) continue;
      moved = true;
      spark.age += dt;
      this.fall(spark, spark.floor, 0.45, 0.8, dt);
      const pace = spark.velocity.length(),
        glow = Math.max(0, 1 - spark.age / spark.life);
      this.stretch(spark, pace);
      if (glow === 0) this.size.setScalar(0);
      this.sparkMesh.setMatrixAt(n, this.placed.compose(spark.position, this.facing, this.size));
      // Yellow at first, then orange, red and out.
      this.sparkMesh.setColorAt(n, color.setRGB(1.6 * glow ** 0.5, 0.8 * glow ** 1.2, 0.3 * glow ** 3));
    }
    color.setScalar(1);
    this.sparkMesh.count = moved ? this.sparks.length : 0;
    if (moved) this.sparkMesh.instanceMatrix.needsUpdate = this.sparkMesh.instanceColor!.needsUpdate = true;
    this.heat *= Math.exp(-dt * 8);
    if (this.light) this.light.intensity = this.heat * (2 + Math.random() * 2);
  }

  /** Rolls along like a hoop, until it slows down and falls over. */
  private roll(torn: Torn, dt: number): void {
    const { mesh, velocity, position, radius } = torn;
    if (torn.age >= torn.life) return;
    torn.age += dt;
    mesh.visible = torn.age < torn.life;
    const pace = Math.hypot(velocity.x, velocity.z);
    if (pace < 3 || torn.age > 5) torn.tilt = Math.min(Math.PI / 2, torn.tilt + dt * (0.3 + 3 * torn.tilt));
    // Its middle stays this high above the ground.
    const height = radius * Math.cos(torn.tilt) + 0.08 * Math.sin(torn.tilt),
      lying = torn.tilt > 1;
    this.fall(torn, torn.floor + height, 0.5, Math.exp(-dt * (lying ? 5 : 0.4)), dt);
    torn.rolled += (pace / radius) * dt;
    const wobble = lying ? 0 : 0.12 * Math.sin(torn.age * 7);
    mesh.position.copy(position);
    // The ring turns around its own z, which points sideways while it rolls.
    mesh.rotation.set(0, torn.heading + Math.PI / 2 + wobble, 0);
    mesh.rotateX(torn.tilt + wobble).rotateZ(torn.rolled);
  }

  override dispose(): void {
    for (const mesh of [this.bitMesh, this.sparkMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    this.ring.dispose();
    this.rubber.dispose();
    this.light?.dispose();
  }
}
