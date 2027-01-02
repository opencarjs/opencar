import { type PerspectiveCamera, Vector3 } from 'three';

import type { Car } from '../Car.js';
import { clamp, ease, frameTime, smoothstep } from '../physics/math.js';
import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';
import { ramp } from './slides.js';

/** Trails behind the car. */
export interface ChaseView {
  readonly name: string;
  /** Metres behind the middle of the car. Cars longer than 4.5 m get more. */
  readonly distance: number;
  /** Metres above the road. Cars higher than 1.4 m get more. */
  readonly height: number;
}
/** Sits on the car and moves with it. */
export interface MountedView {
  readonly name: string;
  /** Where along the car, as a share of its length: 0 is its middle, 0.5 its nose. */
  readonly forward: number;
  /** How high, as a share of its height. */
  readonly up: number;
  /** How far to the left, as a share of its width. */
  readonly left?: number;
}
export type CameraView = ChaseView | MountedView;

/** The usual views. Mix them with your own in {@link ChaseCameraOptions.views}. */
export const cameraViews = {
  near: { name: 'Chase, near', distance: 5.6, height: 1.9 },
  far: { name: 'Chase, far', distance: 8.4, height: 2.6 },
  bonnet: { name: 'Bonnet', forward: 0.16, up: 0.84 },
  bumper: { name: 'Bumper', forward: 0.505, up: 0.45 },
} as const satisfies Record<string, CameraView>;

export interface ChaseCameraOptions {
  /** What the camera stays out of. The world that the car drives in, unless you say otherwise. `null` is nothing. */
  readonly world?: VehicleWorld | null;
  /** What `view` chooses from. Near, far, bonnet and bumper by default. */
  readonly views?: readonly CameraView[];
  /** Lets crashes and flat spots shake the picture. Off by default for people who ask their system for less motion. */
  readonly shake?: boolean;
  /** Degrees that the field of view opens up at high speed. 6 by default, and 0 for people who ask for less motion. */
  readonly widen?: number;
}

/** Where the player looks: x to the right and y ahead, each from -1 to 1. Zero looks straight ahead. */
export interface Look {
  readonly x: number;
  readonly y: number;
}

const DOWN = new Vector3(0, -1, 0),
  AHEAD: Look = { x: 0, y: 0 };
/** Seconds the camera needs to follow a turn. Much more than this, and the car feels like a ship. */
const LAG = 0.045;
/** Metres between the camera and the ground, and between it and walls. */
const ABOVE_GROUND = 0.6,
  OFF_WALLS = 0.3;
/** Things this far apart on both sides of the line of sight leave the view open. Posts and trees do. */
const SLIM = 0.45;

/** The same angle, between -pi and pi. */
const wrap = (angle: number): number => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
const wantsCalm = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A camera that follows a car, or sits on it. It stays close behind in turns, above the ground and out of walls.
 *
 * ```ts
 * const chase = new ChaseCamera(camera);
 * chase.update(car, dt); // every frame, after the car
 * chase.view++; // the next view
 * ```
 */
export class ChaseCamera {
  readonly views: readonly CameraView[];
  world: VehicleWorld | null | undefined;
  shake: boolean;
  widen: number;
  private index = 0;
  /** Direction it trails behind. Null before it has seen the car. */
  private heading: number | null = null;
  /** Look angle relative to the car, positive to the left. */
  private pan = 0;
  /** How far out it may go before it meets a wall, as a share of its distance. */
  private free = 1;
  /** How far the ground lifts it, in metres. */
  private lift = 0;
  /** What is left of the last crash, 0 to 1. */
  private kick = 0;
  private time = 0;
  /** Whether it knows where the car was a frame ago. */
  private following = false;
  /** The field of view without what speed adds, and with it as it was set last. */
  private fov = { plain: 0, set: 0, more: 0 };
  private readonly position = new Vector3();
  private readonly velocity = new Vector3();
  private readonly forward = new Vector3();
  private readonly target = new Vector3();
  private readonly roof = new Vector3();
  private readonly high = new Vector3();
  private readonly way = new Vector3();
  private readonly side = new Vector3();
  private readonly hit = new RayHit();

