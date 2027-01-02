import { CatmullRomCurve3, Euler, Quaternion, Vector3 } from 'three';

import { clamp, DEG, lerp } from '../physics/math.js';
import { middleLine, racingLine, type RouteLine } from './line.js';

/** A place as three.js has it, or as plain numbers. */
export type RoutePoint = Vector3 | readonly [x: number, y: number, z: number];

export interface RouteOptions {
  /** Whether the end leads back to the start. Off by default: cars then stop at the end. */
  readonly closed?: boolean;
  /** Width of the road in metres, everywhere the same or one for each point you give. Defaults to 8. */
  readonly width?: number | readonly number[];
  /**
   * How far the road leans, in degrees, everywhere the same or one for each point you give. Positive leans to the left:
   * banked in bends to the left, and off-camber in bends to the right. Defaults to 0. Drivers see by themselves how
   * the ground leans. This is for `place`, `facing` and `createRoad`.
   */
  readonly bank?: number | readonly number[];
  /** How far each half falls away from the middle, in degrees, so that rain runs off. Real roads have 1 to 2. Defaults to 0. */
  readonly crown?: number;
  /**
   * What is as high as your points say: the `'middle'` of the road, or its `'lowerEdge'`, for a road on flat ground,
   * which a lean would otherwise push into it. Defaults to the middle.
   */
  readonly pivot?: 'middle' | 'lowerEdge';
  /** Metres between the points it works with, about. Less is more exact and slower to set up. Defaults to 2. */
  readonly spacing?: number;
}

/** Where something is, as seen from the road. */
export interface RouteSpot {
  /** Metres along the route. */
  readonly distance: number;
  /** Metres to the left of the middle. Negative is to the right. */
  readonly offset: number;
  /** Metres to the nearest point of the middle, height included. */
  readonly away: number;
}

/** Points closer together than this, in metres, count as one. */
const SAME = 0.01;
/** How many points make up the widest steps of the racing line. Their number is a multiple of it. */
const COARSEST = 8;
/** Metres to both sides in which {@link Route.nearest} looks first if it knows where something was. */
const NEARBY = 30;
/** A road begins and ends to lean smoothly, over this many metres to both sides. */
const EASING = 6;

/**
 * A road as a line down its middle, in the direction of travel, and how wide it is there.
 *
 * ```ts
 * const route = new Route([[0, 0, 0], [0, 0, 200], [150, 0, 260]], { width: 9 });
 * car.reset({ position: route.place(5), quaternion: route.facing(5) });
 * ```
 */
export class Route {
  readonly closed: boolean;
  /** Length in metres. */
  readonly length: number;
  /** Metres between two points. */
  readonly spacing: number;
  /** Evenly spaced along the middle of the road. */
  readonly points: readonly Vector3[];
  /** Width of the road at each point. */
  readonly widths: readonly number[];
  /** Direction of travel at each point, as an angle about the y axis. 0 is +z, and it grows to the left. */
  readonly headings: readonly number[];
  /** How much the road bends at each point, in 1/m. Positive turns left. */
  readonly curvature: readonly number[];
  /** How far the road leans at each point, in radians. Positive leans to the left. */
  readonly banks: readonly number[];
  /** Level unit vectors to the left. */
  readonly lefts: readonly Vector3[];
  /** How far the middle of the road was lifted at each point to keep its lower edge where it was, in metres. */
  readonly lifts: readonly number[];
  /** Metres that the road falls for each metre away from its middle. */
  private readonly fall: number;
  private readonly racingLines = new Map<number, RouteLine>();
  private readonly lanes = new Map<number, RouteLine>();

