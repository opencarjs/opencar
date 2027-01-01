import { Box3, Group, Mesh, type MeshStandardMaterial, type Object3D, Quaternion, Vector3 } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { RayHit, type VehicleWorld } from '../../src/index.js';

const ROAD = /road|track|asphalt|tarmac|street|pista|strasse|racing ?line|pit/i,
  /** What is only scenery. Driving through a painted tree is better than being stopped by its empty corner. */
  AIR = /tree|bush|leaf|leaves|foliage|crowd|people|spectator|sky|cloud|glass|light|shadow|flag|grid|fence_?mesh/i,
  SURFACES: readonly (readonly [RegExp, string])[] = [
    [/grass|lawn|meadow|field/i, 'grass'],
    [/gravel|trap/i, 'gravel'],
    [/sand|dirt|mud|soil|earth/i, 'dirt'],
    [/snow/i, 'snow'],
    [/\bice\b/i, 'ice'],
    [/concrete|curb|kerb/i, 'concrete'],
  ];
const DOWN = new Vector3(0, -1, 0),
  UP = new Vector3(0, 1, 0);

export interface OwnTrack {
  readonly root: Group;
  /** Meshes that look like the road, biggest first. */
  readonly roads: readonly Mesh[];
}

/** Its message is meant for the player. */
export class UnusableTrack extends Error {}

/** Reads a track from a `.glb` file that somebody has on their computer. It never leaves that computer. */
export async function readTrack(file: Blob): Promise<OwnTrack> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
    { scene } = await loader.parseAsync(await file.arrayBuffer(), '').catch((error: unknown) => {
      if (/DRACO/i.test(String(error)))
        throw new UnusableTrack('This file is packed with Draco, which is not supported here');
      if (/KTX2/i.test(String(error)))
        throw new UnusableTrack('This file has KTX2 textures, which are not supported here');
      throw error;
    });
  const roads: { readonly mesh: Mesh; readonly size: number }[] = [],
    meshes: Mesh[] = [];
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    if (object instanceof Mesh) meshes.push(object as Mesh);
  });
  const seeThrough = (m: MeshStandardMaterial): boolean => m.transparent || m.alphaTest > 0,
    materialOf = (mesh: Mesh): MeshStandardMaterial =>
      (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as MeshStandardMaterial;
  // Some programs export everything as transparent. It then says nothing.
  const tells = meshes.some((mesh) => !seeThrough(materialOf(mesh))),
    grounds = new Map<MeshStandardMaterial, Ground>();
  for (const mesh of meshes) {
    const material = materialOf(mesh),
      names = `${nameOf(mesh)} ${material.name}`,
      named = SURFACES.find(([pattern]) => pattern.test(names))?.[1];
    let ground = grounds.get(material);
    if (!ground) grounds.set(material, (ground = groundOf(material)));
    const surface = named ?? (ROAD.test(names) ? 'asphalt' : ground.surface),
      solid = !AIR.test(names) && !(tells && seeThrough(material));
    mesh.receiveShadow = true;
    Object.assign(mesh.userData, { solid, surface, map: 'none' });
    if (solid && surface === 'asphalt' && (ROAD.test(names) || ground.road)) {
      const { x, z } = new Box3().setFromObject(mesh).getSize(new Vector3());
      // A name is worth more than a colour.
      roads.push({ mesh, size: x * z * (ROAD.test(names) ? 1000 : 1) });
    }
  }
  if (meshes.length === 0) throw new UnusableTrack('There is nothing in this file to drive on');
  const root = new Group().add(scene);
  fit(root);
  return { root, roads: roads.sort((a, b) => b.size - a.size).map((r) => r.mesh) };
}

interface Ground {
  readonly surface: string;
  /** Dark and grey, like tarmac. */
  readonly road: boolean;
}

/** What something is probably made of, going by its average colour. Most tracks have no useful names. */
function groundOf(material: MeshStandardMaterial): Ground {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const context = canvas.getContext('2d', { willReadFrequently: true })!,
    tint = material.color.clone().convertLinearToSRGB();
  let [r, g, b] = [tint.r, tint.g, tint.b];
  const image = material.map?.image as CanvasImageSource | undefined;
  if (image) {
    context.drawImage(image, 0, 0, 16, 16);
    const { data } = context.getImageData(0, 0, 16, 16);
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]!;
      for (let c = 0; c < 3; c++) sum[c]! += data[i + c]! * alpha;
      sum[3]! += alpha * 255;
    }
    const weight = sum[3]! || 1;
    r *= sum[0]! / weight;
    g *= sum[1]! / weight;
    b *= sum[2]! / weight;
  }
  if (g >= r * 0.97 && b < g * 0.82) return { surface: 'grass', road: false };
  if (r > g * 1.04 && b < r * 0.8 && r < 0.9 && g > r * 0.6) return { surface: 'gravel', road: false };
  const most = Math.max(r, g, b),
    least = Math.min(r, g, b);
  return { surface: 'asphalt', road: most < 0.62 && most > 0.08 && most - least < 0.09 };
}

