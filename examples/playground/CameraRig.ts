import { type PerspectiveCamera, Vector3 } from 'three';

import { type Car, RayHit, type VehicleWorld } from '../../src/index.js';

const DOWN = new Vector3(0, -1, 0);

/** Chase views follow from behind, the others sit on the car. */
const VIEWS = [
  { name: 'Chase, near', distance: 5.6, height: 1.9 },
  { name: 'Chase, far', distance: 8.4, height: 2.6 },
  { name: 'Bonnet', forward: 0.16, up: 0.84 },
  { name: 'Bumper', forward: 0.505, up: 0.45 },
] as const;

const ease = (dt: number, seconds: number): number => 1 - Math.exp(-dt / seconds);
/** The same angle, between -pi and pi. */
const wrap = (angle: number): number => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

/** Flat spots nod the camera once per turn of the wheel, in radians. Deep ones more, but never much. */
function jolt(car: Car): number {
  const beats = car.simulation.wheels.map((w) => (w.grounded ? w.tire.flatSpots.beat(w.rotation) : 0));
  return Math.min(0.006, Math.max(...beats) * 0.9) * Math.min(1, Math.abs(car.speed) / 8);
}

/**
 * The camera, with a look direction on top: push the stick left to look left, down to look
 * back. Chase views swing around the car, the others turn on the spot. Let go to look ahead.
 */
export class CameraRig {
  private index = 0;
  /** Direction the chase view trails behind, which lags a little in corners. */
  private heading: number | null = null;
  /** Look angle relative to the car, positive to the left. */
  private pan = 0;
  /** Lets flat spots shake the picture. */
  shake = true;
  private readonly forward = new Vector3();
  private readonly target = new Vector3();
  private readonly hit = new RayHit();

  constructor(private readonly camera: PerspectiveCamera) {}

  static readonly views: readonly string[] = VIEWS.map((v) => v.name);

  get view(): number {
    return this.index;
  }
  set view(index: number) {
    this.index = ((index % VIEWS.length) + VIEWS.length) % VIEWS.length;
  }

  /** Cuts to the car instead of swinging over to it, for after a reset. */
  snap(): void {
    this.heading = null;
    this.pan = 0;
  }

  update(car: Car, look: { readonly x: number; readonly y: number }, dt: number, world?: VehicleWorld): void {
    const reach = Math.min(1, Math.hypot(look.x, look.y));
    // The stick points where to look. It gets there at two thirds of its travel, less looks less far.
    const wanted = reach > 0 ? Math.atan2(-look.x, look.y) * Math.min(1, reach * 1.5) : 0;
    this.pan = wrap(this.pan + wrap(wanted - this.pan) * ease(dt, 0.09));

    const view = VIEWS[this.index]!,
      { camera, forward, target } = this;
    forward.set(0, 0, 1).applyQuaternion(car.quaternion);
    if ('distance' in view) {
      // Nose up or down says nothing about where the car points, so keep the last heading there.
      const direction = Math.hypot(forward.x, forward.z) > 0.2 ? Math.atan2(forward.x, forward.z) : (this.heading ?? 0);
      this.heading ??= direction;
      this.heading = wrap(this.heading + wrap(direction - this.heading) * ease(dt, 0.045));
      const angle = this.heading + this.pan;
      camera.position.set(
        car.position.x - Math.sin(angle) * view.distance,
        car.position.y + view.height,
        car.position.z - Math.cos(angle) * view.distance,
      );
      // Stays above hills behind the car.
      target.copy(camera.position).y += 4;
      if (world?.raycast(target, DOWN, 4.6, this.hit.reset()))
        camera.position.y = Math.max(camera.position.y, target.y - this.hit.distance + 0.6);
      camera.lookAt(target.copy(car.position).setY(car.position.y + 0.85));
      if (this.shake) camera.rotateX(jolt(car));
      return;
    }
    const { length, height } = car.config.chassis;
    camera.position.copy(car.localToWorld(target.set(0, height * view.up, length * view.forward)));
    camera.quaternion.copy(car.quaternion);
    camera.rotateY(Math.PI + this.pan);
    if (this.shake) camera.rotateX(jolt(car));
  }
}