  /** @throws {RangeError} if the points do not make a road. */
  constructor(
    points: readonly RoutePoint[],
    { closed = false, width = 8, bank = 0, crown = 0, pivot = 'middle', spacing = 2 }: RouteOptions = {},
  ) {
    if (!(Math.abs(crown) <= 20)) throw new RangeError(`The crown must be within 20 degrees, got ${crown}`);
    if (typeof bank !== 'number' && bank.length !== points.length)
      throw new RangeError(`There must be one bank for each point: got ${bank.length} for ${points.length}`);
    if (typeof width !== 'number' && width.length !== points.length)
      throw new RangeError(`There must be one width for each point: got ${width.length} for ${points.length}`);
    if (!(spacing > 0)) throw new RangeError(`\`spacing\` must be above 0, got ${spacing}`);
    const places: Vector3[] = [],
      wide: number[] = [],
      leaning: number[] = [];
    points.forEach((point, i) => {
      const place = point instanceof Vector3 ? point.clone() : new Vector3(...point),
        w = typeof width === 'number' ? width : width[i]!,
        lean = typeof bank === 'number' ? bank : bank[i]!;
      if (!Number.isFinite(place.length())) throw new RangeError(`Point ${i} of the route is not a place`);
      if (!(w > 0 && w < Infinity)) throw new RangeError(`The width at point ${i} must be above 0, got ${w}`);
      if (!(Math.abs(lean) <= 60))
        throw new RangeError(`The bank at point ${i} must be within 60 degrees, got ${lean}`);
      if (places.at(-1) && place.distanceTo(places.at(-1)!) < SAME) return;
      places.push(place);
      wide.push(w);
      leaning.push(lean * DEG);
    });
    // Many give the first point again to close the loop.
    if (closed && places.length > 1 && places[0]!.distanceTo(places.at(-1)!) < SAME) {
      places.pop();
      wide.pop();
      leaning.pop();
    }
    const least = closed ? 3 : 2;
    if (places.length < least)
      throw new RangeError(`A ${closed ? 'closed' : 'open'} route needs at least ${least} different points`);

    const curve = new CatmullRomCurve3(places, closed, 'centripetal');
    const straight = places.reduce((sum, p, i) => sum + p.distanceTo(places[i + 1] ?? places[0]!), 0);
    curve.arcLengthDivisions = Math.ceil(Math.max(places.length * 8, straight * 2, 100));
    this.closed = closed;
    this.length = curve.getLength();
    const steps = Math.max(1, Math.round(this.length / spacing / COARSEST)) * COARSEST,
      count = closed ? steps : steps + 1;
    this.spacing = this.length / steps;
    const spans = closed ? places.length : places.length - 1,
      widths: number[] = [],
      banks: number[] = [];
    this.points = Array.from({ length: count }, (_, i) => {
      const t = curve.getUtoTmapping(i / steps, 0),
        from = Math.min(Math.floor(t * spans), spans - 1);
      const to = (from + 1) % wide.length;
      widths.push(lerp(wide[from]!, wide[to]!, t * spans - from));
      banks.push(lerp(leaning[from]!, leaning[to]!, t * spans - from));
      return curve.getPoint(t);
    });
    this.widths = widths;
    const reach = Math.round(EASING / this.spacing);
    this.banks = banks.map((_, i) => {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += banks[this.index(i + k)]!;
      return sum / (2 * reach + 1);
    });
    this.fall = Math.tan(crown * DEG);
    this.lifts = widths.map((across, i) =>
      pivot === 'lowerEdge' ? Math.max(0, (across / 2) * (Math.tan(Math.abs(this.banks[i]!)) + this.fall)) : 0,
    );
    this.points.forEach((point, i) => {
      point.y += this.lifts[i]!;
    });
    this.headings = this.points.map((_, i) => {
      const a = this.points[this.index(i - 1)]!,
        b = this.points[this.index(i + 1)]!;
      return Math.atan2(b.x - a.x, b.z - a.z);
    });
    this.lefts = this.headings.map((a) => new Vector3(Math.cos(a), 0, -Math.sin(a)));
    this.curvature = this.lane(0).curvature;
  }

  /** Brings a count of points into the route: round and round if it is closed, and not past its ends if it is open. */
  index(i: number): number {
    const n = this.points.length;
    return this.closed ? ((i % n) + n) % n : clamp(i, 0, n - 1);
  }

  /** The same place as a distance from 0 to `length`. */
  wrap(distance: number): number {
    return this.closed ? ((distance % this.length) + this.length) % this.length : clamp(distance, 0, this.length);
  }

  /** Metres from one place to another: the short way round if the route is closed, and negative if it lies behind. */
  between(from: number, to: number): number {
    const way = to - from;
    return this.closed ? way - this.length * Math.round(way / this.length) : way;
  }

  /** Reads a list with one number for each point, such as `curvature` or a speed profile, at any distance. */
  read(values: readonly number[], distance: number): number {
    const at = this.wrap(distance) / this.spacing,
      i = Math.floor(at);
    return lerp(values[this.index(i)]!, values[this.index(i + 1)]!, at - i);
  }

  /** A place on the road or beside it, this many metres along and to the left of the middle. */
  place(distance: number, left = 0, out = new Vector3()): Vector3 {
    const at = this.wrap(distance) / this.spacing,
      i = Math.floor(at),
      a = this.index(i),
      b = this.index(i + 1);
    out.lerpVectors(this.points[a]!, this.points[b]!, at - i);
    out.addScaledVector(this.lefts[a]!, left * (1 - at + i)).addScaledVector(this.lefts[b]!, left * (at - i));
    out.y += lerp(this.rise(a, left), this.rise(b, left), at - i);
    return out;
  }

