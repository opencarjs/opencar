import { BoxGeometry, ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Shape, Vector3 } from 'three';

import { type BodyStyle, bodyStyles, styleOf } from '../config/bodyStyles.js';
import type { CarConfig, Vec3 } from '../config/index.js';
import { clamp, DEG } from '../physics/math.js';
import { loadFields, saveFields } from '../physics/snapshot.js';
import { createMachine } from '../state/machine.js';
import { BodyShape } from '../view/bodyModel.js';
import { type CarPart, definePart, perConfig } from './part.js';

const wing = createMachine('stowed', {
  stowed: { raise: 'raised', brake: 'braking', break: 'broken' },
  raised: { stow: 'stowed', brake: 'braking', break: 'broken' },
  braking: { raise: 'raised', stow: 'stowed', break: 'broken' },
  broken: { repair: 'stowed' },
});

export interface ActiveAeroOptions {
  /** Speed at which it rises, in m/s. It goes down again a little slower. */
  readonly raiseSpeed?: number;
  /** Speed above which hard braking stands it up as an air brake, in m/s. */
  readonly airBrakeSpeed?: number;
  /** Downforce area in m^2 while raised. Downforce in N is half the air density times this times speed squared. */
  readonly downforceArea?: number;
  /** Drag area in m^2 while standing up as an air brake. */
  readonly airBrakeArea?: number;
  /** Closing speed of a hit near it that breaks it, in m/s. */
  readonly breakSpeed?: number;
  /** Turn this off to move it only with `car.send('wing.raise')` and so on. */
  readonly automatic?: boolean;
  /** Where it pivots, in the car's frame. Needed with your own body model. Defaults to the tail of the built-in one. */
  readonly position?: Vec3;
  /** Your own wing, centred on its pivot. Each car gets a copy. */
  readonly object?: Object3D;
}

/** Height in metres, angle in degrees, and share of the full downforce and drag. */
const POSES = {
  stowed: { lift: 0, tilt: 0, down: 0, drag: 0 },
  raised: { lift: 0.15, tilt: 9, down: 1, drag: 0.08 },
  braking: { lift: 0.17, tilt: 52, down: 1.25, drag: 1 },
  broken: { lift: 0.05, tilt: -14, down: 0, drag: 0.1 },
} as const;

/** A wing that rises with speed and stands up under braking, until a crash or `car.send('wing.break')` breaks it. */
export function activeAero({
  raiseSpeed = 25,
  airBrakeSpeed = 28,
  downforceArea = 0.55,
  airBrakeArea = 0.75,
  breakSpeed = 7,
  automatic = true,
  position,
  object,
}: ActiveAeroOptions = {}): CarPart<
  'wing',
  'stowed' | 'raised' | 'braking' | 'broken',
  'raise' | 'stow' | 'brake' | 'break' | 'repair'
> {
  const on = (config: CarConfig, style: BodyStyle): Vec3 => {
    if (position) return position;
    const shape = new BodyShape(config, style),
      { wing: at } = style;
    return [0, shape.section(at).at(-1)![1] + 0.012, at * shape.length];
  };
  // Air pushes at the same place on every body, because its style is only a look.
  const place = (config: CarConfig): Vec3 => on(config, bodyStyles.coupe);
  return definePart({
    name: 'wing',
    machine: wing,
    breakage: { position: place, radius: 1, speed: breakSpeed },
    create(context) {
      const { simulation } = context,
        pose: { -readonly [K in keyof typeof POSES.stowed]: number } = { ...POSES.stowed },
        force = new Vector3(),
        at = new Vector3();
      const pivot = perConfig(simulation, () => place(simulation.config));
      return {
        step(dt) {
          const speed = simulation.forwardSpeed;
          if (automatic) {
            if (speed > airBrakeSpeed * (context.state === 'braking' ? 0.5 : 1) && simulation.brakePedal > 0.5)
              context.send('brake');
            else if (speed > raiseSpeed * (context.state === 'stowed' ? 1 : 0.75)) context.send('raise');
            else context.send('stow');
          }
          const target = POSES[context.state],
            // It snaps off, but takes a third of a second to move on its own.
            share = 1 - Math.exp(-dt / (context.state === 'broken' ? 0.02 : 0.1));
          for (const key of ['lift', 'tilt', 'down', 'drag'] as const) pose[key] += (target[key] - pose[key]) * share;
          const { air } = simulation;
          const pressure =
            0.5 *
            simulation.config.aero.airDensity *
            air.ahead *
            Math.abs(air.ahead) *
            air.rearShare(simulation.config);
          if (air.ahead <= 0 || pose.down + pose.drag < 1e-3) return;
          force.set(0, -pressure * downforceArea * pose.down, -pressure * airBrakeArea * pose.drag);
          context.applyForce(force, at.set(...pivot()));
        },
        save: () => saveFields(pose, Object.keys(pose)),
        load: (saved) => loadFields(pose, Object.keys(pose), saved, 'wing'),
        view() {
          const own = object ? null : buildWing(simulation.config.chassis.width, simulation.config.visuals.trim);
          const root = new Group(),
            // A copy, because several cars may share this definition. In a group, because it may have a rotation of its own.
            blade = object ? new Group().add(object.clone()) : own!.blade,
            [x, y, z] = on(simulation.config, styleOf(simulation.config));
          root.add(blade);
          if (own) root.add(own.struts);
          root.position.set(x, y, z);
          return {
            object: root,
            update() {
              blade.position.y = pose.lift;
              blade.rotation.x = pose.tilt * DEG;
              // One of its two mounts has gone.
              blade.rotation.z = context.state === 'broken' ? 0.16 : 0;
              if (!own) return;
              own.struts.position.y = pose.lift;
              own.struts.children[1]!.visible = context.state !== 'broken';
            },
            dispose: () => own?.dispose(),
          };
        },
      };
    },
  });
}

function buildWing(width: number, color: string): { blade: Group; struts: Group; dispose: () => void } {
  const material = new MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.2 }),
    span = width * 0.74,
    chord = 0.25;
  // An aerofoil seen from the side, thick in front and thin behind.
  const profile = new Shape();
  profile.moveTo(chord * 0.35, 0);
  profile.bezierCurveTo(chord * 0.4, 0.02, chord * 0.1, 0.026, -chord * 0.65, 0.006);
  profile.lineTo(-chord * 0.65, 0);
  profile.closePath();
  const foil = new ExtrudeGeometry(profile, { depth: span, bevelEnabled: false, curveSegments: 12 })
    .rotateY(-Math.PI / 2)
    .translate(span / 2, 0, 0);
  const strut = new BoxGeometry(0.018, 0.17, 0.05).translate(0, -0.085, 0);
  const blade = new Group().add(new Mesh(foil, material)),
    struts = new Group();
  for (const side of [1, -1]) {
    const mesh = new Mesh(strut, material);
    mesh.position.x = side * clamp(span * 0.32, 0.1, 1);
    struts.add(mesh);
  }
  for (const mesh of [...blade.children, ...struts.children]) mesh.castShadow = mesh.receiveShadow = true;
  return {
    blade,
    struts,
    dispose: () => {
      foil.dispose();
      strut.dispose();
      material.dispose();
    },
  };
}