/** A mesh is often just called "Object_12", and what holds it has the real name. */
function nameOf(object: Object3D): string {
  const names: string[] = [];
  for (let node: Object3D | null = object; node && names.length < 3; node = node.parent) names.push(node.name);
  return names.join(' ');
}

/** Puts a track of any unit into metres, as far as its size gives that away, and its middle near the origin. */
function fit(root: Group): void {
  const box = new Box3().setFromObject(root),
    size = box.getSize(new Vector3());
  const long = Math.max(size.x, size.z);
  let scale = 1;
  while (long * scale < 120) scale *= 10;
  while (long * scale > 16_000) scale /= 10;
  const middle = box.getCenter(new Vector3()).multiplyScalar(scale);
  root.scale.setScalar(scale);
  root.position.set(-middle.x, -box.min.y * scale, -middle.z);
  root.updateMatrixWorld(true);
}

/** Finds a place to start: on the road if there is one, and looking the way that is longest clear. */
export function findStart(track: OwnTrack, world: VehicleWorld): { position: Vector3; quaternion: Quaternion } {
  const hit = new RayHit(),
    from = new Vector3();
  const floor = (x: number, y: number, z: number, deep: number): number | null =>
    world.raycast(from.set(x, y, z), DOWN, deep, hit.reset()) && Math.abs(hit.normal.y) > 0.8 ? y - hit.distance : null;

  const places: Vector3[] = [];
  for (const mesh of track.roads.slice(0, 10)) places.push(...onMesh(mesh, 12));
  if (places.length === 0) {
    const box = new Box3().setFromObject(track.root),
      size = box.getSize(new Vector3());
    for (let i = 0; i < 400 && places.length < 24; i++) {
      // A spiral from the middle outwards.
      const r = (i / 400) * 0.5,
        x = Math.cos(i * 2.4) * r * size.x,
        z = Math.sin(i * 2.4) * r * size.z;
      const y = floor(x, box.max.y + 1, z, size.y + 2);
      if (y !== null) places.push(new Vector3(x, y, z));
    }
  }
  let best = { clear: -1, position: new Vector3(0, 1, 0), angle: 0 };
  const road = (x: number, y: number, z: number): number | null => {
    const at = floor(x, y + 1.6, z, 4);
    return at !== null && Math.abs(at - y) < 0.5 && hit.surface === 'asphalt' ? at : null;
  };
  for (const place of places)
    for (let k = 0; k < 24; k++) {
      const angle = (k / 24) * Math.PI * 2,
        dx = Math.sin(angle),
        dz = Math.cos(angle);
      let y = place.y,
        clear = 0;
      // Walks ahead for as long as there is road, also a car's width to both sides.
      for (; clear < 240; clear += 6) {
        const x = place.x + dx * clear,
          z = place.z + dz * clear,
          next = road(x, y, z);
        if (next === null || road(x + dz * 3, next, z - dx * 3) === null || road(x - dz * 3, next, z + dx * 3) === null)
          break;
        y = next;
      }
      if (clear > best.clear) best = { clear, position: place, angle };
    }
  return {
    position: best.position.clone().addScaledVector(UP, 0.15),
    quaternion: new Quaternion().setFromAxisAngle(UP, best.angle),
  };
}

/** Some points on a mesh, in the world. */
function onMesh(mesh: Mesh, count: number): Vector3[] {
  const position = mesh.geometry.getAttribute('position'),
    index = mesh.geometry.getIndex(),
    faces = (index?.count ?? position.count) / 3,
    points: Vector3[] = [],
    corner = new Vector3();
  for (let n = 0; n < count; n++) {
    const face = Math.floor(((n + 0.5) / count) * faces),
      middle = new Vector3();
    for (let c = 0; c < 3; c++) {
      const i = face * 3 + c;
      middle.add(corner.fromBufferAttribute(position, index ? index.getX(i) : i));
    }
    mesh.localToWorld(middle.divideScalar(3));
    points.push(middle);
  }
  return points;
}
