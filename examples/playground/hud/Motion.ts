import { Quaternion, Vector3 } from 'three';

import type { Car } from '../../../src/index.js';

/** How often the traces take a sample, and how many they keep: eight seconds. */
const RATE = 30,
  KEPT = 8 * RATE;

/** One moment of the traces. Pedals from 0 to 1, steering from -1 (left) to 1, forces in g. */
export interface Sample {
  readonly throttle: number;
  readonly brake: number;
  readonly steer: number;
  readonly side: number;
  readonly ahead: number;
}

/** What a passenger would feel: the forces, and how the body moves. Works it out from one frame to the next. */
export class Motion {
  /** Acceleration in g: to the right, ahead, and up. Standing still, the ground pushes up with 1. */
  readonly force = { side: 0, ahead: 0, up: 1 };
  /** The hardest the car was pushed to each side, in g. */
  readonly most = { side: 0, ahead: 0, braking: 0 };
  /** In degrees. Positive pitch lifts the nose, positive roll leans to the right. */
  pitch = 0;
  roll = 0;
  /** In degrees, clockwise like a compass. 0 is the way +z points. */
  heading = 0;
  /** In degrees per second, positive to the right. */
  yawRate = 0;
  /** Between where the nose points and where the car goes, in degrees. Positive when the tail hangs out to the left. */
  drift = 0;
  /** The fastest since the last reset, in m/s. */
  topSpeed = 0;
  /** Driven since the last reset, in metres. */
  distance = 0;
  readonly samples: Sample[] = [];
  private since = 0;
  /** Part of a sample that is still to be taken back. */
  private owed = 0;
  private car: Car | null = null;
  private placed = -1;
  private readonly velocity = new Vector3();
  private readonly position = new Vector3();
  private readonly change = new Vector3();
  private readonly local = new Vector3();
  private readonly nose = new Vector3();
  private readonly left = new Vector3();
  private readonly back = new Quaternion();

  reset(): void {
    Object.assign(this.most, { side: 0, ahead: 0, braking: 0 });
    Object.assign(this.force, { side: 0, ahead: 0, up: 1 });
    this.topSpeed = this.distance = this.since = 0;
    this.samples.length = 0;
  }

  /** Takes back the last seconds of the traces. The update that follows gets no time. */
  rewind(seconds: number): void {
    this.owed += seconds * RATE;
    const samples = Math.floor(this.owed);
    this.owed -= samples;
    this.samples.length = Math.max(0, this.samples.length - samples);
  }

  update(car: Car, dt: number): void {
    const { body, placed } = car.simulation,
      { velocity: v } = body;
    // A car that was put somewhere else did not drive there.
    if (car !== this.car || placed !== this.placed) {
      this.car = car;
      this.placed = placed;
      this.velocity.copy(v);
      this.position.copy(car.position);
      this.reset();
    }
    this.back.copy(car.quaternion).invert();
    this.nose.set(0, 0, 1).applyQuaternion(car.quaternion);
    this.left.set(1, 0, 0).applyQuaternion(car.quaternion);
    const degrees = 180 / Math.PI;
    this.pitch = Math.asin(Math.max(-1, Math.min(1, this.nose.y))) * degrees;
    const upright = new Vector3(0, 1, 0).applyQuaternion(car.quaternion).y;
    this.roll = Math.atan2(this.left.y, upright) * degrees;
    this.heading = (360 - Math.atan2(this.nose.x, this.nose.z) * degrees) % 360;
    this.yawRate = -body.angularVelocity.y * degrees;
    const speed = Math.hypot(v.x, v.z);
    this.local.copy(v).applyQuaternion(this.back);
    // Too slow, and the direction is only noise.
    this.drift = speed < 2 ? 0 : Math.atan2(this.local.x, Math.abs(this.local.z)) * degrees;
    // Measured on the road, so that a car that is held in place gets nowhere.
    const moved = Math.hypot(car.position.x - this.position.x, car.position.z - this.position.z);
    this.position.copy(car.position);
    if (dt <= 0) {
      // Whatever changed meanwhile was no force.
      this.velocity.copy(v);
      return;
    }

    this.change
      .copy(v)
      .sub(this.velocity)
      .divideScalar(dt * 9.81);
    this.velocity.copy(v);
    // Gravity is felt as the ground that pushes back.
    this.change.y += 1;
    this.change.applyQuaternion(this.back);
    const { force, most } = this,
      blend = 1 - Math.exp(-dt / 0.08);
    force.side += (-this.change.x - force.side) * blend;
    force.ahead += (this.change.z - force.ahead) * blend;
    force.up += (this.change.y - force.up) * blend;
    most.side = Math.max(most.side, Math.abs(force.side));
    most.ahead = Math.max(most.ahead, force.ahead);
    most.braking = Math.max(most.braking, -force.ahead);
    this.topSpeed = Math.max(this.topSpeed, speed);
    this.distance += moved;

    this.since += dt;
    if (this.since < 1 / RATE) return;
    this.since %= 1 / RATE;
    const { throttle, brake, steer } = car.input;
    this.samples.push({ throttle, brake, steer, side: force.side, ahead: force.ahead });
    if (this.samples.length > KEPT) this.samples.shift();
  }

  /** How many samples a full trace has. */
  static readonly kept = KEPT;
}
