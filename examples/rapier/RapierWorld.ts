import { Ray, type RigidBody, type World } from '@dimforge/rapier3d-compat';
import type { PushableBody, RayHit, VehicleWorld } from 'opencarjs';
import { Vector3 } from 'three';

/**
 * Lets opencar drive on Rapier's colliders and push its bodies. Copy this file into your game.
 *
 * It works one way: the car pushes bodies that it touches. Things that fall on a parked car go through it,
 * because Rapier does not know about the car.
 */
export class RapierWorld implements VehicleWorld {
  private readonly ray = new Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  private readonly bodies = new WeakMap<RigidBody, PushableBody>();

  constructor(private readonly physics: World) {}

  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    this.ray.origin = origin;
    this.ray.dir = direction;
    const found = this.physics.castRayAndGetNormal(this.ray, maxDistance, false);
    if (!found) return false;
    hit.distance = found.timeOfImpact;
    hit.normal.copy(found.normal);
    hit.object = found.collider;
    const body = found.collider.parent();
    if (body) {
      const { x, y, z } = origin,
        d = found.timeOfImpact;
      const speed = body.velocityAtPoint({ x: x + direction.x * d, y: y + direction.y * d, z: z + direction.z * d });
      hit.velocity.copy(speed);
      if (body.isDynamic()) hit.body = this.pushable(body);
    }
    return true;
  }

  private pushable(body: RigidBody): PushableBody {
    let pushable = this.bodies.get(body);
    if (!pushable) this.bodies.set(body, (pushable = makePushable(body)));
    return pushable;
  }
}

function makePushable(body: RigidBody): PushableBody {
  const arm = new Vector3();
  return {
    velocityAt: (point, out) => out.copy(body.velocityAtPoint(point)),
    effectiveMass(point, direction) {
      // How easily it moves along the direction, and how easily it turns when it is hit off centre.
      const moves = body.effectiveInvMass(),
        turns = body.effectiveWorldInvInertia();
      const { x, y, z } = arm.copy(point).sub(body.worldCom()).cross(direction);
      return (
        1 /
        (moves.x * direction.x ** 2 +
          moves.y * direction.y ** 2 +
          moves.z * direction.z ** 2 +
          turns.m11 * x * x +
          turns.m22 * y * y +
          turns.m33 * z * z +
          2 * (turns.m12 * x * y + turns.m13 * x * z + turns.m23 * y * z))
      );
    },
    applyImpulseAt: (impulse, point) => body.applyImpulseAtPoint(impulse, point, true),
  };
}
