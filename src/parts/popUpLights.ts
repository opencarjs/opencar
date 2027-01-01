import {
  type BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Shape,
} from 'three';

import type { CarConfig, Vec3 } from '../config/index.js';
import { clamp, DEG } from '../physics/math.js';
import { loadFields } from '../physics/snapshot.js';
import { createMachine } from '../state/machine.js';
import { BodyShape } from '../view/bodyModel.js';
import { type CarPart, definePart, perConfig } from './part.js';

const flap = createMachine('down', {
  down: { raise: 'up', break: 'broken' },
  up: { lower: 'down', break: 'broken' },
  broken: { repair: 'down' },
});

export interface PopUpLightOptions {
  /** Seconds to go all the way up. */
  readonly duration?: number;
  /** Angle of the raised flap in degrees. */
  readonly angle?: number;
  /** Closing speed of a hit near one that breaks it, in m/s. */
  readonly breakSpeed?: number;
  /** Hinge of the left one in the car's frame. The right one mirrors it. Needed with your own body model. */
  readonly position?: Vec3;
  /** Your own flaps, left and right, each with its hinge at the origin and its lamp, a mesh inside it, in `lamp`. Each car gets a copy. */
  readonly models?: readonly [PopUpModel, PopUpModel];
}
export interface PopUpModel {
  readonly object: Object3D;
  readonly lamp: Mesh;
}

type PopUp<N extends string> = CarPart<N, 'down' | 'up' | 'broken', 'raise' | 'lower' | 'break' | 'repair'>;

/**
 * Headlights that flip up when switched on. They are two parts, so one can break and leave the car winking.
 *
 * ```ts
 * new Car({}, { parts: [...popUpLights()] });
 * ```
 */
export function popUpLights(options: PopUpLightOptions = {}): readonly [PopUp<'popUpLeft'>, PopUp<'popUpRight'>] {
  return [popUp('popUpLeft', 0, options), popUp('popUpRight', 1, options)];
}

function popUp<const N extends string>(
  name: N,
  index: 0 | 1,
  { duration = 0.45, angle = 42, breakSpeed = 7, position, models }: PopUpLightOptions,
): PopUp<N> {
  const side = index === 0 ? 1 : -1;
  /** Hinge of the flap and the slope of the bonnet under it. */
  const place = (config: CarConfig): { at: Vec3; slope: number } => {
    if (position) return { at: [side * position[0], position[1], position[2]], slope: 0 };
    const shape = new BodyShape(config),
      x = shape.half * 0.56;
    const height = (s: number): number => {
      const row = shape.section(s);
      for (let i = row.length - 1; i > 0; i--) {
        const [x1, y1] = row[i - 1]!,
          [x0, y0] = row[i]!;
        if (x1 >= x) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
      }
      return row.at(-1)![1];
    };
    const back = height(0.72),
      front = height(0.8);
    return {
      at: [side * x, back + 0.006, 0.72 * shape.length],
      slope: Math.atan((back - front) / (0.08 * shape.length)),
    };
  };
  return definePart({
    name,
    machine: flap,
    breakage: {
      position: (config) => place(config).at,
      radius: 0.85,
      speed: breakSpeed,
    },
    replaces: ['lowBeam', 'highBeam'],
    create(context) {
      const { simulation } = context,
        headlamp = simulation.headlamps[index];
      let raised = 0,
        wanted = false,
        before: string = context.state;
      const hinge = perConfig(simulation, () => place(simulation.config));
      return {
        step(dt) {
          const on = simulation.state.getState().lights.headlights !== 'off';
          // Only reacts when something changes, so your own commands hold in between.
          if (on !== wanted || (before === 'broken' && context.state !== 'broken'))
            context.send(on ? 'raise' : 'lower');
          wanted = on;
          before = context.state;
          if (context.state !== 'broken') {
            const way = context.state === 'up' ? 1 : -1;
            raised = clamp(raised + (way * dt) / duration, 0, 1);
          }
          // It lights the road once it is nearly up. A broken one stays where it was, and dark.
          headlamp.level = context.state === 'broken' ? 0 : clamp(raised * 3 - 2, 0, 1);
          headlamp.height = hinge().at[1] + 0.07;
        },
        save: () => ({ raised, wanted, before }),
        load(saved) {
          const fields = { raised, wanted, before };
          loadFields(fields, Object.keys(fields), saved, 'pop-up light');
          ({ raised, wanted, before } = fields);
        },
        view() {
          const { at, slope } = hinge(),
            model = models && copyModel(models[index]),
            own = model ? null : buildFlap(simulation.config.visuals.paint, angle);
          const root = new Group(),
            flapObject = model?.object ?? own!.object;
          root.position.set(...at);
          root.rotation.x = slope;
          root.add(flapObject);
          const lamp = model?.lamp ?? own!.lamp;
          return {
            object: root,
            lamps: { lowBeam: lamp, highBeam: lamp },
            headlamp: index,
            update() {
              const eased = raised * raised * (3 - 2 * raised);
              flapObject.rotation.x = -eased * (angle * DEG + slope);
              flapObject.rotation.z = context.state === 'broken' ? side * -0.2 : 0;
            },
            dispose: () => own?.dispose(),
          };
        },
      };
    },
  });
}

/** Several cars may share a definition, so each gets its own copy, with the lamp inside that copy. */
function copyModel({ object, lamp }: PopUpModel): PopUpModel {
  const originals: Object3D[] = [],
    copies: Object3D[] = [],
    copy = object.clone();
  object.traverse((o) => originals.push(o));
  copy.traverse((o) => copies.push(o));
  const found = copies[originals.indexOf(lamp)];
  if (!found) throw new Error('The lamp of a pop-up light must be part of its object');
  // In a group, because the model may have a rotation of its own.
  return { object: new Group().add(copy), lamp: found as Mesh };
}

/** A wedge that lies flush in the bonnet. Turned up by `angle`, its glass faces straight ahead. */
function buildFlap(paint: string, angle: number): PopUpModel & { dispose: () => void } {
  const width = 0.25,
    long = 0.21,
    tall = 0.115,
    a = angle * DEG;
  const body = new MeshPhysicalMaterial({
      color: paint,
      metalness: 0.35,
      roughness: 0.38,
      clearcoat: 1,
      side: DoubleSide,
    }),
    glass = new MeshStandardMaterial({ color: '#aab4be', roughness: 0.2, metalness: 0.1, side: DoubleSide });
  // Side view: hinge, front edge of the lid, and the bottom of the glass.
  const wedge = new Shape();
  wedge.moveTo(0, 0);
  wedge.lineTo(long, 0);
  wedge.lineTo(long - tall * Math.sin(a), -tall * Math.cos(a));
  wedge.closePath();
  const shell: BufferGeometry = new ExtrudeGeometry(wedge, { depth: width, bevelEnabled: false })
    .rotateY(-Math.PI / 2)
    .translate(width / 2, 0, 0);
  const pane = new PlaneGeometry(width * 0.86, tall * 0.74).rotateX(a);
  const object = new Group(),
    lamp = new Mesh(pane, glass);
  lamp.position.set(
    0,
    (-tall * Math.cos(a)) / 2 - 0.004 * Math.sin(a),
    long - (tall * Math.sin(a)) / 2 + 0.004 * Math.cos(a),
  );
  object.add(new Mesh(shell, body), lamp);
  for (const mesh of object.children) mesh.castShadow = mesh.receiveShadow = true;
  return {
    object,
    lamp,
    dispose: () => {
      shell.dispose();
      pane.dispose();
      body.dispose();
      glass.dispose();
    },
  };
}
