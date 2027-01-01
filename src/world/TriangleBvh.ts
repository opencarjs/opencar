const LEAF_SIZE = 4;

/** Static bounding-volume hierarchy over a triangle soup, 9 numbers per triangle. */
export class TriangleBvh {
  /** Original triangle index for each slot. */
  private readonly order: Uint32Array;
  /** Six bounds per node: min xyz, max xyz. */
  private readonly bounds: Float64Array;
  /** Leaf: first slot. Inner: index of the right child; the left child is the next node. */
  private readonly link: Uint32Array;
  /** Leaf: triangle count. Inner: 0. */
  private readonly count: Uint32Array;
  private readonly stack = new Uint32Array(64);
  private nodes = 0;

  constructor(private readonly triangles: Float32Array) {
    const n = triangles.length / 9;
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    const maxNodes = Math.max(1, 2 * n);
    this.bounds = new Float64Array(maxNodes * 6);
    this.link = new Uint32Array(maxNodes);
    this.count = new Uint32Array(maxNodes);
    const centers = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < 3; a++)
        centers[i * 3 + a] = (triangles[i * 9 + a]! + triangles[i * 9 + 3 + a]! + triangles[i * 9 + 6 + a]!) / 3;
    }
    if (n > 0) this.build(0, n, centers);
  }

  private build(start: number, end: number, centers: Float32Array): void {
    const node = this.nodes++;
    const { triangles, order, bounds } = this;
    const b = node * 6;
    bounds.fill(Infinity, b, b + 3).fill(-Infinity, b + 3, b + 6);
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const t = order[i]!;
      for (let k = 0; k < 9; k++) {
        const v = triangles[t * 9 + k]!,
          a = k % 3;
        if (v < bounds[b + a]!) bounds[b + a] = v;
        if (v > bounds[b + 3 + a]!) bounds[b + 3 + a] = v;
      }
      for (let a = 0; a < 3; a++) {
        const c = centers[t * 3 + a]!;
        if (c < lo[a]!) lo[a] = c;
        if (c > hi[a]!) hi[a] = c;
      }
    }
    if (end - start <= LEAF_SIZE) {
      this.link[node] = start;
      this.count[node] = end - start;
      return;
    }
    const size = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
    const axis = size[0]! >= size[1]! && size[0]! >= size[2]! ? 0 : size[1]! >= size[2]! ? 1 : 2;
    // A median split keeps the depth at log2(n), so the fixed stack can never overflow.
    order.subarray(start, end).sort((p, q) => centers[p * 3 + axis]! - centers[q * 3 + axis]!);
    const middle = (start + end) >> 1;
    this.build(start, middle, centers);
    this.link[node] = this.nodes;
    this.build(middle, end, centers);
  }

  /** Nearest triangle hit from either side, or -1. The distance goes to `this.distance`. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance: number): number {
    if (this.nodes === 0) return -1;
    const { bounds, link, count, stack, order, triangles: v } = this;
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    let best = -1,
      limit = maxDistance,
      top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const node = stack[--top]!,
        b = node * 6;
      let near = 0,
        far = limit;
      let t0 = (bounds[b]! - ox) * ix,
        t1 = (bounds[b + 3]! - ox) * ix;
      // A ray lying in a slab plane yields NaN (0 * Infinity), and these comparisons then leave the range alone.
      if (t0 > t1) {
        const t = t0;
        t0 = t1;
        t1 = t;
      }
      if (t0 > near) near = t0;
      if (t1 < far) far = t1;
      t0 = (bounds[b + 1]! - oy) * iy;
      t1 = (bounds[b + 4]! - oy) * iy;
      if (t0 > t1) {
        const t = t0;
        t0 = t1;
        t1 = t;
      }
      if (t0 > near) near = t0;
      if (t1 < far) far = t1;
      t0 = (bounds[b + 2]! - oz) * iz;
      t1 = (bounds[b + 5]! - oz) * iz;
      if (t0 > t1) {
        const t = t0;
        t0 = t1;
        t1 = t;
      }
      if (t0 > near) near = t0;
      if (t1 < far) far = t1;
      if (near > far) continue;
      const n = count[node]!;
      if (n === 0) {
        stack[top++] = link[node]!;
        stack[top++] = node + 1;
        continue;
      }
      for (let i = link[node]!, end = i + n; i < end; i++) {
        const t = order[i]!,
          p = t * 9;
        // Moller-Trumbore
        const ax = v[p]!,
          ay = v[p + 1]!,
          az = v[p + 2]!;
        const e1x = v[p + 3]! - ax,
          e1y = v[p + 4]! - ay,
          e1z = v[p + 5]! - az;
        const e2x = v[p + 6]! - ax,
          e2y = v[p + 7]! - ay,
          e2z = v[p + 8]! - az;
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const sx = ox - ax,
          sy = oy - ay,
          sz = oz - az;
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = sy * e1z - sz * e1y,
          qy = sz * e1x - sx * e1z,
          qz = sx * e1y - sy * e1x;
        const w = (dx * qx + dy * qy + dz * qz) * inv;
        if (w < -1e-6 || u + w > 1 + 1e-6) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d >= 0 && d <= limit) {
          limit = d;
          best = t;
        }
      }
    }
    this.distance = limit;
    return best;
  }

  distance = 0;

  /** Does any triangle's bounding box touch this box? */
  overlapsBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    accept: (triangle: number) => boolean,
  ): boolean {
    if (this.nodes === 0) return false;
    const { bounds, link, count, stack, order } = this;
    let top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const node = stack[--top]!,
        b = node * 6;
      if (
        bounds[b]! > maxX ||
        bounds[b + 3]! < minX ||
        bounds[b + 1]! > maxY ||
        bounds[b + 4]! < minY ||
        bounds[b + 2]! > maxZ ||
        bounds[b + 5]! < minZ
      )
        continue;
      const n = count[node]!;
      if (n === 0) {
        stack[top++] = link[node]!;
        stack[top++] = node + 1;
      } else {
        for (let i = link[node]!, end = i + n; i < end; i++) if (accept(order[i]!)) return true;
      }
    }
    return false;
  }
}
