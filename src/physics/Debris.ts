import { Quaternion, Vector3 } from 'three';

import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import type { CarHull } from './CarHull.js';
import { clamp } from './math.js';
import { RigidBody } from './RigidBody.js';

const AXES = ['x', 'y', 'z'] as const,
  STEP = 1 / 120,
  BOUNCE = 0.3,
  FRICTION = 0.55,
  ROUNDS = 6,
  /** Depth that is left alone, so that something lying still does not tremble. */
  SLOP = 0.004;

interface Contact {
  readonly point: Vector3;
  readonly normal: Vector3;
  /** Velocity of what it touches. */
  readonly velocity: Vector3;
  depth: number;
  push: number;
  bounce: number;
}

/** A box that came off a car. It falls, slides and tumbles, hits whatever the world has, and is hit by cars. */
export class Debris {
  readonly body = new RigidBody();
  still = false;
  private readonly corners: readonly Vector3[];
  private readonly reach: number;
  private readonly contacts: Contact[] = [];
  private touching = 0;
  private calm = 0;
  private bottom: number | null = null;
  private readonly before = new Vector3();
  private readonly turned = new Quaternion();
  private readonly longest: (typeof AXES)[number];
  /** Its middle, and points along its longest side, close enough together that no post fits between them. */
  private readonly spine: readonly Vector3[];
  private readonly found = { point: new Vector3(), normal: new Vector3(), velocity: new Vector3() };
  private readonly hit = new RayHit();
  private readonly v = new Vector3();
  private readonly w = new Vector3();
  private readonly arm = new Vector3();
  private readonly turn = new Quaternion();

  /** `half` is half its size along its own axes, `gravity` is in m/s². */
  constructor(
    private readonly half: Vector3,
    mass: number,
    private readonly gravity = 9.81,
  ) {
    const { x, y, z } = half;
    this.body.mass = mass;
    // Evens out very flat and very long boxes, which would spin in ways that look wrong.
    const least = (mass * (x * x + y * y + z * z)) / 12;
    this.body.inertia.set(
      Math.max(least, (mass * (y * y + z * z)) / 3),
      Math.max(least, (mass * (x * x + z * z)) / 3),
      Math.max(least, (mass * (x * x + y * y)) / 3),
    );
    this.reach = half.length();
    const corners: Vector3[] = [],
      // A bumper is long. Between its ends it would let a post through.
      along = (size: number): readonly number[] => (size > 0.5 ? [-1, -0.5, 0, 0.5, 1] : [-1, 1]);
    for (const a of along(x))
      for (const b of [-1, 1]) for (const c of along(z)) corners.push(new Vector3(a * x, b * y, c * z));
    this.corners = corners;
    this.longest = AXES.reduce((a, b) => (half[b] > half[a] ? b : a));
    const count = 2 * Math.ceil(half[this.longest] / 0.2) + 1;
    this.spine = [
      new Vector3(),
      ...Array.from({ length: count }, (_, i) => {
        const at = new Vector3();
        at[this.longest] = half[this.longest] * ((2 * i) / (count - 1) - 1);
        return at;
      }),
    ];
  }

  update(dt: number, world: VehicleWorld, cars: readonly CarHull[]): void {
    const near = cars.filter((hull) => this.isNear(hull, dt));
    if (this.still) {
      this.touching = 0;
      for (const hull of near) this.meet(hull, dt);
      if (this.touching === 0 && !this.isCarried(world)) return;
      this.still = false;
      this.calm = 0;
    }
    const steps = Math.max(1, Math.ceil(dt / STEP - 1e-6)),
      h = dt / steps;
    for (let i = 0; i < steps && !this.still; i++) this.step(h, world, near, i === 0 ? dt : 0);
  }

  /** What it lies on moves, or is no longer there. */
  private isCarried(world: VehicleWorld): boolean {
    const { body, hit } = this;
    if (body.position.y < (this.bottom ?? -Infinity)) return false;
    return (
      !world.raycast(body.position, this.v.set(0, -1, 0), this.reach + 0.05, hit.reset()) ||
      hit.velocity.lengthSq() > 1e-6
    );
  }

