import { expect, it } from 'bun:test';

import RAPIER from '@dimforge/rapier3d-compat';

import { RapierWorld } from '../examples/rapier/RapierWorld.js';
import { simulate } from './helpers.js';

it('pushes Rapier bodies as hard as they push back', async () => {
  await RAPIER.init();
  const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  physics.timestep = 1 / 240;
  physics.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0).setFriction(0));
  const crate = physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.6, 5));
  physics.createCollider(RAPIER.ColliderDesc.cuboid(0.6, 0.6, 0.6).setMass(300).setFriction(0), crate);
  physics.step();

  const car = simulate({}, { speed: 12 }, new RapierWorld(physics));
  car.drivetrain.selectGear(0);
  const before = car.body.wholeMass * car.body.velocity.z;
  for (let i = 0; i < 120; i++) {
    car.step(1 / 240);
    physics.step();
  }
  expect(crate.linvel().z).toBeGreaterThan(5);
  expect(car.forwardSpeed).toBeWithin(7, 11.5);
  // Rolling and air take a little from the car meanwhile.
  const after = car.body.wholeMass * car.body.velocity.z + 300 * crate.linvel().z;
  expect(after / before).toBeWithin(0.96, 1.005);
  physics.free();
});
