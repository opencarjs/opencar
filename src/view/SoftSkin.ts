import type { Matrix4, Mesh } from 'three';
import { BufferAttribute, type BufferGeometry, type Object3D, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import { clamp01, noise3, smoothstep } from '../physics/math.js';
import type { SoftBody } from '../physics/SoftBody.js';
import { isMesh } from '../three.js';

interface Skin {
  readonly mesh: Mesh;
  /** The mesh's own geometry, put back when the skin is disposed. */
  readonly original: BufferGeometry;
  readonly geometry: BufferGeometry;
  /** Car frame to mesh frame. */
  readonly toMesh: Matrix4;
  /** Undamaged positions in the car's frame. */
  readonly rest: Float32Array;
  readonly cells: Uint32Array;
  readonly fractions: Float32Array;
  readonly restNormals: Float32Array | null;
  /** Normals recomputed from the undamaged shape, to measure change against. */
  readonly faceNormals: Float32Array | null;
  creases: Float32Array | null;
}

/** Metal that trembles by less than this, in metres, is not worth redrawing. */
const VISIBLE = 0.0003;

/** Bends any meshes along with a {@link SoftBody} lattice. Runs on the CPU only when the body changes. */
export class SoftSkin {
  private readonly skins: Skin[] = [];
  private revision: number;
  private creaseDepth: number;
  private creaseFrequency: number;
  private readonly offsets: Float64Array;

  /** `root` must be placed in the car's frame. Bends copies of the geometries, so originals stay intact. */
  constructor(
    root: Object3D,
    private readonly body: SoftBody,
    { softBody }: CarConfig,
    filter: (mesh: Mesh) => boolean = () => true,
  ) {
    this.offsets = new Float64Array(body.nodes.length);
    // A new skin may be put on a body that is dented already. Then the first update has to bend it.
    const dented = body.nodes.some((v, i) => v !== body.rest[i]);
    this.revision = dented ? -1 : body.revision;
    this.creaseDepth = softBody.creaseDepth;
    this.creaseFrequency = softBody.creaseFrequency;
    root.updateWorldMatrix(true, true);
    const toCar = root.matrixWorld.clone().invert();
    root.traverse((object) => {
      if (isMesh(object) && filter(object)) this.add(object, toCar);
    });
  }

  private add(mesh: Mesh, toCar: Matrix4): void {
    const original = mesh.geometry;
    if (!original.getAttribute('position')) return;
    const geometry = (mesh.geometry = original.clone());
    const source = geometry.getAttribute('position');
    const { body } = this,
      count = source.count,
      matrix = toCar.clone().multiply(mesh.matrixWorld);
    const rest = new Float32Array(count * 3),
      cells = new Uint32Array(count),
      fractions = new Float32Array(count * 3),
      v = new Vector3();
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(source, i)
        .applyMatrix4(matrix)
        .toArray(rest, i * 3);
      const fx = clamp01((v.x - body.min.x) / body.size.x) * (body.nx - 1);
      const fy = clamp01((v.y - body.min.y) / body.size.y) * (body.ny - 1);
      const fz = clamp01((v.z - body.min.z) / body.size.z) * (body.nz - 1);
      const cx = Math.min(body.nx - 2, Math.floor(fx)),
        cy = Math.min(body.ny - 2, Math.floor(fy)),
        cz = Math.min(body.nz - 2, Math.floor(fz));
      cells[i] = body.index(cx, cy, cz);
      fractions.set([fx - cx, fy - cy, fz - cz], i * 3);
    }
    // Plain float buffers, whatever packing the source used.
    geometry.setAttribute(
      'position',
      new BufferAttribute(
        Float32Array.from({ length: count * 3 }, (_, i) => source.getComponent((i / 3) | 0, i % 3)),
        3,
      ),
    );
    const normal = geometry.getAttribute('normal');
    const restNormals = normal
      ? Float32Array.from({ length: count * 3 }, (_, i) => normal.getComponent((i / 3) | 0, i % 3))
      : null;
    if (restNormals) geometry.setAttribute('normal', new BufferAttribute(restNormals.slice(), 3));
    const faceNormals = restNormals && vertexNormals(geometry, new Float32Array(count * 3));
    this.skins.push({
      mesh,
      original,
      geometry,
      toMesh: matrix.clone().invert(),
      rest,
      cells,
      fractions,
      restNormals,
      faceNormals,
      creases: null,
    });
  }

  /** Call once per frame. Does nothing while the body keeps its shape and the creases their settings. */
  update({ softBody: { creaseDepth, creaseFrequency } }: CarConfig): void {
    const { body, offsets } = this;
    if (body.revision === this.revision && creaseDepth === this.creaseDepth && creaseFrequency === this.creaseFrequency)
      return;
    const restyled = creaseDepth !== this.creaseDepth || creaseFrequency !== this.creaseFrequency;
    if (creaseFrequency !== this.creaseFrequency) for (const skin of this.skins) skin.creases = null;
    this.revision = body.revision;
    this.creaseDepth = creaseDepth;
    this.creaseFrequency = creaseFrequency;
    let moved = restyled;
    for (let i = 0; i < offsets.length && !moved; i++)
      moved = Math.abs(body.nodes[i]! - body.rest[i]! - offsets[i]!) > VISIBLE;
    if (!moved) return;
    for (let i = 0; i < offsets.length; i++) offsets[i] = body.nodes[i]! - body.rest[i]!;
    for (const skin of this.skins) this.bend(skin, creaseDepth, creaseFrequency);
  }

  private bend(skin: Skin, creaseDepth: number, creaseFrequency: number): void {
    const {
        body: { nx, ny },
        offsets,
      } = this,
      { rest, cells, fractions, geometry, toMesh } = skin;
    const position = geometry.getAttribute('position') as BufferAttribute,
      out = position.array as Float32Array,
      m = toMesh.elements;
    const up = nx,
      along = nx * ny,
      corners = [0, 1, up, up + 1, along, along + 1, along + up, along + up + 1];
    for (let i = 0; i < cells.length; i++) {
      const p = i * 3,
        x = fractions[p]!,
        y = fractions[p + 1]!,
        z = fractions[p + 2]!,
        cell = cells[i]!;
      let dx = 0,
        dy = 0,
        dz = 0;
      for (let c = 0; c < 8; c++) {
        const w = (c & 1 ? x : 1 - x) * (c & 2 ? y : 1 - y) * (c & 4 ? z : 1 - z),
          n = (cell + corners[c]!) * 3;
        dx += w * offsets[n]!;
        dy += w * offsets[n + 1]!;
        dz += w * offsets[n + 2]!;
      }
      const bent = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (bent > 0.02 && creaseDepth > 0) {
        // The lattice is smooth; torn sheet metal is not.
        const creases = (skin.creases ??= makeCreases(rest, creaseFrequency)),
          k = creaseDepth * smoothstep(0.02, 0.28, bent);
        dx += k * creases[p]!;
        dy += k * creases[p + 1]!;
        dz += k * creases[p + 2]!;
      }
      const cx = rest[p]! + dx,
        cy = rest[p + 1]! + dy,
        cz = rest[p + 2]! + dz;
      out[p] = m[0] * cx + m[4] * cy + m[8] * cz + m[12];
      out[p + 1] = m[1] * cx + m[5] * cy + m[9] * cz + m[13];
      out[p + 2] = m[2] * cx + m[6] * cy + m[10] * cz + m[14];
    }
    position.needsUpdate = true;
    geometry.computeBoundingSphere();
    if (geometry.boundingBox) geometry.computeBoundingBox();
    const { restNormals, faceNormals } = skin;
    if (!restNormals || !faceNormals) return;
    // Add the change in shape to the authored normals, which keeps hard edges and baked shading.
    const normal = geometry.getAttribute('normal') as BufferAttribute,
      n = normal.array as Float32Array;
    vertexNormals(geometry, n);
    for (let p = 0; p < n.length; p += 3) {
      const ax = restNormals[p]! + n[p]! - faceNormals[p]!,
        ay = restNormals[p + 1]! + n[p + 1]! - faceNormals[p + 1]!,
        az = restNormals[p + 2]! + n[p + 2]! - faceNormals[p + 2]!;
      const length = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      n[p] = ax / length;
      n[p + 1] = ay / length;
      n[p + 2] = az / length;
    }
    normal.needsUpdate = true;
  }

  /** Gives every mesh its own undamaged geometry back and frees the copies. */
  dispose(): void {
    for (const { mesh, original, geometry } of this.skins) {
      if (mesh.geometry === geometry) mesh.geometry = original;
      geometry.dispose();
    }
  }
}

