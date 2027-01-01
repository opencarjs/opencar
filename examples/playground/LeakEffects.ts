import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  Quaternion,
  Vector3,
} from 'three';

import { type Car, type Fluid, RayHit, type VehicleWorld } from '../../src/index.js';

const PUFFS = 160,
  PUDDLES = 300;
const DOWN = new Vector3(0, -1, 0),
  UP = new Vector3(0, 1, 0);

/** Where each fluid drips from, in halves of the car's width and length, and what it looks like. */
const DRIPS: Readonly<Record<Fluid, { readonly at: readonly [number, number]; readonly color: string }>> = {
  coolant: { at: [0.1, 0.8], color: '#3f7a4c' },
  engineOil: { at: [-0.1, 0.5], color: '#14100a' },
  transmissionFluid: { at: [0, 0.05], color: '#5a1410' },
  brakeFluid: { at: [0.6, 0.55], color: '#6b5a30' },
  fuel: { at: [0.3, -0.6], color: '#4a4a3a' },
};

/** Steam and smoke from under the bonnet, and puddles below a leaking car. */
export class LeakEffects extends Group {
  private readonly cloud = new BufferGeometry();
  private readonly puffs = Array.from({ length: PUFFS }, () => ({
    velocity: new Vector3(),
    age: 1,
    life: 1,
    dark: 0,
  }));
  private nextPuff = 0;
  private owed = 0;
  private readonly pools: InstancedMesh<CircleGeometry, MeshStandardMaterial>;
  private readonly pooled = Array.from({ length: PUDDLES }, () => ({ position: new Vector3(), size: 0, turn: 0 }));
  private nextPool = 0;
  /** The puddle each fluid is dripping into. */
  private readonly current = new Map<Fluid, number>();
  private readonly hit = new RayHit();
  private readonly at = new Vector3();
  private readonly placing = new Matrix4();
  private readonly flat = new Quaternion();
  /** 1 by day. Steam does not glow in the dark. */
  brightness = 1;

  constructor(private readonly world: VehicleWorld) {
    super();
    this.cloud.setAttribute('position', new BufferAttribute(new Float32Array(PUFFS * 3).fill(-1000), 3));
    this.cloud.setAttribute('color', new BufferAttribute(new Float32Array(PUFFS * 4), 4));
    const points = new Points(
      this.cloud,
      new PointsMaterial({ size: 1.1, map: softDot(), vertexColors: true, transparent: true, depthWrite: false }),
    );
    points.frustumCulled = false;
    this.pools = new InstancedMesh(
      new CircleGeometry(1, 20).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      PUDDLES,
    );
    this.pools.frustumCulled = false;
    this.pools.receiveShadow = true;
    for (let i = 0; i < PUDDLES; i++) {
      this.pools.setMatrixAt(i, this.placing.makeScale(0, 0, 0));
      this.pools.setColorAt(i, new Color('#000'));
    }
    this.add(points, this.pools);
  }

  update(cars: readonly Car[], dt: number): void {
    for (const [i, car] of cars.entries()) {
      this.steam(car, dt);
      // One car is enough to follow closely.
      if (i === 0) this.drip(car, dt);
    }
    this.fly(dt);
  }

  private steam(car: Car, dt: number): void {
    const { engine, coolant } = car.temperatures,
      { leaks, engineCondition } = car.state.getState();
    const boiling = leaks.coolant && car.fluids.coolant > 0 ? 0.6 : Math.max(0, Math.min(1, (coolant - 112) / 15)),
      smoke = engineCondition === 'healthy' ? 0 : engineCondition === 'seized' ? Math.min(1, engine / 130) : 0.45;
    const amount = Math.max(boiling, smoke);
    if (amount <= 0) return;
    this.owed += amount * 26 * dt;
    while (this.owed >= 1) {
      this.owed--;
      const i = this.nextPuff;
      this.nextPuff = (i + 1) % PUFFS;
      const puff = this.puffs[i]!,
        { length, width } = car.config.chassis;
      this.at
        .set((Math.random() - 0.5) * width * 0.6, 0.85, length * (0.3 + 0.12 * Math.random()))
        .applyQuaternion(car.quaternion)
        .add(car.position);
      this.cloud.getAttribute('position').setXYZ(i, this.at.x, this.at.y, this.at.z);
      puff.velocity.copy(car.simulation.body.velocity).multiplyScalar(0.55);
      puff.velocity.y += 1 + Math.random();
      puff.age = 0;
      puff.life = 1.1 + Math.random();
      puff.dark = Math.random() < smoke / (smoke + boiling) ? 1 : 0;
    }
  }

  private fly(dt: number): void {
    const position = this.cloud.getAttribute('position'),
      color = this.cloud.getAttribute('color');
    this.puffs.forEach((puff, i) => {
      if (puff.age >= 1) return;
      puff.age += dt / puff.life;
      const slow = Math.exp(-dt * 1.6);
      puff.velocity.x *= slow;
      puff.velocity.z *= slow;
      position.setXYZ(
        i,
        position.getX(i) + puff.velocity.x * dt,
        position.getY(i) + puff.velocity.y * dt,
        position.getZ(i) + puff.velocity.z * dt,
      );
      const shade = (puff.dark ? 0.13 : 0.92) * this.brightness,
        seen = puff.age >= 1 ? 0 : Math.min(1, puff.age * 6) * (1 - puff.age) * 0.42;
      color.setXYZW(i, shade, shade, shade, seen);
    });
    position.needsUpdate = color.needsUpdate = true;
  }

  private drip(car: Car, dt: number): void {
    const { leaks } = car.state.getState(),
      { fluids } = car;
    for (const [fluid, { at, color }] of Object.entries(DRIPS) as [Fluid, (typeof DRIPS)[Fluid]][]) {
      if (!leaks[fluid] || fluids[fluid] <= 0) {
        this.current.delete(fluid);
        continue;
      }
      const { width, length } = car.config.chassis;
      this.at
        .set((at[0] * width) / 2, 0.4, (at[1] * length) / 2)
        .applyQuaternion(car.quaternion)
        .add(car.position);
      if (!this.world.raycast(this.at, DOWN, 1.5, this.hit.reset())) continue;
      this.at.y -= this.hit.distance - 0.006;
      let i = this.current.get(fluid);
      const before = i === undefined ? undefined : this.pooled[i]!;
      if (i === undefined || !before || before.position.distanceTo(this.at) > 0.35 + before.size * 0.5) {
        i = this.nextPool;
        this.nextPool = (i + 1) % PUDDLES;
        this.current.set(fluid, i);
        Object.assign(this.pooled[i]!, { size: 0.05 + 0.05 * Math.random(), turn: Math.random() * 6 });
        this.pooled[i]!.position.copy(this.at);
        this.pools.setColorAt(i, new Color(color));
        this.pools.instanceColor!.needsUpdate = true;
      }
      const pool = this.pooled[i]!;
      // Spreads ever more slowly.
      pool.size = Math.min(0.75, pool.size + (dt * 0.02) / Math.max(0.08, pool.size));
      this.flat.setFromAxisAngle(UP, pool.turn);
      this.pools.setMatrixAt(
        i,
        this.placing.compose(pool.position, this.flat, new Vector3(pool.size, 1, pool.size * 0.8)),
      );
      this.pools.instanceMatrix.needsUpdate = true;
    }
  }
}

function softDot(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d')!,
    glow = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, 'rgb(255 255 255 / 1)');
  glow.addColorStop(0.5, 'rgb(255 255 255 / 0.45)');
  glow.addColorStop(1, 'rgb(255 255 255 / 0)');
  c.fillStyle = glow;
  c.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}
