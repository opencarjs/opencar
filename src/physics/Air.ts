import { Quaternion, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarState } from '../state/carState.js';
import { clamp, clamp01, noise3 } from './math.js';
import type { RigidBody } from './RigidBody.js';
import { loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';
import type { Wheel } from './Wheel.js';

/** Seconds the air takes to follow when the car drives into or out of a draft. */
const DRAFT_LAG = 0.25;

const SAVED = [
  'drag',
  'downforceFront',
  'downforceRear',
  'lift',
  'speed',
  'ahead',
  'angle',
  'draft',
  'exposure',
  'wind',
  'time',
] as const;

/** Wind forces on the body. All numbers are from the last physics step. */
export class Air {
  /** Force against the direction of travel, in N. */
  drag = 0;
  /** Force onto the front and rear axle, in N. */
  downforceFront = 0;
  downforceRear = 0;
  /** Force under the floor that lifts the car, in N. Negative presses it down. */
  lift = 0;
  /** Speed of the air past the car in m/s, and the part of it that comes from ahead. */
  speed = 0;
  ahead = 0;
  /** Angle at which air meets the floor, in radians. Positive comes from below. */
  angle = 0;
  /** How much of a draft the car feels, 0..1. Follows `state.draft` with a short delay. */
  draft = 0;
  /** How far the leading edge of the floor is off the road: 0 on its wheels, 1 once they hang free. */
  exposure = 0;

  /** The air as it moves now, gusts included, in world space and m/s. */
  readonly wind = new Vector3();
  private time = 0;
  private readonly velocity = new Vector3();
  private readonly travel = new Vector3();
  private readonly inverse = new Quaternion();
  private readonly force = new Vector3();
  private readonly point = new Vector3();

  reset(): void {
    this.drag = this.downforceFront = this.downforceRear = this.lift = this.angle = this.draft = this.exposure = 0;
    this.speed = this.ahead = 0;
  }

  save(): SavedFields {
    return saveFields(this, SAVED);
  }

  load(saved: Saved | undefined, where: string): void {
    loadFields(this, SAVED, saved, where);
  }

  /** Share of rear downforce that is left behind another car. */
  rearShare({ aero }: CarConfig): number {
    return 1 - aero.draft.rearDownforceLoss * this.draft;
  }

  /** `sprungRatio` is the share of the car's mass that `body` has. The rest is in the wheels. */
  apply(
    body: RigidBody,
    origin: Vector3,
    wheels: readonly Wheel[],
    config: CarConfig,
    { draft, wind }: Pick<CarState, 'draft' | 'wind'>,
    sprungRatio: number,
    dt: number,
  ): void {
    const { aero, chassis: c } = config,
      { velocity: v, force, point } = this;
    this.draft += (clamp01(draft) - this.draft) * (1 - Math.exp(-dt / DRAFT_LAG));
    this.time += dt;
    // Gusts take a second or two to come and go, and hit one place after another.
    const gust = wind.gusts > 0 ? 1 + wind.gusts * 1.6 * noise3(this.time * 0.7, origin.x * 0.02, origin.z * 0.02) : 1;
    this.wind.fromArray(wind.velocity).multiplyScalar(Math.max(0, gust));
    this.inverse.copy(body.quaternion).invert();
    // What counts is how the car moves through the air, not over the ground.
    v.copy(body.velocity).sub(this.wind).applyQuaternion(this.inverse);
    const travel = this.travel.copy(body.velocity).applyQuaternion(this.inverse),
      speed = (this.speed = v.length());
    this.ahead = v.z;
    if (speed < 0.1) {
      this.drag = this.downforceFront = this.downforceRear = this.lift = this.angle = 0;
      return;
    }
    const half = 0.5 * aero.airDensity * speed,
      middle = c.groundClearance + (c.height - c.groundClearance) / 2;
    const push = (x: number, y: number, z: number): void => {
      body.addForceAt(
        force.applyQuaternion(body.quaternion),
        // Heights grow as forces along the road shrink, like that of the center of mass.
        point
          .set(x, y / sprungRatio, z)
          .applyQuaternion(body.quaternion)
          .add(origin),
      );
    };

    // Against the nose or the tail, and against the flank when the car slides sideways. Both have to slow the wheels
    // down as well, which the mass of the body leaves out. Forces up and down reach those through the springs.
    const along = -half * v.z * aero.dragArea * (1 - aero.draft.dragLoss * this.draft),
      across = -half * v.x * aero.sideArea;
    force.set(0, 0, along * sprungRatio);
    push(0, c.centerOfMassHeight, 0);
    // The nose catches more of a side wind than the tail, so it turns the car away from it.
    force.set(across * sprungRatio, 0, 0);
    push(0, middle, 0.08 * c.length * (v.z / speed));
    this.drag = -(across * travel.x + along * travel.z) / Math.max(1, travel.length());

    // The springs of the axle in front tell how far the floor has come up there.
    const front = v.z >= 0;
    let hanging = 0;
    for (const w of wheels)
      if ((w.axle === 'front') === front)
        hanging += clamp01(-(w.compression + w.suspension.rideHeight) / w.suspension.droopTravel) / 2;
    this.exposure = hanging;

    // Much of the downforce comes from air rushing through the gap under the car. Only air from ahead or behind counts:
    // wings and floors lose their hold in a slide, and cars that go sideways have been known to take off.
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
