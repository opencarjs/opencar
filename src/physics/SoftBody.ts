import { Quaternion, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import type { Impact } from '../state/events.js';
import { type PushableBody, RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import { clamp, clamp01, smoothstep } from './math.js';
import type { RigidBody } from './RigidBody.js';
import { loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';
import type { Surroundings } from './Surroundings.js';

/** Natural frequency of bodywork vibration, rad/s. */
const RINGING = 2 * Math.PI * 13;
const BEAM_ITERATIONS = 3;
/** Steps up to this much higher than the lower edge of the body lift it, in metres. Higher ones are walls. */
const RIDE_UP = 0.08;
/** How much of their push still goes backwards. */
const RIDE_SLOPE = 0.35;
const SAVED = ['nodes', 'anchors', 'velocity', 'beamLength', 'awake', 'calm', 'damage', 'maxDamage'] as const;
/** Rays start this far out from the centre of the body, as a fraction of its size. */
const CORE = 0.35;

/** The mass that matters when two things meet. Against something that stands firm, it is the car's own. */
export function combinedMass(body: RigidBody, other: PushableBody | null, point: Vector3, direction: Vector3): number {
  const own = body.effectiveMass(point, direction);
  if (!other) return own;
  // Written so that something that weighs infinitely much stands as firm as a wall.
  return 1 / (1 / own + 1 / Math.max(1e-9, other.effectiveMass(point, direction)));
}

interface Contact {
  node: number;
  depth: number;
  /** Depth left over once the crumple zone is used up. */
  excess: number;
  /** Closing speed before the impact. */
  speed: number;
  /** Impulse from crushing metal. */
  crushImpulse: number;
  /** Accumulated hard-stop impulse. */
  stopImpulse: number;
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly velocity: Vector3;
  surface: string;
  object: unknown;
  body: PushableBody | null;
}

/**
 * Crushable bodywork: a lattice of nodes joined by beams, carried by the rigid chassis.
 *
 * Each node is sprung to an anchor. Pushed past the elastic limit, the metal yields: the
 * anchor moves for good, beams drag the neighbours along, and the node pushes back on the
 * chassis with the crush strength of its patch of body. The car is therefore slowed by
 * the very deformation you see. Once a node runs out of crumple zone it turns solid.
 */
export class SoftBody {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Lattice bounds in the car's frame. */
  readonly min = new Vector3();
  readonly size = new Vector3();
  /** Undamaged node positions, 3 numbers per node. */
  readonly rest: Float64Array;
  /** Current node positions, including vibration. */
  readonly nodes: Float64Array;
  /** Where each node comes to rest after plastic deformation. */
  readonly anchors: Float64Array;
  /** Increases whenever `nodes` changes, so views know when to update. */
  revision = 0;
  /** Largest permanent displacement in metres. */
  maxDamage = 0;
  /** Mean permanent displacement as a fraction of the maximum. */
  damage = 0;

  private readonly velocity: Float64Array;
  /** Where the nodes were before this step. */
  private readonly before: Float64Array;
  /** How far each node is displaced for good, in metres. */
  private readonly bent: Float64Array;
  private readonly patch: Float64Array;
  private readonly strength: Float64Array;
  private readonly surfaceNodes: readonly number[];
  /** Triangles of the outside, as node numbers, facing outwards. */
  readonly hull: Uint32Array;
  private readonly beams: Uint32Array;
  private readonly beamLength: Float64Array;
  /** Contact plane per node in the car's frame: normal and offset. */
  private readonly planes: Float64Array;
  private readonly touching: Uint8Array;
  private contacts = 0;
  private saved: { readonly revision: number; readonly fields: SavedFields } | null = null;
  private awake = false;
  private calm = 0;
  /** Pool of contacts; only the first `contacts` are live. */
  private readonly found: Contact[] = [];
  private readonly hard: Contact[] = [];
  private readonly impact = { point: new Vector3(), normal: new Vector3() };

  constructor(private config: CarConfig) {
    const { softBody: s, chassis: c } = config;
    [this.nx, this.ny, this.nz] = s.resolution;
    const { nx, ny, nz } = this;
    this.size.set(c.width, c.height - c.groundClearance, c.length);
    this.min.set(-c.width / 2, c.groundClearance, -c.length / 2);
    const count = nx * ny * nz;
    this.rest = new Float64Array(count * 3);
    this.patch = new Float64Array(count * 3);
    this.strength = new Float64Array(count);
    this.velocity = new Float64Array(count * 3);
    this.before = new Float64Array(count * 3);
    this.bent = new Float64Array(count);
    this.planes = new Float64Array(count * 4);
    this.touching = new Uint8Array(count);
    const surface: number[] = [],
      beams: number[] = [];
    const dx = this.size.x / (nx - 1),
      dy = this.size.y / (ny - 1),
      dz = this.size.z / (nz - 1);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const n = this.index(i, j, k);
          this.rest.set([this.min.x + i * dx, this.min.y + j * dy, this.min.z + k * dz], n * 3);
          const ex = i === 0 || i === nx - 1,
            ey = j === 0 || j === ny - 1,
            ez = k === 0 || k === nz - 1;
          const wx = ex ? dx / 2 : dx,
            wy = ey ? dy / 2 : dy,
            wz = ez ? dz / 2 : dz;
          this.patch.set([wy * wz, wx * wz, wx * wy], n * 3);
          if (ex || ey || ez) surface.push(n);
          const along = Math.abs((2 * k) / (nz - 1) - 1);
          this.strength[n] = 1 + (s.cabinStrength - 1) * (1 - smoothstep(0.3, 0.6, along));
          // Edges, face diagonals and one body diagonal towards higher indices.
          for (const [a, b, c2] of [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
            [1, 1, 0],
            [1, -1, 0],
            [0, 1, 1],
            [0, -1, 1],
            [1, 0, 1],
            [-1, 0, 1],
            [1, 1, 1],
          ] as const) {
            const i2 = i + a,
              j2 = j + b,
              k2 = k + c2;
            if (i2 >= 0 && i2 < nx && j2 >= 0 && j2 < ny && k2 < nz) beams.push(n, this.index(i2, j2, k2));
          }
        }
    this.nodes = this.rest.slice();
    this.anchors = this.rest.slice();
    this.surfaceNodes = surface;
    this.hull = this.buildHull();
    this.beams = Uint32Array.from(beams);
    this.beamLength = new Float64Array(beams.length / 2);
    this.measureBeams();
  }

  index(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k);
  }

  private buildHull(): Uint32Array {
    const triangles: number[] = [],
      sizes = [this.nx, this.ny, this.nz] as const;
    for (const axis of [0, 1, 2] as const) {
      const u = ((axis + 1) % 3) as 0 | 1 | 2,
        v = ((axis + 2) % 3) as 0 | 1 | 2;
      for (const far of [false, true])
        for (let a = 0; a + 1 < sizes[u]; a++)
          for (let b = 0; b + 1 < sizes[v]; b++) {
            const node = (da: number, db: number): number => {
              const at: [number, number, number] = [0, 0, 0];
              at[axis] = far ? sizes[axis] - 1 : 0;
              at[u] = a + da;
              at[v] = b + db;
              return this.index(...at);
            };
            const [p, q, r, t] = [node(0, 0), node(1, 0), node(0, 1), node(1, 1)];
            triangles.push(...(far ? [p, q, r, q, t, r] : [p, r, q, q, r, t]));
          }
    }
    return Uint32Array.from(triangles);
  }

  /** Accepts new tuning. Returns false if the lattice itself must be rebuilt. */
  configure(config: CarConfig): boolean {
    const a = this.config,
      b = config;
    const same = (['width', 'height', 'length', 'groundClearance'] as const).every(
      (k) => a.chassis[k] === b.chassis[k],
    );
    if (
      !same ||
      a.softBody.resolution.some((v, i) => v !== b.softBody.resolution[i]) ||
      a.softBody.cabinStrength !== b.softBody.cabinStrength
    )
      return false;
    this.config = config;
    return true;
  }

  repair(): void {
    this.nodes.set(this.rest);
    this.anchors.set(this.rest);
    this.bent.fill(0);
    this.velocity.fill(0);
    this.touching.fill(0);
    this.measureBeams();
    this.awake = false;
    this.damage = this.maxDamage = 0;
    this.revision++;
  }

  /** `null` as long as nothing is bent. Returns the same object until the body changes, which saves memory. */
  save(): SavedFields | null {
    if (this.maxDamage === 0 && !this.awake) return null;
    if (this.saved?.revision !== this.revision)
      this.saved = { revision: this.revision, fields: saveFields(this, SAVED) };
    return this.saved.fields;
  }

  load(saved: Saved | undefined, where: string): void {
    // Nothing to do if it has not changed since.
    if (saved && saved === this.saved?.fields && this.saved.revision === this.revision) return;
    if (saved === null && this.maxDamage === 0 && !this.awake) return;
    this.repair();
    if (saved !== null) loadFields(this, SAVED, saved, where);
    for (let p = 0; p < this.anchors.length; p += 3) this.measureBend(p);
    this.contacts = 0;
  }

  private measureBeams(): void {
    const { beams, beamLength, rest } = this;
    for (let b = 0; b < beamLength.length; b++) {
      const p = beams[b * 2]! * 3,
        q = beams[b * 2 + 1]! * 3;
      beamLength[b] = Math.hypot(rest[p]! - rest[q]!, rest[p + 1]! - rest[q + 1]!, rest[p + 2]! - rest[q + 2]!);
    }
  }

  /** Permanent displacement of a point given in the undamaged car's frame. */
  displacementAt(point: Vector3, out: Vector3): Vector3 {
    const { nx, ny, nz, min, size, anchors, rest } = this;
    const fx = clamp01((point.x - min.x) / size.x) * (nx - 1),
      fy = clamp01((point.y - min.y) / size.y) * (ny - 1),
      fz = clamp01((point.z - min.z) / size.z) * (nz - 1);
    const i = Math.min(nx - 2, Math.floor(fx)),
      j = Math.min(ny - 2, Math.floor(fy)),
      k = Math.min(nz - 2, Math.floor(fz));
    out.set(0, 0, 0);
    for (let c = 0; c < 8; c++) {
      const a = c & 1,
        b = (c >> 1) & 1,
        d = c >> 2;
      const w = (a ? fx - i : 1 - fx + i) * (b ? fy - j : 1 - fy + j) * (d ? fz - k : 1 - fz + k);
      const n = this.index(i + a, j + b, k + d) * 3;
      out.x += w * (anchors[n]! - rest[n]!);
      out.y += w * (anchors[n + 1]! - rest[n + 1]!);
      out.z += w * (anchors[n + 2]! - rest[n + 2]!);
    }
    return out;
  }

  private readonly t = {
    center: new Vector3(),
    half: new Vector3(),
    inverse: new Quaternion(),
    core: new Vector3(),
    anchor: new Vector3(),
    direction: new Vector3(),
    local: new Vector3(),
    velocity: new Vector3(),
    force: new Vector3(),
    origin: new Vector3(),
    hit: new RayHit(),
    up: new Vector3(),
    over: new Vector3(),
    down: new Vector3(),
    top: new RayHit(),
  };

  /**
   * Finds contacts and adds crush forces to the body. `centerOfMass` is in the car's frame.
   * After integrating velocity, call {@link resolveHardContacts} and then {@link describeImpact}.
   */
  step(body: RigidBody, centerOfMass: Vector3, world: VehicleWorld | Surroundings, dt: number): void {
    const t = this.t,
      s = this.config.softBody;
    this.hard.length = 0;
    const origin = t.origin.copy(centerOfMass).negate().applyQuaternion(body.quaternion).add(body.position);
    this.measure(t.center, t.half);
    t.center.applyQuaternion(body.quaternion).add(origin);
    t.half.addScalar(0.03);
    const near = world.mayOverlap?.(t.center, t.half, body.quaternion) ?? true;
    this.contacts = 0;
    let close = near ? world : null;
    if (near && 'within' in world) close = world.within(t.center, t.half, body.quaternion);
    if (close) this.collide(body, origin, close, dt);
    else if (this.awake) this.touching.fill(0);
    if (this.contacts > 0) {
      this.awake = true;
      this.calm = 0;
    }
    if (this.awake) this.relax(dt, s);
  }

  /** The box around the body in the car's frame, with bent metal that stands out of it. */
  private measure(center: Vector3, half: Vector3): void {
    const { anchors, min, size } = this;
    let x0 = min.x,
      y0 = min.y,
      z0 = min.z,
      x1 = x0 + size.x,
      y1 = y0 + size.y,
      z1 = z0 + size.z;
    if (this.maxDamage > 0)
      for (let p = 0; p < anchors.length; p += 3) {
        const x = anchors[p]!,
          y = anchors[p + 1]!,
          z = anchors[p + 2]!;
        if (x < x0) x0 = x;
        else if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        else if (y > y1) y1 = y;
        if (z < z0) z0 = z;
        else if (z > z1) z1 = z;
      }
    center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    half.set((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2);
  }

  private collide(body: RigidBody, origin: Vector3, world: VehicleWorld, dt: number): void {
    const t = this.t,
      s = this.config.softBody,
      { anchors, rest, patch, planes, found } = this;
    t.inverse.copy(body.quaternion).invert();
    const up = t.up.set(0, 1, 0).applyQuaternion(body.quaternion);
    const cx = this.min.x + this.size.x / 2,
      cy = this.min.y + this.size.y / 2,
      cz = this.min.z + this.size.z / 2;

    // First find every contact, because the load is shared between them.
    for (const n of this.surfaceNodes) {
      const p = n * 3;
      this.touching[n] = 0;
      t.core
        .set(cx + (rest[p]! - cx) * CORE, cy + (rest[p + 1]! - cy) * CORE, cz + (rest[p + 2]! - cz) * CORE)
        .applyQuaternion(body.quaternion)
        .add(origin);
      t.anchor
        .set(anchors[p]!, anchors[p + 1]!, anchors[p + 2])
        .applyQuaternion(body.quaternion)
        .add(origin);
      t.direction.subVectors(t.anchor, t.core);
      const length = t.direction.length();
      if (length < 1e-6) continue;
      t.direction.divideScalar(length);
      if (!world.raycast(t.core, t.direction, length, t.hit.reset())) continue;
      const contact = (found[this.contacts] ??= {
        node: 0,
        depth: 0,
        excess: 0,
        speed: 0,
        crushImpulse: 0,
        stopImpulse: 0,
        point: new Vector3(),
        normal: new Vector3(),
        velocity: new Vector3(),
        surface: '',
        object: null,
        body: null,
      });
      contact.normal.copy(t.hit.normal);
      if (contact.normal.dot(t.direction) > 0) contact.normal.negate();
      contact.depth = (length - t.hit.distance) * -contact.normal.dot(t.direction);
      if (contact.depth <= 0) continue;
      contact.node = n;
      contact.point.copy(t.core).addScaledVector(t.direction, t.hit.distance);
      contact.velocity.copy(t.hit.velocity);
      contact.surface = t.hit.surface;
      contact.object = t.hit.object;
      contact.body = t.hit.body;
      const lowest = Math.abs(rest[p + 1]! - this.min.y) < 1e-9;
      if (lowest && !contact.body) this.rideUp(contact, t.anchor, up, world);
      this.contacts++;
    }

    for (let i = 0; i < this.contacts; i++) {
      const contact = found[i]!,
        { node: n, normal, point, depth } = contact,
        p = n * 3;
      this.touching[n] = 1;
      const local = t.local.copy(normal).applyQuaternion(t.inverse);
      planes[n * 4] = local.x;
      planes[n * 4 + 1] = local.y;
      planes[n * 4 + 2] = local.z;
      planes[n * 4 + 3] = anchors[p]! * local.x + anchors[p + 1]! * local.y + anchors[p + 2]! * local.z + depth;

      const crushed = Math.hypot(
        anchors[p]! - rest[p]!,
        anchors[p + 1]! - rest[p + 1]!,
        anchors[p + 2]! - rest[p + 2]!,
      );
      const hardening = 1 + s.hardening * clamp01(crushed / Math.max(s.maxDeformation, 1e-6)) ** 2;
      const area =
        Math.abs(local.x) * patch[p]! + Math.abs(local.y) * patch[p + 1]! + Math.abs(local.z) * patch[p + 2]!;
      const yieldForce = s.crushStrength * this.strength[n]! * area * hardening;
      const other = contact.body,
        // Two cars feel each other twice, once from each side, and share the crushing between them.
        share = contact.surface === 'car' ? 0.5 : 1;
      const mass = combinedMass(body, other, point, normal) / this.contacts;
      body.velocityAt(point, t.velocity).sub(contact.velocity);
      const vn = t.velocity.dot(normal);
      // The explicit step is only stable up to a stiffness set by the mass being stopped.
      const stiffness = Math.min(yieldForce / s.elasticLimit, (0.4 * mass) / (dt * dt));
      const elastic = stiffness * Math.min(depth, s.elasticLimit);
      let push =
        depth > s.elasticLimit ? Math.max(elastic, Math.min(yieldForce, (mass * Math.max(0, -vn)) / dt)) : elastic;
      // Only the elastic part springs back; crushed metal does not.
      if (vn > 0) push *= depth > 1.5 * s.elasticLimit ? 0 : s.restitution;
      push *= share;

      const tangent = t.velocity.addScaledVector(normal, -vn),
        slide = tangent.length();
      const drag = Math.min(s.friction * push, (0.5 * mass * slide) / dt);
      t.force.copy(normal).multiplyScalar(push);
      if (slide > 1e-6) t.force.addScaledVector(tangent, -drag / slide);
      body.addForceAt(t.force, point);
      other?.applyImpulseAt(t.force.multiplyScalar(-dt), point);

      if (depth > s.elasticLimit) {
        const bend = (depth - s.elasticLimit) * share;
        contact.excess = this.yieldAnchor(p, local.x, local.y, local.z, bend, s.maxDeformation);
        if (contact.excess > 1e-4) this.hard.push(contact);
      }
      contact.speed = Math.max(0, -vn);
      contact.crushImpulse = push * dt;
      contact.stopImpulse = 0;
    }
  }

  /**
   * The lower edge of a car is no blade: it slides up a step that is only a little higher. Turns the push of
   * such a step from backwards into mostly upwards.
   */
  private rideUp(contact: Contact, node: Vector3, up: Vector3, world: VehicleWorld): void {
    const { normal } = contact,
      { over, down, top } = this.t;
    if (Math.abs(normal.dot(up)) > 0.5) return;
    over.copy(node).addScaledVector(normal, -0.005).addScaledVector(up, RIDE_UP);
    if (!world.raycast(over, down.copy(up).negate(), RIDE_UP, top.reset())) return;
    const height = RIDE_UP - top.distance;
    if (height <= 0 || Math.abs(top.normal.dot(up)) < 0.7) return;
    normal.multiplyScalar(RIDE_SLOPE).add(up).normalize();
    contact.depth = height * normal.dot(up);
    contact.point.copy(node);
  }

  /** Moves an anchor for good, up to the deformation limit. Returns the distance it could not move. */
  private yieldAnchor(p: number, x: number, y: number, z: number, distance: number, limit: number): number {
    const { anchors: a, rest: r } = this;
    const ox = a[p]! - r[p]!,
      oy = a[p + 1]! - r[p + 1]!,
      oz = a[p + 2]! - r[p + 2]!;
    // Largest step d with |o + d * n| <= limit.
    const along = ox * x + oy * y + oz * z;
    const room = -along + Math.sqrt(Math.max(0, along * along + limit * limit - (ox * ox + oy * oy + oz * oz)));
    const moved = clamp(distance, 0, Math.max(0, room));
    a[p] = a[p]! + x * moved;
    a[p + 1] = a[p + 1]! + y * moved;
    a[p + 2] = a[p + 2]! + z * moved;
    this.measureBend(p);
    return distance - moved;
  }

  private measureBend(p: number): void {
    const { anchors: a, rest: r } = this;
    this.bent[p / 3] = Math.hypot(a[p]! - r[p]!, a[p + 1]! - r[p + 1]!, a[p + 2]! - r[p + 2]!);
  }

  private relax(dt: number, s: CarConfig['softBody']): void {
    const { nodes: x, velocity: v, anchors: a, rest: r, before, bent, beams, beamLength, planes, touching } = this;
    before.set(x);
    const pull = RINGING * RINGING * dt;
    for (let i = 0; i < x.length; i++) {
      v[i] = v[i]! + (a[i]! - x[i]!) * pull;
      x[i] = x[i]! + v[i]! * dt;
    }
    for (let iteration = 0; iteration < BEAM_ITERATIONS; iteration++) {
      // While something pushes, the structure behind holds its ground, so beams buckle near the impact
      // instead of shoving the whole body along.
      if (this.contacts > 0) {
        for (let n = 0; n < touching.length; n++) {
          if (touching[n]) continue;
          const hold = Math.min(0.9, 0.3 * this.strength[n]!),
            p = n * 3;
          for (let i = p; i < p + 3; i++) x[i] = x[i]! + (a[i]! - x[i]!) * hold;
        }
      }
      for (let b = 0; b < beamLength.length; b++) {
        const n = beams[b * 2]!,
          m = beams[b * 2 + 1]!,
          p = n * 3,
          q = m * 3;
        const dx = x[q]! - x[p]!,
          dy = x[q + 1]! - x[p + 1]!,
          dz = x[q + 2]! - x[p + 2]!;
        const length = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9,
          natural = beamLength[b]!;
        const correction = ((length - natural) / length) * s.beamStiffness * 0.5;
        // A node held by an obstacle passes its share on to the free end.
        const wp = touching[n] ? (touching[m] ? 1 : 0.2) : touching[m] ? 1.8 : 1,
          wq = 2 - wp;
        x[p] = x[p]! + dx * correction * wp;
        x[p + 1] = x[p + 1]! + dy * correction * wp;
        x[p + 2] = x[p + 2]! + dz * correction * wp;
        x[q] = x[q]! - dx * correction * wq;
        x[q + 1] = x[q + 1]! - dy * correction * wq;
        x[q + 2] = x[q + 2]! - dz * correction * wq;
        if (iteration === BEAM_ITERATIONS - 1) {
          const stretch = Math.abs(length - natural) - natural * s.beamYieldStrain;
          if (stretch > 0) beamLength[b] = natural + Math.sign(length - natural) * stretch;
        }
      }
      for (const n of this.surfaceNodes) {
        if (!touching[n]) continue;
        const p = n * 3,
          q = n * 4;
        const gap = planes[q + 3]! - (x[p]! * planes[q]! + x[p + 1]! * planes[q + 1]! + x[p + 2]! * planes[q + 2]!);
        if (gap > 0) {
          x[p] = x[p]! + planes[q]! * gap;
          x[p + 1] = x[p + 1]! + planes[q + 1]! * gap;
          x[p + 2] = x[p + 2]! + planes[q + 2]! * gap;
        }
      }
    }
    const keep = Math.exp(-s.damping * dt),
      // Few nodes get near the limit, and `Math.hypot` is slow. A little less, so that rounding cannot hide one.
      nearLimit = 0.999 * s.elasticLimit ** 2;
    let fastest = 0,
      worst = 0,
      total = 0;
    for (let p = 0; p < x.length; p += 3) {
      for (let i = p; i < p + 3; i++) {
        const speed = clamp(((x[i]! - before[i]!) / dt) * keep, -25, 25);
        v[i] = speed;
        fastest = Math.max(fastest, Math.abs(speed));
      }
      const ex = x[p]! - a[p]!,
        ey = x[p + 1]! - a[p + 1]!,
        ez = x[p + 2]! - a[p + 2]!;
      if (ex * ex + ey * ey + ez * ez > nearLimit) {
        const e = Math.hypot(ex, ey, ez);
        if (e > s.elasticLimit) this.yieldAnchor(p, ex / e, ey / e, ez / e, e - s.elasticLimit, s.maxDeformation);
      }
      const far = bent[p / 3]!;
      worst = Math.max(worst, far);
      total += far;
    }
    this.maxDamage = worst;
    this.damage = s.maxDeformation > 0 ? total / (x.length / 3) / s.maxDeformation : 0;
    this.revision++;
    this.calm = this.contacts === 0 && fastest < 0.02 ? this.calm + 1 : 0;
    if (this.calm > 30) {
      this.awake = false;
      v.fill(0);
      // Not bent for good, so it is as good as new. A save then needs to say nothing about it.
      if (this.maxDamage === 0) x.set(r);
    }
  }

  /** Stops the chassis where the crumple zone is used up. */
  resolveHardContacts(body: RigidBody): void {
    if (this.hard.length === 0) return;
    const t = this.t,
      { friction } = this.config.softBody;
    for (let iteration = 0; iteration < 12; iteration++) {
      for (const contact of this.hard) {
        const { point, normal, velocity, body: other } = contact;
        other?.velocityAt(point, velocity);
        const vn = body.velocityAt(point, t.velocity).sub(velocity).dot(normal);
        // Clamp the running total, not each push: later contacts may take back what earlier ones overdid.
        const total = Math.max(0, contact.stopImpulse - vn * combinedMass(body, other, point, normal));
        const j = total - contact.stopImpulse;
        contact.stopImpulse = total;
        const tangent = t.velocity.addScaledVector(normal, -vn),
          slide = tangent.length();
        t.force.copy(normal).multiplyScalar(j);
        if (slide > 1e-6 && j > 0) {
          tangent.divideScalar(slide);
          t.force.addScaledVector(tangent, -Math.min(friction * j, slide * combinedMass(body, other, point, tangent)));
        }
        body.applyImpulseAt(t.force, point);
        other?.applyImpulseAt(t.force.negate(), point);
      }
    }
    let deepest = this.hard[0]!;
    for (const contact of this.hard) if (contact.excess > deepest.excess) deepest = contact;
    body.position.addScaledVector(deepest.normal, Math.min(0.05, deepest.excess * 0.3));
  }

  /** Sums up this step's contacts with whatever was hit hardest overall, or returns null if nothing was. */
  describeImpact(): Impact | null {
    const contacts = this.found.slice(0, this.contacts),
      strength = (c: Contact): number => c.crushImpulse + c.stopImpulse;
    const totals = new Map<unknown, number>();
    for (const c of contacts) totals.set(c.object, (totals.get(c.object) ?? 0) + strength(c));
    let object: unknown = null,
      total = 0;
    for (const [candidate, sum] of totals) if (sum > total) [object, total] = [candidate, sum];
    if (total === 0) return null;
    const { point, normal } = this.impact,
      hits = contacts.filter((c) => c.object === object);
    point.set(0, 0, 0);
    normal.set(0, 0, 0);
    for (const c of hits) {
      point.addScaledVector(c.point, strength(c));
      normal.addScaledVector(c.normal, strength(c));
    }
    const impulse = normal.length();
    if (impulse < 1e-9) return null;
    point.divideScalar(total);
    normal.divideScalar(impulse);
    const { speed, surface } = hits.reduce((a, b) => (strength(b) > strength(a) ? b : a));
    return { point, normal, speed, impulse, surface, object };
  }
}
