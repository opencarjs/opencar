import { Quaternion, Vector3 } from 'three';

const r = new Vector3(),
  a = new Vector3(),
  b = new Vector3(),
  spin = new Quaternion(),
  inverse = new Quaternion();

/** A single rigid body. `position` is its centre of mass. */
export class RigidBody {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  readonly angularVelocity = new Vector3();
  mass = 1;
  /** Principal moments in body axes. */
  readonly inertia = new Vector3(1, 1, 1);
  readonly force = new Vector3();
  readonly torque = new Vector3();

  velocityAt(point: Vector3, out: Vector3): Vector3 {
    return out.crossVectors(this.angularVelocity, r.subVectors(point, this.position)).add(this.velocity);
  }

  addForceAt(force: Vector3, point: Vector3): void {
    this.force.add(force);
    this.torque.add(a.crossVectors(r.subVectors(point, this.position), force));
  }

  applyImpulseAt(impulse: Vector3, point: Vector3): void {
    this.velocity.addScaledVector(impulse, 1 / this.mass);
    this.angularVelocity.add(this.applyInverseInertia(a.crossVectors(r.subVectors(point, this.position), impulse)));
  }

  /** The mass felt when pushing at `point` along the unit vector `direction`. */
  effectiveMass(point: Vector3, direction: Vector3): number {
    r.subVectors(point, this.position);
    const angular = this.applyInverseInertia(a.crossVectors(r, direction)).cross(r).dot(direction);
    return 1 / (1 / this.mass + angular);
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
    this.angularVelocity.addScaledVector(this.applyInverseInertia(b), dt);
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