  private isNear(hull: CarHull, dt: number): boolean {
    const { chassis } = hull.car.config,
      { body } = hull.car;
    const far =
      this.reach +
      chassis.length / 2 +
      chassis.height +
      this.v.subVectors(body.velocity, this.body.velocity).length() * dt;
    return body.position.distanceToSquared(this.body.position) < far * far;
  }

  private step(h: number, world: VehicleWorld, near: readonly CarHull[], swept: number): void {
    const { body } = this;
    this.touching = 0;
    // Cars have already moved for the whole frame.
    for (const hull of near) this.meet(hull, swept);

    body.velocity.y -= this.gravity * h;
    this.before.copy(body.position);
    this.turned.copy(body.quaternion);
    body.integratePosition(h);
    this.sweep(world);
    for (const corner of this.corners) this.feel(corner, world);
    this.solve();

    if (body.position.y < (this.bottom ??= body.position.y - 200)) this.still = true;
    const carried = this.contacts.slice(0, this.touching).some((c) => c.velocity.lengthSq() > 1e-6);
    const slow = !carried && body.velocity.lengthSq() < 0.02 && body.angularVelocity.lengthSq() < 0.08;
    this.calm = slow && this.touching > 0 ? this.calm + h : 0;
    if (this.calm > 0.4) this.still = true;
  }

  /**
   * Follows points along its leading edge from where they were to where they are, so that it cannot jump through
   * things. Its middle is one of them.
   */
  private sweep(world: VehicleWorld): void {
    const { body, hit, v, w, arm, before, found } = this;
    // Which of its two shorter sides goes first? Without the edge there, a post would be inside before it is noticed.
    const way = v.copy(body.velocity).setY(0).applyQuaternion(this.turn.copy(this.turned).invert()),
      side = AXES.filter((axis) => axis !== this.longest).reduce((a, b) =>
        Math.abs(way[b]) > Math.abs(way[a]) ? b : a,
      ),
      ahead = Math.sign(way[side]) * this.half[side];
    let part = 1;
    for (const point of this.spine) {
      if (point !== this.spine[0]) point[side] = ahead;
      const from = v.copy(point).applyQuaternion(this.turned),
        aside = from.length();
      // This end already sticks in something, and a way out of there must not count as a way in.
      if (aside > 1e-6 && world.raycast(before, w.copy(from).divideScalar(aside), aside, hit.reset())) continue;
      from.add(before);
      const path = w.copy(point).applyQuaternion(body.quaternion).add(body.position).sub(from),
        length = path.length();
      if (length < 1e-4 || !world.raycast(from, path.divideScalar(length), length, hit.reset())) continue;
      // Ground is for the corners to feel. Stopping here would glue it down.
      if (aside > 1e-6 && Math.abs(hit.normal.y) > 0.7) continue;
      const reached = Math.max(0, hit.distance - 0.01) / length;
      if (reached >= part) continue;
      part = reached;
      found.point.copy(from).addScaledVector(path, hit.distance);
      found.velocity.copy(hit.velocity);
      found.normal.copy(hit.normal).multiplyScalar(path.dot(hit.normal) > 0 ? -1 : 1);
    }
    if (part === 1) return;
    body.position.lerpVectors(before, arm.copy(body.position), part);
    body.quaternion.copy(this.turned);
    this.touch(found.normal, false, 0, found.velocity, found.point);
  }

  /** Is anything between the middle and this corner? Then that much of it is inside. */
  private feel(corner: Vector3, world: Pick<VehicleWorld, 'raycast'>): void {
    const { body, hit } = this,
      towards = this.v.copy(corner).applyQuaternion(body.quaternion),
      length = towards.length();
    towards.divideScalar(length);
    if (!world.raycast(body.position, towards, length, hit.reset())) return;
    const into = towards.dot(hit.normal);
    this.touch(
      hit.normal,
      into > 0,
      (length - hit.distance) * Math.abs(into),
      hit.velocity,
      this.w.copy(body.position).addScaledVector(towards, length),
    );
  }

