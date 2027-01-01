import type { Mesh } from 'three';
import { Matrix4, type Object3D, Quaternion, Vector3 } from 'three';

import { isInstancedMesh, isMesh } from '../three.js';
import { TriangleBvh } from './TriangleBvh.js';
import type { RayHit, VehicleWorld } from './VehicleWorld.js';

export interface MeshWorldOptions {
  /** Names the surface of a mesh. Defaults to `mesh.userData.surface`, then `'asphalt'`. */
  readonly surface?: (mesh: Mesh) => string;
  /** Return false to leave a mesh out. */
  readonly filter?: (mesh: Mesh) => boolean;
}

/**
 * Lets the car drive on and crash into any static three.js meshes. Triangles are
 * baked into a BVH in world space, so call {@link rebuild} after moving anything.
 * Cars in the same scene are left out.
 */
export class MeshWorld implements VehicleWorld {
  private triangles = new Float32Array(0);
  private bvh = new TriangleBvh(this.triangles);
  private owners: readonly { readonly firstTriangle: number; readonly mesh: Mesh; readonly surface: string }[] = [];
  private warned = false;
  private readonly toLocal = new Quaternion();
  private readonly v = new Vector3();

  constructor(
    private readonly root: Object3D,
    private readonly options: MeshWorldOptions = {},
  ) {
    this.rebuild();
  }

  rebuild(): void {
    const {
      filter = () => true,
      surface = (m: Mesh) => (typeof m.userData['surface'] === 'string' ? m.userData['surface'] : 'asphalt'),
    } = this.options;
    const out: number[] = [];
    const owners: { firstTriangle: number; mesh: Mesh; surface: string }[] = [];
    const matrix = new Matrix4(),
      instance = new Matrix4(),
      p = new Vector3();
    this.root.updateWorldMatrix(true, true);
    const visit = (mesh: Object3D): void => {
      // Cars and what fell off them move about, so they are no ground.
      if ('isOpenCar' in mesh) return;
      for (const child of mesh.children) visit(child);
      if (!isMesh(mesh) || !filter(mesh)) return;
      const position = mesh.geometry.getAttribute('position');
      if (!position) return;
      const index = mesh.geometry.getIndex();
      const { drawRange } = mesh.geometry;
      const first = Math.max(0, drawRange.start);
      const end = Math.min(index ? index.count : position.count, first + drawRange.count);
      owners.push({ firstTriangle: out.length / 9, mesh, surface: surface(mesh) });
      const copies = isInstancedMesh(mesh) ? mesh.count : 1;
      for (let c = 0; c < copies; c++) {
        matrix.copy(mesh.matrixWorld);
        if (isInstancedMesh(mesh)) {
          mesh.getMatrixAt(c, instance);
          matrix.multiply(instance);
        }
        for (let i = first; i < end - ((end - first) % 3); i++) {
          p.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix);
          out.push(p.x, p.y, p.z);
        }
      }
    };
    visit(this.root);
    this.triangles = new Float32Array(out);
    this.owners = owners;
    this.bvh = new TriangleBvh(this.triangles);
  }

  raycast(origin: Vector3, direction: Vector3, maxDistance: number, hit: RayHit): boolean {
    if (this.triangles.length === 0 && !this.warned) {
      this.warned = true;
      // oxlint-disable-next-line no-console -- the car silently falling forever is worse
      console.warn(
        'opencar: this MeshWorld is empty, so the car falls. Call world.rebuild() once the ground is there.',
      );
    }
    const triangle = this.bvh.raycast(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, maxDistance);
    if (triangle < 0) return false;
    const t = this.triangles,
      p = triangle * 9;
    const ax = t[p]!,
      ay = t[p + 1]!,
      az = t[p + 2]!;
    const bx = t[p + 3]! - ax,
      by = t[p + 4]! - ay,
      bz = t[p + 5]! - az;
    const cx = t[p + 6]! - ax,
      cy = t[p + 7]! - ay,
      cz = t[p + 8]! - az;
    hit.distance = this.bvh.distance;
    hit.normal.set(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx).normalize();
    let lo = 0,
      hi = this.owners.length - 1;
    while (lo < hi) {
      const middle = (lo + hi + 1) >> 1;
      if (this.owners[middle]!.firstTriangle <= triangle) lo = middle;
      else hi = middle - 1;
    }
    hit.surface = this.owners[lo]!.surface;
    hit.object = this.owners[lo]!.mesh;
    return true;
  }

  mayOverlap(center: Vector3, half: Vector3, rotation: Quaternion): boolean {
    const { toLocal, v, triangles } = this;
    const { x, y, z, w } = rotation;
    const row = (a: number, b: number, c: number): number =>
      Math.abs(a) * half.x + Math.abs(b) * half.y + Math.abs(c) * half.z;
    const ex = row(1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w));
    const ey = row(2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w));
    const ez = row(2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y));
    toLocal.copy(rotation).invert();
    // The world-space box is loose around a tilted car, so confirm each candidate in the car's own axes.
    return this.bvh.overlapsBox(
      center.x - ex,
      center.y - ey,
      center.z - ez,
      center.x + ex,
      center.y + ey,
      center.z + ez,
      (triangle) => {
        let x0 = Infinity,
          y0 = Infinity,
          z0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity,
          z1 = -Infinity;
        for (let i = 0; i < 9; i += 3) {
          const p = triangle * 9 + i;
          v.set(triangles[p]!, triangles[p + 1]!, triangles[p + 2])
            .sub(center)
            .applyQuaternion(toLocal);
          x0 = Math.min(x0, v.x);
          x1 = Math.max(x1, v.x);
          y0 = Math.min(y0, v.y);
          y1 = Math.max(y1, v.y);
          z0 = Math.min(z0, v.z);
          z1 = Math.max(z1, v.z);
        }
        return x0 <= half.x && x1 >= -half.x && y0 <= half.y && y1 >= -half.y && z0 <= half.z && z1 >= -half.z;
      },
    );
  }
}