  constructor(
    readonly camera: PerspectiveCamera,
    { world, views = Object.values(cameraViews), shake, widen }: ChaseCameraOptions = {},
  ) {
    if (views.length === 0) throw new Error('A ChaseCamera needs at least one view');
    const calm = wantsCalm();
    this.world = world;
    this.views = views;
    this.shake = shake ?? !calm;
    this.widen = widen ?? (calm ? 0 : 6);
  }

  /** Number of the view in `views`. Counting past the last one starts over. */
  get view(): number {
    return this.index;
  }
  set view(index: number) {
    const { length } = this.views;
    this.index = ((index % length) + length) % length;
  }

  /** Cuts to the car instead of swinging over to it. A car that jumps away is followed like this anyway. */
  snap(): void {
    this.heading = null;
    this.following = false;
    this.pan = this.lift = this.kick = this.fov.more = 0;
    this.free = 1;
  }

  /** Call it once per frame, after the car. Keep calling it while the game is paused to let the player look around. */
  update({ simulation }: Pick<Car, 'simulation'>, dt: number, look: Look = AHEAD): void {
    const step = frameTime(dt, 1),
      { camera, forward, target } = this,
      { position, quaternion, config } = simulation,
      view = this.views[this.index]!;
    this.feel(position, simulation.body.velocity, step);
    const reach = Math.min(1, Math.hypot(look.x, look.y)),
      // The stick points where to look. It gets there at two thirds of its travel, less looks less far.
      wanted = reach > 0 ? Math.atan2(-look.x, look.y) * Math.min(1, reach * 1.5) : 0;
    this.pan = wrap(this.pan + wrap(wanted - this.pan) * ease(step, 0.09));
    forward.set(0, 0, 1).applyQuaternion(quaternion);
    if ('distance' in view) {
      // Nose up or down says nothing about where the car points, so keep the last heading there.
      const direction = Math.hypot(forward.x, forward.z) > 0.2 ? Math.atan2(forward.x, forward.z) : (this.heading ?? 0);
      this.heading ??= direction;
      this.heading = wrap(this.heading + wrap(direction - this.heading) * ease(step, LAG));
      const angle = this.heading + this.pan,
        { length, height } = config.chassis,
        distance = view.distance + Math.max(0, length - 4.5) * 0.9,
        taller = Math.max(0, height - 1.4) * 0.75;
      camera.position.set(
        position.x - Math.sin(angle) * distance,
        position.y + view.height + taller,
        position.z - Math.cos(angle) * distance,
      );
      const world = this.world === undefined ? simulation.world : this.world;
      if (world) this.keepClear(world, this.roof.copy(position).setY(position.y + config.chassis.height + 0.2), step);
      else {
        this.free = 1;
        this.lift = 0;
      }
      // From close by it looks over the car rather than onto its roof.
      camera.lookAt(target.copy(position).setY(position.y + 0.85 + 0.5 * taller + 0.5 * (1 - this.free)));
    } else {
      const { length, width, height } = config.chassis;
      target.set((view.left ?? 0) * width, view.up * height, view.forward * length);
      camera.position.copy(target.applyQuaternion(quaternion).add(position));
      camera.quaternion.copy(quaternion);
      camera.rotateY(Math.PI + this.pan);
    }
    if (this.shake) {
      const swing = 0.012 * this.kick;
      camera.rotateX(beatOf(simulation) + swing * Math.sin(this.time * 61));
      camera.rotateZ(0.7 * swing * Math.sin(this.time * 47));
    }
    this.openUp(simulation.body.velocity.length(), step);
  }