  /** How much higher than its middle the road is at a point, this many metres to the left. Negative is lower. */
  rise(point: number, left: number): number {
    return -left * Math.tan(this.banks[point]!) - Math.abs(left) * this.fall;
  }

  /** Direction of travel there, as an angle about the y axis. */
  heading(distance: number): number {
    const at = this.wrap(distance) / this.spacing,
      i = Math.floor(at),
      a = this.headings[this.index(i)]!,
      turn = this.headings[this.index(i + 1)]! - a;
    return a + (turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) * (at - i);
  }

  /** Turns a car into the direction of travel, and lays it flat on the road. */
  facing(distance: number): Quaternion {
    const ahead = this.place(distance + this.spacing).sub(this.place(distance - this.spacing)),
      climb = Math.atan2(ahead.y, Math.hypot(ahead.x, ahead.z));
    return new Quaternion().setFromEuler(
      new Euler(-climb, this.heading(distance), -this.read(this.banks, distance), 'YXZ'),
    );
  }

  /** How much of the route lies behind there, from 0 to 1. */
  progress(distance: number): number {
    return this.wrap(distance) / this.length;
  }

  /**
   * The place on the route nearest to a position.
   * @param near Where it was a moment ago, in metres along. Keeps to that part of a route that crosses itself.
   */
  nearest(position: Vector3, near?: number): RouteSpot {
    const last = this.closed ? this.points.length : this.points.length - 1;
    if (near !== undefined) {
      const reach = Math.ceil(NEARBY / this.spacing),
        middle = Math.round(this.wrap(near) / this.spacing);
      const from = this.closed ? middle - reach : Math.max(0, middle - reach),
        to = this.closed ? middle + Math.min(reach, last - reach - 1) : Math.min(last, middle + reach),
        found = this.search(position, from, to);
      // On the edge of what it looked at, something nearer may lie just outside.
      const inside = (found > from || from === 0) && (found < to || to === last);
      const spot = this.project(position, found);
      if (inside && spot.away < NEARBY) return spot;
    }
    return this.project(position, this.search(position, 0, last));
  }

  /** The nearest of some points. Skips those that cannot be nearer, because they are evenly spaced. */
  private search(position: Vector3, from: number, to: number): number {
    let best = Infinity,
      found = from;
    for (let i = from; i <= to;) {
      const away = position.distanceTo(this.points[this.index(i)]!);
      if (away < best) [best, found] = [away, i];
      i += Math.max(1, Math.floor((away - best) / this.spacing));
    }
    return found;
  }

  /** Works out how far along and to the left of the middle something is, near the point `i`. */
  private project(position: Vector3, i: number): RouteSpot {
    let best: RouteSpot | null = null;
    for (const from of [i - 1, i]) {
      if (!this.closed && (from < 0 || from + 1 >= this.points.length)) continue;
      const a = this.points[this.index(from)]!,
        b = this.points[this.index(from + 1)]!;
      const x = b.x - a.x,
        y = b.y - a.y,
        z = b.z - a.z,
        px = position.x - a.x,
        py = position.y - a.y,
        pz = position.z - a.z;
      const share = clamp((px * x + py * y + pz * z) / (x * x + y * y + z * z), 0, 1);
      const away = Math.hypot(px - x * share, py - y * share, pz - z * share);
      if (best && best.away <= away) continue;
      const left = this.lefts[this.index(from)]!,
        next = this.lefts[this.index(from + 1)]!;
      best = {
        distance: this.wrap((from + share) * this.spacing),
        offset: (px - x * share) * lerp(left.x, next.x, share) + (pz - z * share) * lerp(left.z, next.z, share),
        away,
      };
    }
    return best!;
  }

  /**
   * The line that bends least, and so can be driven fastest.
   * @param margin Metres that it stays away from the edges: half the width of the car, and a bit.
   */
  racingLine(margin = 1.3): RouteLine {
    const key = Math.round(margin * 20) / 20;
    let line = this.racingLines.get(key);
    if (!line) this.racingLines.set(key, (line = racingLine(this, key, COARSEST)));
    return line;
  }

  /** A line that stays this many metres to the left of the middle, as far as the road is wide enough. */
  lane(left: number): RouteLine {
    let line = this.lanes.get(left);
    if (!line) {
      // Somebody may change lanes smoothly.
      if (this.lanes.size > 16) this.lanes.clear();
      this.lanes.set(left, (line = middleLine(this, left)));
    }
    return line;
  }
}
