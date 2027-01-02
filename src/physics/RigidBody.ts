import { Quaternion, Vector3 } from 'three';

const r = new Vector3(),
  a = new Vector3(),
  b = new Vector3(),
  up = new Vector3(),
  spin = new Quaternion(),
  inverse = new Quaternion();

/**
 * A single rigid body. `position` is its centre of mass.
 *
 * The wheels of a car go along with its body forwards and sideways, but not up and down, where they have springs in
 * between. So the body weighs more in some directions than in others. All of that is in here: push it with the force
 * there is, at the place where it acts.
 */
export class RigidBody {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  readonly angularVelocity = new Vector3();
  /** Without what is `attached`. */
  mass = 1;
  /** Mass of the wheels and axles, in kg. */
  attached = 0;
  /** How far the centre of mass lies below `position` with them counted, in metres along the body's own y axis. */
  drop = 0;
  /** Principal moments in body axes. About y, the wheels turn with the body and count. */
  readonly inertia = new Vector3(1, 1, 1);
  readonly force = new Vector3();
  readonly torque = new Vector3();

  velocityAt(point: Vector3, out: Vector3): Vector3 {
    return out.crossVectors(this.angularVelocity, r.subVectors(point, this.position)).add(this.velocity);
  }

  /** With everything attached. */
  get wholeMass(): number {
    return this.mass + this.attached;
  }

  addForceAt(force: Vector3, point: Vector3): void {
    this.leverTo(point);
    const share = this.mass / this.wholeMass;
    this.force.addScaledVector(force, share).addScaledVector(up, (1 - share) * force.dot(up));
    this.torque.add(a.crossVectors(r, force));
  }

  applyImpulseAt(impulse: Vector3, point: Vector3): void {
    this.leverTo(point);
    const { mass, wholeMass } = this;
    this.velocity
      .addScaledVector(impulse, 1 / wholeMass)
      .addScaledVector(up, (1 / mass - 1 / wholeMass) * impulse.dot(up));
    this.turn(this.applyInverseInertia(a.crossVectors(r, impulse)));
  }

  /** The mass felt when pushing at `point` along the unit vector `direction`. */
  effectiveMass(point: Vector3, direction: Vector3): number {
    this.leverTo(point);
    const { mass, wholeMass } = this,
      angular = this.applyInverseInertia(a.crossVectors(r, direction)).cross(r).dot(direction);
    return 1 / (1 / wholeMass + (1 / mass - 1 / wholeMass) * direction.dot(up) ** 2 + angular);
  }

  /** Writes the body's own y axis to `up`, and the way from the common centre of mass to a point to `r`. */
  private leverTo(point: Vector3): void {
    const { x, y, z, w } = this.quaternion;
    up.set(2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w));
    r.subVectors(point, this.position).addScaledVector(up, this.drop);
  }

  /** Adds to the rotation, which is about the common centre of mass. Needs `up`. */
  private turn(change: Vector3): void {
    this.angularVelocity.add(change);
    this.velocity.addScaledVector(r.crossVectors(change, up), this.drop);
  }

  private applyInverseInertia(v: Vector3): Vector3 {
    return v
      .applyQuaternion(inverse.copy(this.quaternion).invert())
      .divide(this.inertia)
      .applyQuaternion(this.quaternion);
  }

  integrateVelocity(dt: number): void {
    this.velocity.addScaledVector(this.force, dt / this.mass);
    // Gyroscopic torque in body axes.
    inverse.copy(this.quaternion).invert();
    const w = a.copy(this.angularVelocity).applyQuaternion(inverse);
    b.copy(w).multiply(this.inertia).cross(w).applyQuaternion(this.quaternion).add(this.torque);
    up.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.turn(this.applyInverseInertia(b).multiplyScalar(dt));
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
  }

  integratePosition(dt: number): void {
    this.position.addScaledVector(this.velocity, dt);
    const w = this.angularVelocity,
      angle = w.length() * dt;
    if (angle > 1e-12) this.quaternion.premultiply(spin.setFromAxisAngle(a.copy(w).normalize(), angle)).normalize();
  }
}