function makeCreases(rest: Float32Array, frequency: number): Float32Array {
  const out = new Float32Array(rest.length);
  // Folding |noise| gives sharp ridges between flat facets.
  const ridge = (x: number, y: number, z: number): number => 1 - 2.4 * Math.abs(noise3(x, y, z));
  for (let p = 0; p < rest.length; p += 3) {
    const x = rest[p]! * frequency,
      y = rest[p + 1]! * frequency,
      z = rest[p + 2]! * frequency;
    out[p] = ridge(x, y, z) * 0.7;
    out[p + 1] = ridge(x + 31.4, y + 7.7, z);
    out[p + 2] = ridge(x, y + 19.1, z + 53.3);
  }
  return out;
}

/** Area-weighted vertex normals, written to `out`. */
function vertexNormals(geometry: BufferGeometry, out: Float32Array): Float32Array {
  const p = geometry.getAttribute('position').array,
    index = geometry.getIndex()?.array,
    corners = index ? index.length : p.length / 3;
  out.fill(0);
  for (let i = 0; i + 2 < corners; i += 3) {
    const a = (index ? index[i]! : i) * 3,
      b = (index ? index[i + 1]! : i + 1) * 3,
      c = (index ? index[i + 2]! : i + 2) * 3;
    const ux = p[b]! - p[a]!,
      uy = p[b + 1]! - p[a + 1]!,
      uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!,
      vy = p[c + 1]! - p[a + 1]!,
      vz = p[c + 2]! - p[a + 2]!;
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    // Written out, because this runs for every triangle of a crashing car in every frame.
    out[a] = out[a]! + nx;
    out[a + 1] = out[a + 1]! + ny;
    out[a + 2] = out[a + 2]! + nz;
    out[b] = out[b]! + nx;
    out[b + 1] = out[b + 1]! + ny;
    out[b + 2] = out[b + 2]! + nz;
    out[c] = out[c]! + nx;
    out[c + 1] = out[c + 1]! + ny;
    out[c + 2] = out[c + 2]! + nz;
  }
  for (let q = 0; q < out.length; q += 3) {
    const length = Math.sqrt(out[q]! ** 2 + out[q + 1]! ** 2 + out[q + 2]! ** 2) || 1;
    out[q] = out[q]! / length;
    out[q + 1] = out[q + 1]! / length;
    out[q + 2] = out[q + 2]! / length;
  }
  return out;
}