  /** Notices crashes, and a car that was put somewhere else. */
  private feel(position: Vector3, velocity: Vector3, dt: number): void {
    if (dt === 0) return;
    if (this.following) {
      const change = this.velocity.distanceTo(velocity),
        pull = change / dt;
      if (this.position.distanceTo(position) > 3 + 2 * Math.max(velocity.length(), change) * dt) this.snap();
      // No crash stops a car within one frame. A reset does.
      else if (pull < 1500) this.kick = Math.max(this.kick, ramp(pull, 70, 500));
    }
    this.following = true;
    this.kick = this.kick < 0.01 ? 0 : this.kick * Math.exp(-dt / 0.14);
    this.time += dt;
    this.position.copy(position);
    this.velocity.copy(velocity);
  }

  /** Keeps the camera above the ground, and on this side of walls. `roof` is a place above the car. */
  private keepClear(world: VehicleWorld, roof: Vector3, dt: number): void {
    const { hit, high, way } = this,
      { position } = this.camera;
    high.copy(position).y += 3;
    const far = way.subVectors(high, roof).length();
    let lift = 0;
    // From high up it finds the ground even inside a hill. But under a bridge that would be the top of the bridge.
    if (
      !world.raycast(roof, way.divideScalar(far), far, hit.reset()) &&
      world.raycast(high, DOWN, 3 + ABOVE_GROUND, hit.reset())
    )
      lift = 3 + ABOVE_GROUND - hit.distance;
    this.lift = lift > this.lift ? lift : this.lift + (lift - this.lift) * ease(dt, 0.1);
    position.y += this.lift;

    const length = way.subVectors(position, roof).length();
    way.divideScalar(length);
    let free = 1;
    if (world.raycast(roof, way, length + OFF_WALLS, hit.reset())) {
      const { distance } = hit,
        room = distance - OFF_WALLS / Math.max(0.3, Math.abs(way.dot(hit.normal)));
      if (room < length && !this.isSlim(world, roof, distance + 0.6)) free = clamp(room / length, 0.05, 1);
    }
    // In at once, or the wall would be in the picture. Out again slowly.
    this.free = free < this.free ? free : this.free + (free - this.free) * ease(dt, 0.2);
    if (free - this.free < 0.001) this.free = free;
    position.copy(roof).addScaledVector(way, length * this.free);
  }

  /** Whether what is in the way can be seen past on both sides, such as a post. */
  private isSlim(world: VehicleWorld, roof: Vector3, distance: number): boolean {
    const { side, way, target, hit } = this;
    side.set(way.z, 0, -way.x).setLength(SLIM);
    for (const sign of [-1, 1])
      if (world.raycast(target.copy(roof).addScaledVector(side, sign), way, distance, hit.reset())) return false;
    return true;
  }

  /** Widens the view at speed. Your own changes to `camera.fov` stay, for example for narrow windows. */
  private openUp(speed: number, dt: number): void {
    const { camera, fov } = this;
    if (camera.fov !== fov.set) fov.plain = camera.fov;
    fov.more += (this.widen * smoothstep(12, 75, speed) - fov.more) * ease(dt, 0.2);
    if (Math.abs(fov.more) < 0.005) fov.more = 0;
    const next = fov.plain + fov.more;
    if (Math.abs(next - camera.fov) > 0.01 || (fov.more === 0 && next !== camera.fov)) {
      camera.fov = next;
      camera.updateProjectionMatrix();
    }
    fov.set = camera.fov;
  }
}

/** Flat spots nod the camera once per turn of the wheel, in radians. Deep ones more, but never much. */
function beatOf({ wheels, forwardSpeed }: Car['simulation']): number {
  let most = 0;
  for (const w of wheels) if (w.grounded) most = Math.max(most, w.tire.flatSpots.beat(w.rotation));
  return Math.min(0.006, most * 0.9) * Math.min(1, Math.abs(forwardSpeed) / 8);
}
