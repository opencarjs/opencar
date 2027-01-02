import { BufferAttribute, type BufferGeometry, Group, type Material, Mesh, type Object3D } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { type CarModel, defineCarConfig } from '../../src/index.js';
import file from './models/concept.glb';

/** A mid-engined two-seater with a naturally aspirated V10. */
export const conceptConfig = defineCarConfig({
  name: 'Concept',
  chassis: {
    mass: 1390,
    frontWeight: 0.43,
    inertiaScale: [1, 0.85, 1],
    centerOfMassHeight: 0.4,
    wheelbase: 2.8,
    trackFront: 1.955,
    trackRear: 1.965,
    length: 4.36,
    width: 2.2,
    height: 1.15,
    groundClearance: 0.125,
  },
  engine: {
    position: 'middle',
    torqueCurve: [
      [0, 180],
      [1000, 310],
      [3000, 430],
      [5000, 510],
      [6500, 540],
      [7800, 505],
      [8600, 420],
    ],
    idleRpm: 950,
    limiterRpm: 8500,
    inertia: 0.12,
    turbo: { enabled: false },
  },
  transmission: {
    gears: [3.13, 2.19, 1.63, 1.29, 1.03, 0.84, 0.69],
    finalDrive: 4.1,
    shiftTime: 0.06,
    clutchEngageTime: 0.05,
    clutchTorque: 900,
    launchRpm: 5200,
    upshiftRpmLight: 3600,
    upshiftRpmFull: 8350,
    downshiftRpmLight: 1700,
    downshiftRpmFull: 5200,
  },
  suspension: {
    front: { springRate: 46_000, bumpDamping: 2300, reboundDamping: 3900, antiRollBar: 26_000 },
    rear: { springRate: 58_000, bumpDamping: 2700, reboundDamping: 4500, antiRollBar: 15_000 },
  },
  tires: {
    front: { radius: 0.384, width: 0.255, rimRadius: 0.3, lateralGrip: 1.21, longitudinalGrip: 1.24 },
    rear: { radius: 0.384, width: 0.315, rimRadius: 0.3, lateralGrip: 1.27, longitudinalGrip: 1.34 },
  },
  brakes: { front: { maxTorque: 3900, discRadius: 0.2 }, rear: { maxTorque: 2300, discRadius: 0.2 } },
  aero: { dragArea: 0.72, downforceAreaFront: 0.22, downforceAreaRear: 0.38 },
  audio: { engine: { model: 'exotic-v10' } },
});

/** The half of a mesh on one side of the car, because its two indicators are one mesh. */
function half(mesh: Mesh, side: 1 | -1): Mesh {
  const geometry: BufferGeometry = mesh.geometry.clone(),
    index = geometry.getIndex()!,
    position = geometry.getAttribute('position');
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
    if (corners.reduce((sum, c) => sum + position.getX(c), 0) * side > 0) kept.push(...corners);
  }
  geometry.setIndex(new BufferAttribute(new Uint32Array(kept), 1));
  const part = new Mesh(geometry, mesh.material);
  part.position.copy(mesh.position);
  part.quaternion.copy(mesh.quaternion);
  part.scale.copy(mesh.scale);
  mesh.parent!.add(part);
  return part;
}

let loading: Promise<CarModel> | null = null;

/** Loads the model once. One car at a time can wear it. */
export function loadConceptCar(): Promise<CarModel> {
  return (loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  }));
}

async function load(): Promise<CarModel> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
    { scene } = await loader.loadAsync(file);
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- says what the caller expects to find
  const find = <T extends Object3D = Mesh>(name: string): T => {
    const found = scene.getObjectByName(name);
    if (!found) throw new Error(`The concept car has no "${name}"`);
    return found as T;
  };
  const body = new Group().add(scene);
  // Its axles are not quite in the middle.
  scene.position.z = -0.086;
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.castShadow = object.receiveShadow = true;
    if ((object.material as Material).name === 'Glass') object.castShadow = false;
  });
  const corners = ['FrontL', 'FrontR', 'RearL', 'RearR'] as const;
  const wheels = corners.map((corner) => {
    const wheel = find<Object3D>(`Wheel${corner}`);
    // They were modelled steered and rolled.
    wheel.quaternion.identity();
    return wheel;
  });
  type Four<T> = [T, T, T, T];
  const signals = find('BodyTurnsignalsRear'),
    left = half(signals, 1),
    right = half(signals, -1);
  signals.removeFromParent();
  const headlights = find('BodyHeadlights'),
    taillights = find('BodyTaillights');
  const mirror = (side: 'L' | 'R'): Object3D[] =>
    ['', 'Color1', 'Color2'].map((part) => find<Object3D>(`BodyDoor${side}Mirror${part}`));
  return {
    body,
    wheels: wheels as Four<Object3D>,
    calipers: corners.map((corner) => find(`Wheel${corner}BrakePad`)) as Four<Mesh>,
    brakeDiscs: corners.map((corner) => find(`Wheel${corner}BrakeDisc`)) as Four<Mesh>,
    lamps: {
      drl: headlights,
      lowBeam: headlights,
      highBeam: headlights,
      tail: taillights,
      brake: taillights,
      left,
      right,
    },
    bodyParts: {
      windscreen: find('BodyWindshield'),
      rearWindow: find('BodyRearwindow'),
      leftWindow: find('BodyDoorLWindow'),
      rightWindow: find('BodyDoorRWindow'),
      leftMirror: mirror('L'),
      rightMirror: mirror('R'),
      frontBumper: find<Object3D>('BodyHood'),
    },
    // Seats and dashboard stay as they are, which also saves work in a crash.
    deformable: (mesh) => !/^(Interior|Engine|Axles)/.test(mesh.name) && !mesh.parent?.name.startsWith('Interior'),
  };
}
