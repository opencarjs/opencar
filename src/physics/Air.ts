import { Quaternion, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import { clamp, clamp01 } from './math.js';
import type { RigidBody } from './RigidBody.js';
import type { Wheel } from './Wheel.js';

/** Seconds the air takes to follow when the car drives into or out of a draft. */
const DRAFT_LAG = 0.25;

/** Wind forces on the body. All numbers are from the last physics step. */
export class Air {
  /** Force against the direction of travel, in N. */
  drag = 0;
  /** Force onto the front and rear axle, in N. */
  downforceFront = 0;
  downforceRear = 0;
  /** Force under the floor that lifts the car, in N. Negative presses it down. */
  lift = 0;
  /** Angle at which air meets the floor, in radians. Positive comes from below. */
  angle = 0;
  /** How much of a draft the car feels, 0..1. Follows `state.draft` with a short delay. */
  draft = 0;
  /** How far the leading edge of the floor is off the road: 0 on its wheels, 1 once they hang free. */
  exposure = 0;

  private readonly velocity = new Vector3();
  private readonly inverse = new Quaternion();
  private readonly force = new Vector3();
  private readonly point = new Vector3();

  reset(): void {
    this.drag = this.downforceFront = this.downforceRear = this.lift = this.angle = this.draft = this.exposure = 0;
  }

  /** Share of rear downforce that is left behind another car. */
  rearShare({ aero }: CarConfig): number {
    return 1 - aero.draft.rearDownforceLoss * this.draft;
  }

  apply(
    body: RigidBody,
    origin: Vector3,
    wheels: readonly Wheel[],
    config: CarConfig,
    draft: number,
    dt: number,
  ): void {
    const { aero, chassis: c } = config,
      { velocity: v, force, point } = this;
    this.draft += (clamp01(draft) - this.draft) * (1 - Math.exp(-dt / DRAFT_LAG));
    v.copy(body.velocity).applyQuaternion(this.inverse.copy(body.quaternion).invert());
    const speed = v.length();
    if (speed < 0.1) {
      this.drag = this.downforceFront = this.downforceRear = this.lift = this.angle = 0;
      return;
    }
    const half = 0.5 * aero.airDensity * speed,
      middle = c.groundClearance + (c.height - c.groundClearance) / 2;
    const push = (x: number, y: number, z: number): void => {
      body.addForceAt(
        force.applyQuaternion(body.quaternion),
        point.set(x, y, z).applyQuaternion(body.quaternion).add(origin),
      );
    };

    // Against the nose or the tail, and against the flank when the car slides sideways.
    const along = -half * v.z * aero.dragArea * (1 - aero.draft.dragLoss * this.draft),
      across = -half * v.x * aero.sideArea;
    body.addForceAt(force.set(across, 0, along).applyQuaternion(body.quaternion), body.position);
    this.drag = (-(across * v.x) - along * v.z) / speed;

    // The springs of the axle in front tell how far the floor has come up there.
    const front = v.z >= 0;
    let hanging = 0;
    for (const w of wheels)
      if ((w.axle === 'front') === front)
        hanging += clamp01(-(w.compression + w.suspension.rideHeight) / w.suspension.droopTravel) / 2;
    this.exposure = hanging;

    // Much of the downforce comes from air rushing through the gap under the car.
    const dynamic = (half * (v.z * v.z)) / speed,
      gap = 1 - aero.groundEffect * hanging;
    this.downforceFront = dynamic * aero.downforceAreaFront * gap * (1 - aero.draft.frontDownforceLoss * this.draft);
    this.downforceRear = dynamic * aero.downforceAreaRear * gap * this.rearShare(config);
    for (const [down, end] of [
      [this.downforceFront, 0.5],
      [this.downforceRear, -0.5],
    ] as const) {
      force.set(0, -down, 0);
      push(0, c.centerOfMassHeight, c.wheelbase * end);
    }

    // The floor and roof are one big plate. Near the road little air gets under it. Held into the wind it
    // pulls at the front quarter like a wing, which is what keeps lifting a nose that has come up.
    this.angle = Math.asin(clamp(-v.y / speed, -1, 1));
    this.lift = -half * v.y * aero.floorArea * (0.1 + 0.9 * hanging);
    force.set(0, this.lift, 0);
    push((c.width / 4) * (v.x / speed), middle, (c.length / 4) * (v.z / speed));
  }
}
