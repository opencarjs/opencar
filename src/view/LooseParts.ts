import {
  Box3,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three';

import type { Car } from '../Car.js';
import { isWindow } from '../physics/bodyParts.js';
import { CarHull } from '../physics/CarHull.js';
import { Debris } from '../physics/Debris.js';
import { frameTime } from '../physics/math.js';
import type { BodyPart } from '../state/carState.js';
import { isMesh } from '../three.js';
import { RayHit, type VehicleWorld } from '../world/VehicleWorld.js';

export interface LoosePartsOptions {
  /** Pieces that may lie around before the oldest disappears. */
  readonly most?: number;
  /** Shards of glass that may lie around. */
  readonly shards?: number;
}

interface Flying {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
  readonly velocity: Vector3;
  readonly spin: Vector3;
  /** Half its size along its own axes. */
  readonly half: Vector3;
  /** Where it is given up. */
  bottom: number;
  gravity: number;
  still: boolean;
}
interface Piece {
  readonly object: Object3D;
  readonly debris: Debris;
  /** From the axes of its box to those of its meshes. */
  readonly turned: Quaternion;
  /** Middle of its meshes, as seen from the middle of its box. */
  readonly offset: Vector3;
  /** Null once it is disposed. */
  car: AnyCar | null;
  readonly part: BodyPart;
}
type AnyCar = Pick<Car, 'on' | 'state' | 'simulation' | 'view' | 'disposed'>;

const SHARDS_PER_WINDOW = 60;
const DOWN = new Vector3(0, -1, 0);

/**
 * Bumpers, mirrors and broken glass that fly off cars. Bumpers and mirrors bounce off the world, and cars that are
 * watched knock them about. Add it to your scene next to the cars, `watch` them, and call `update` once per frame,
 * after the cars.
 */
export class LooseParts extends Group {
  /** Lets `MeshWorld` leave them out of the ground. */
  readonly isOpenCar = true;
  private readonly pieces: Piece[] = [];
  private readonly glass: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  private readonly shards: (Flying & { size: number; car: AnyCar | null; part: BodyPart })[];
  private nextShard = 0;
  private moving = 0;
  private readonly watching = new Map<AnyCar, () => void>();
  private readonly hulls = new Map<AnyCar, CarHull>();
  private readonly most: number;
  private readonly hit = new RayHit();
  private readonly from = new Vector3();
  private readonly turn = new Quaternion();
  private readonly axis = new Vector3();
  private readonly placing = new Matrix4();
  private readonly size = new Vector3();

  constructor(
    private readonly world: VehicleWorld,
    { most = 24, shards = 480 }: LoosePartsOptions = {},
  ) {
    super();
    this.most = most;
    const splinter = new BufferGeometry();
    splinter.setAttribute('position', new Float32BufferAttribute([-0.6, 0, -0.4, 0.7, 0, -0.2, -0.1, 0, 0.7], 3));
    splinter.computeVertexNormals();
    this.glass = new InstancedMesh(
      splinter,
      new MeshStandardMaterial({ color: '#a9c2c4', roughness: 0.15, metalness: 0.2, side: DoubleSide }),
      shards,
    );
    this.glass.frustumCulled = false;
    this.glass.count = 0;
    this.add(this.glass);
    this.shards = Array.from({ length: shards }, () => ({
      position: new Vector3(),
      quaternion: new Quaternion(),
      velocity: new Vector3(),
      spin: new Vector3(),
      half: new Vector3(0.02, 0.003, 0.02),
      bottom: 0,
      gravity: 0,
      still: true,
      size: 0,
      car: null,
      part: 'windscreen',
    }));
  }

  /** Undoes whatever transform the parent has, because everything in here is placed in the world. */
  private standStill(): void {
    this.matrixAutoUpdate = false;
    if (this.parent) {
      this.parent.updateWorldMatrix(true, false);
      this.matrix.copy(this.parent.matrixWorld).invert();
    } else this.matrix.identity();
    this.matrixWorldNeedsUpdate = true;
  }

  /** Catches what this car loses from now on, until it is disposed. Returns the function that stops it earlier. */
  watch(car: AnyCar): () => void {
    const stop = this.watching.get(car);
    if (stop) return stop;
    const offs = [
      car.on('bodyPart', ({ part, to }) => {
        if (to !== 'gone') return;
        if (isWindow(part)) this.shatter(car, part);
        else this.takeOff(car, part);
      }),
      // A repaired or rewound car has its parts back, so they no longer lie around.
      car.state.subscribe(
        (s) => s.body,
        (body) => {
          this.forget((owner, part) => owner === car && body[part] !== 'gone');
        },
      ),
    ];
    const unwatch = (): void => {
      for (const off of offs) off();
      this.watching.delete(car);
      this.hulls.delete(car);
      // What lies around stays, but no longer holds on to the car.
      for (const piece of [...this.pieces, ...this.shards]) if (piece.car === car) piece.car = null;
    };
    this.watching.set(car, unwatch);
    this.hulls.set(car, new CarHull(car.simulation));
    return unwatch;
  }

  private takeOff(car: AnyCar, part: BodyPart): void {
    if (this.most <= 0) return;
    const object = car.view.copyPiece(part);
    if (!object) return;
    this.standStill();
    if (this.pieces.length >= this.most) this.drop(this.pieces.shift()!);
    this.add(object);
    // Its box is measured along the car. Along the world it would be much too big for a bumper that flies off sideways.
    const turned = car.simulation.body.quaternion.clone(),
      along = turned.clone().invert(),
      box = new Box3(),
      corner = new Vector3();
    object.traverse((child) => {
      if (!isMesh(child)) return;
      const position = child.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++)
        box.expandByPoint(corner.fromBufferAttribute(position, i).applyQuaternion(along));
    });
    const middle = box.getCenter(new Vector3()),
      // What sticks out furthest is thin, so the box is a little smaller.
      half = box.getSize(new Vector3()).multiplyScalar(0.47).clampScalar(0.015, 5);
    const debris = new Debris(half, /Bumper/.test(part) ? 7 : 1.2, car.simulation.config.simulation.gravity),
      start = this.launch(car, object.position, 1);
    debris.body.position.copy(middle).applyQuaternion(turned).add(object.position);
    debris.body.quaternion.copy(turned);
    debris.body.velocity.copy(start.velocity);
    debris.body.angularVelocity.copy(start.spin);
    this.pieces.push({ object, debris, turned: along, offset: middle.negate(), car, part });
    this.place(this.pieces.at(-1)!);
  }

  private shatter(car: AnyCar, part: BodyPart): void {
    const pane = car.view.copyPiece(part);
    if (!pane) return;
    const points: Vector3[] = [];
    pane.traverse((object) => {
      if (!isMesh(object)) return;
      const position = object.geometry.getAttribute('position');
      for (let n = 0; n < SHARDS_PER_WINDOW; n++)
        points.push(
          new Vector3().fromBufferAttribute(position, Math.floor(Math.random() * position.count)).add(pane.position),
        );
    });
    free(pane);
    for (const point of points.slice(0, SHARDS_PER_WINDOW)) {
      const shard = this.shards[this.nextShard];
      if (!shard) return;
      this.nextShard = (this.nextShard + 1) % this.shards.length;
      const { position, velocity, spin } = this.launch(car, point, 2);
      shard.position.copy(position);
      shard.velocity.copy(velocity);
      shard.spin.copy(spin);
      shard.quaternion.identity();
      shard.still = false;
      Object.assign(shard, {
        car,
        part,
        bottom: point.y - 200,
        gravity: car.simulation.config.simulation.gravity,
        size: 0.02 + 0.045 * Math.random(),
      });
    }
    this.glass.count = this.shards.length;
    this.moving = Infinity;
  }

  /** Leaves with the speed of the car at that spot, and a little away from its middle. */
  private launch(car: AnyCar, at: Vector3, scatter: number): Flying {
    const { body } = car.simulation,
      random = (): number => (Math.random() - 0.5) * 2 * scatter;
    const velocity = body
      .velocityAt(at, new Vector3())
      .add(new Vector3().subVectors(at, body.position).normalize().multiplyScalar(1.5))
      .add(new Vector3(random(), 1 + Math.random() * scatter, random()));
    return {
      position: at.clone(),
      quaternion: new Quaternion(),
      velocity,
      spin: new Vector3(random() * 3, random() * 2, random() * 3),
      half: new Vector3(),
      bottom: at.y - 200,
      gravity: car.simulation.config.simulation.gravity,
      still: false,
    };
  }

  /** Moves everything that has not come to rest. */
  update(dt: number): void {
    this.standStill();
    for (const [car, unwatch] of Array.from(this.watching)) if (car.disposed) unwatch();
    const step = frameTime(dt, 1 / 20);
    const moving = this.pieces.length > 0 ? Array.from(this.hulls.values()) : [];
    for (const hull of moving) hull.update();
    for (const piece of this.pieces) {
      const rested = piece.debris.still;
      if (step > 0) piece.debris.update(step, this.world, moving);
      if (!rested || !piece.debris.still) this.place(piece);
    }
    if (this.moving === 0) return;
    this.moving = 0;
    this.shards.forEach((shard, i) => {
      if (!shard.still) {
        this.fly(shard, step);
        if (!shard.still) this.moving++;
      }
      this.size.setScalar(shard.size);
      this.glass.setMatrixAt(i, this.placing.compose(shard.position, shard.quaternion, this.size));
    });
    this.glass.instanceMatrix.needsUpdate = true;
  }

  private fly(part: Flying, dt: number): void {
    const { position, velocity, spin, quaternion, half } = part;
    velocity.y -= part.gravity * dt;
    // Splinters drop where they hit a wall.
    const way = velocity.length() * dt;
    if (
      way > 1e-4 &&
      this.world.raycast(position, this.axis.copy(velocity).normalize(), way, this.hit.reset()) &&
      Math.abs(this.hit.normal.y) < 0.6
    )
      velocity.addScaledVector(this.hit.normal, -1.2 * velocity.dot(this.hit.normal));
    position.addScaledVector(velocity, dt);
    const turning = spin.length();
    if (turning > 1e-4)
      quaternion.premultiply(this.turn.setFromAxisAngle(this.axis.copy(spin).divideScalar(turning), turning * dt));
    // How far it reaches down, the way it is turned.
    const turned = this.size.set(0, 1, 0).applyQuaternion(this.turn.copy(quaternion).invert()),
      rest = Math.abs(turned.x) * half.x + Math.abs(turned.y) * half.y + Math.abs(turned.z) * half.z;
    this.from.copy(position).y += 0.5;
    // Nothing below: it falls until it is far away.
    if (!this.world.raycast(this.from, DOWN, 0.5 + rest, this.hit.reset())) {
      if (position.y < part.bottom) part.still = true;
      return;
    }
    position.y += 0.5 + rest - this.hit.distance;
    if (velocity.y < 0) velocity.y *= -0.25;
    const grip = Math.exp(-dt * 4);
    velocity.x *= grip;
    velocity.z *= grip;
    spin.multiplyScalar(Math.exp(-dt * 7));
    // Everything ends up on one of its flat sides.
    const up = this.size.set(0, 1, 0).applyQuaternion(quaternion),
      flat = Math.acos(Math.min(1, Math.abs(up.y)));
    this.axis.crossVectors(up, this.from.set(0, up.y < 0 ? -1 : 1, 0));
    if (flat > 0.01 && this.axis.lengthSq() > 1e-9)
      quaternion.premultiply(this.turn.setFromAxisAngle(this.axis.normalize(), Math.min(flat, dt * (1 + 5 * flat))));
    if (velocity.lengthSq() < 0.05 && turning < 0.4 && flat < 0.02) part.still = true;
  }

  private place({ object, debris: { body }, turned, offset }: Piece): void {
    object.position.copy(offset).applyQuaternion(body.quaternion).add(body.position);
    object.quaternion.copy(body.quaternion).multiply(turned);
  }

  private forget(which: (car: AnyCar | null, part: BodyPart) => boolean): void {
    for (const piece of this.pieces.filter((p) => which(p.car, p.part))) {
      this.pieces.splice(this.pieces.indexOf(piece), 1);
      this.drop(piece);
    }
    for (const shard of this.shards)
      if (shard.size > 0 && which(shard.car, shard.part)) {
        Object.assign(shard, { car: null, size: 0, still: true });
        this.moving = Infinity;
      }
  }

  private drop({ object }: Piece): void {
    this.remove(object);
    free(object);
  }

  /** Clears the ground. */
  sweep(): void {
    this.forget(() => true);
  }

  /** Clears everything and leaves the scene. */
  override dispose(): void {
    this.removeFromParent();
    for (const unwatch of Array.from(this.watching.values())) unwatch();
    this.forget(() => true);
    this.glass.geometry.dispose();
    this.glass.material.dispose();
    this.glass.dispose();
  }
}

function free(root: Object3D): void {
  root.traverse((object) => {
    if (!isMesh(object)) return;
    object.geometry.dispose();
    const { material } = object;
    for (const each of Array.isArray(material) ? material : [material]) each.dispose();
  });
}
