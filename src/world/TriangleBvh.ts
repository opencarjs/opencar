const LEAF_SIZE = 4;
/**
 * Most rays are shorter than this, in metres: those of wheels and bodywork. They stay within a square of this size
 * and the next ones, so they can skip the upper levels of the tree, which takes most of the time otherwise.
 */
const SQUARE = 2;
/** How many squares are remembered, a power of two, and from how many nodes at most a ray starts in each. */
const SQUARES = 1024,
  STARTS = 16;
/** Wider than any rounding error, in metres. */
const MARGIN = 0.01;
/** This many triangles can be counted next to 32 bits in one exact number. */
const COUNTABLE = 2 ** 21;

/** What only building needs. */
interface Workspace {
  /** Centre of each triangle. */
  readonly centers: Float32Array;
  /** The same as raw bits. */
  readonly bits: Int32Array;
  readonly keys: Float64Array;
  readonly before: Uint32Array;
}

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
  /** The square remembered in each slot, as x and z, and where rays start there: nodes, the last one first. */
  private readonly squares = new Float64Array(SQUARES * 2).fill(NaN);
  private readonly starts: (readonly number[])[] = [];

  constructor(private readonly triangles: Float32Array) {
    const n = triangles.length / 9;
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    // No leaf holds a single triangle, unless there is only one.
    const maxNodes = Math.max(1, n);
    this.bounds = new Float64Array(maxNodes * 6);
    this.link = new Uint32Array(maxNodes);
    this.count = new Uint32Array(maxNodes);
    const centers = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < 3; a++)
        // Adding 0 turns -0 into 0. Their bits differ.
        centers[i * 3 + a] = (triangles[i * 9 + a]! + triangles[i * 9 + 3 + a]! + triangles[i * 9 + 6 + a]!) / 3 + 0;
    }
    if (n === 0) return;
    const bits = new Int32Array(centers.buffer);
    this.build(0, n, { centers, bits, keys: new Float64Array(n), before: new Uint32Array(n) });
  }

  private build(start: number, end: number, room: Workspace): void {
    const node = this.nodes++,
      b = node * 6,
      { bounds } = this;
    if (end - start <= LEAF_SIZE) {
      this.link[node] = start;
      this.count[node] = end - start;
      this.measureLeaf(b, start, end);
      return;
    }
    // A median split keeps the depth at log2(n), so the fixed stack can never overflow.
    this.sort(start, end, this.longestAxis(start, end, room), room);
    const middle = (start + end) >> 1;
    this.build(start, middle, room);
    const right = this.nodes;
    this.link[node] = right;
    this.build(middle, end, room);
    for (let a = 0; a < 3; a++) {
      bounds[b + a] = Math.min(bounds[b + 6 + a]!, bounds[right * 6 + a]!);
      bounds[b + 3 + a] = Math.max(bounds[b + 9 + a]!, bounds[right * 6 + 3 + a]!);
    }
  }

  private measureLeaf(b: number, start: number, end: number): void {
    const { triangles, order, bounds } = this;
    bounds.fill(Infinity, b, b + 3).fill(-Infinity, b + 3, b + 6);
    for (let i = start; i < end; i++)
      for (let k = 0; k < 9; k++) {
        const v = triangles[order[i]! * 9 + k]!,
          a = b + (k % 3);
        if (v < bounds[a]!) bounds[a] = v;
        if (v > bounds[a + 3]!) bounds[a + 3] = v;
      }
  }

  /** The axis along which the centres are spread out most. */
  private longestAxis(start: number, end: number, { centers }: Workspace): number {
    const { order } = this;
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    for (let i = start; i < end; i++) {
      const c = order[i]! * 3,
        x = centers[c]!,
        y = centers[c + 1]!,
        z = centers[c + 2]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    return x1 - x0 >= y1 - y0 && x1 - x0 >= z1 - z0 ? 0 : y1 - y0 >= z1 - z0 ? 1 : 2;
  }

  /** Sorts triangles by their centres along an axis. Equal ones stay in order. */
  private sort(start: number, end: number, axis: number, { centers, bits, keys, before }: Workspace): void {
    const { order } = this;
    if (end - start > COUNTABLE) {
      order.subarray(start, end).sort((p, q) => centers[p * 3 + axis]! - centers[q * 3 + axis]!);
      return;
    }
    // Plain numbers sort several times faster than anything that needs a function to compare. So each number holds
    // a centre and, below that, the place of its triangle. The bits of a float sort like the float itself, once
    // those of negative ones are turned around.
    for (let i = start; i < end; i++) {
      const triangle = order[i]!,
        b = bits[triangle * 3 + axis]!;
      before[i] = triangle;
      keys[i] = (b < 0 ? b ^ 0x7fffffff : b) * COUNTABLE + (i - start);
    }
    keys.subarray(start, end).sort();
    for (let i = start; i < end; i++) {
      const key = keys[i]!;
      order[i] = before[start + key - Math.floor(key / COUNTABLE) * COUNTABLE]!;
    }
  }

  /** The nodes that hold everything above and below a square and the next ones. Exactly the same triangles are found. */
  private startsAt(x: number, z: number): readonly number[] {
    const { squares, bounds, link, count } = this,
      slot = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) & (SQUARES - 1);
    if (squares[slot * 2] === x && squares[slot * 2 + 1] === z) return this.starts[slot]!;
    const minX = x * SQUARE - MARGIN,
      minZ = z * SQUARE - MARGIN,
      maxX = (x + 2) * SQUARE + MARGIN,
      maxZ = (z + 2) * SQUARE + MARGIN;
    const touches = (node: number): boolean => {
      const b = node * 6;
      return !(bounds[b]! > maxX || bounds[b + 3]! < minX || bounds[b + 2]! > maxZ || bounds[b + 5]! < minZ);
    };
    // Goes down one level at a time, until there would be too many.
    let level = [0];
    for (;;) {
      const next = level.flatMap((n) => (count[n] === 0 ? [link[n]!, n + 1] : [n])).filter(touches);
      if (next.length > STARTS || (next.length === level.length && next.every((n, i) => n === level[i]))) break;
      level = next;
    }
    squares[slot * 2] = x;
    squares[slot * 2 + 1] = z;
    this.starts[slot] = level;
    return level;
  }

  /** Nearest triangle hit from either side, or -1. The distance goes to `this.distance`. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDistance: number): number {
    if (this.nodes === 0) return -1;
    const { bounds, link, count, stack, order, triangles: v } = this;
    // Adding 0 turns -0 into 0. Along the border of a node, its -Infinity would miss everything.
    const ix = 1 / (dx + 0),
      iy = 1 / (dy + 0),
      iz = 1 / (dz + 0);
    let best = -1,
      limit = maxDistance,
      top = 0;
    const reachX = dx * maxDistance,
      reachZ = dz * maxDistance;
    if (Math.abs(reachX) < SQUARE && Math.abs(reachZ) < SQUARE) {
      const starts = this.startsAt(
        Math.floor(Math.min(ox, ox + reachX) / SQUARE),
        Math.floor(Math.min(oz, oz + reachZ) / SQUARE),
      );
      for (let i = 0; i < starts.length; i++) stack[top++] = starts[i]!;
    } else stack[top++] = 0;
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