  private meet(hull: CarHull, swept: number): void {
    const { body, hit, v, w } = this,
      { car } = hull;
    // Where it would be now if it had moved along with the car, and the way from there. That is what the car ran over.
    if (swept > 0) {
      car.body.velocityAt(body.position, w).sub(body.velocity).multiplyScalar(swept);
      const length = w.length();
      if (length > 0.02) {
        v.copy(body.position).add(w);
        w.divideScalar(-length);
        if (hull.raycast(v, w, length, hit.reset())) {
          body.position.copy(v).addScaledVector(w, Math.max(0, hit.distance - 0.02));
          this.touch(hit.normal, false, 0, hit.velocity, body.position);
        }
      }
    }
    for (const corner of this.corners) this.feel(corner, hull);

    // Small things fit under the floor, but not under the wheels.
    for (const wheel of car.wheels) {
      const { radius, width } = wheel.tireConfig,
        centre = v
          .set(wheel.restPosition.x, radius, wheel.restPosition.z)
          .applyQuaternion(car.body.quaternion)
          .add(car.origin);
      const inside = w.subVectors(centre, body.position).applyQuaternion(this.turn.copy(body.quaternion).invert());
      inside.set(
        clamp(inside.x, -this.half.x, this.half.x),
        clamp(inside.y, -this.half.y, this.half.y),
        clamp(inside.z, -this.half.z, this.half.z),
      );
      const point = inside.applyQuaternion(body.quaternion).add(body.position),
        out = this.arm.subVectors(point, centre),
        distance = out.length();
      const axle = hit.normal.set(1, 0, 0).applyQuaternion(car.body.quaternion);
      if (distance > radius || Math.abs(out.dot(axle)) > width / 2 + 0.02) continue;
      const depth = radius - distance;
      // Squeezed against the road it has to go somewhere, so a tire spits it out.
      out.y = 0;
      if (out.lengthSq() < 1e-6) out.copy(axle);
      out.normalize().setY(0.25).normalize();
      car.body.velocityAt(point, hit.velocity);
      this.touch(out, false, Math.min(depth, 0.03), hit.velocity, point);
    }
  }

  private touch(normal: Vector3, turned: boolean, depth: number, velocity: Vector3, point: Vector3): void {
    let contact = this.contacts[this.touching];
    if (!contact)
      this.contacts.push(
        (contact = {
          point: new Vector3(),
          normal: new Vector3(),
          velocity: new Vector3(),
          depth: 0,
          push: 0,
          bounce: 0,
        }),
      );
    this.touching++;
    contact.point.copy(point);
    contact.normal.copy(normal).multiplyScalar(turned ? -1 : 1);
    contact.velocity.copy(velocity);
    contact.depth = depth;
    contact.push = 0;
    const closing = this.body.velocityAt(contact.point, this.arm).sub(velocity).dot(contact.normal);
    contact.bounce = closing < -0.7 ? -BOUNCE * closing : 0;
  }

  private solve(): void {
    const { body, v, w } = this,
      contacts = this.contacts.slice(0, this.touching);
    for (let round = 0; round < ROUNDS; round++)
      for (const c of contacts) {
        const { point, normal } = c,
          speed = body.velocityAt(point, v).sub(c.velocity),
          closing = speed.dot(normal);
        const push = Math.max(0, c.push + (c.bounce - closing) * body.effectiveMass(point, normal)),
          change = push - c.push;
        c.push = push;
        if (change !== 0) body.applyImpulseAt(w.copy(normal).multiplyScalar(change), point);
        if (push === 0) continue;
        const slide = body.velocityAt(point, v).sub(c.velocity);
        slide.addScaledVector(normal, -slide.dot(normal));
        const sliding = slide.length();
        if (sliding < 1e-4) continue;
        slide.divideScalar(sliding);
        const rub = Math.min(sliding * body.effectiveMass(point, slide), (FRICTION * push) / ROUNDS);
        body.applyImpulseAt(w.copy(slide).multiplyScalar(-rub), point);
      }
    // Out of whatever it is in, without gaining speed from that.
    const moved = w.set(0, 0, 0);
    for (const { normal, depth } of contacts) {
      const left = depth - SLOP - moved.dot(normal);
      if (left > 0) moved.addScaledVector(normal, left * 0.5);
    }
    body.position.add(moved);
    // Rolling and rattling take energy, too.
    if (this.touching > 0) body.angularVelocity.multiplyScalar(0.985);
  }
}
