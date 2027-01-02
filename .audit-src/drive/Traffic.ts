import { Vector3 } from 'three';

import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp, ease } from '../physics/math.js';
import type { Route, RouteSpot } from './Route.js';

/** What the other cars leave to a driver. */
export interface Way {
  /** How far to the right and to the left it may go, in metres to the left of the middle. */
  low: number;
  high: number;
  /** How fast it may go, and how hard the car that sets this limit is braking, in m/s^2. */
  speed: number;
  gain: number;
}

/** What the driver is up to, as far as others matter. */
export interface Intent {
  readonly route: Route;
  readonly spot: RouteSpot;
  readonly speed: number;
  /** Where its line is, and how fast it can go there, at some distance along the route. */
  readonly offsetAt: (distance: number) => number;
  readonly bestAt: (distance: number) => number;
  /** How fast it can go that far to the left of the middle. */
  readonly paceAt: (distance: number, left: number) => number;
  /** Braking it is ready for, in m/s^2. */
  readonly braking: number;
  /** Share of the grip that the road does not need now or in a moment, so that it is there for going to the side. */
  readonly spare: number;
  /** Seconds it stays behind a car it follows. */
  readonly headway: number;
  readonly overtakes: boolean;
}

type Side = -1 | 0 | 1;
/** What a driver remembers of another car. */
interface Memory {
  distance: number;
  speed: number;
  /** How fast that changes, in m/s^2. */
  gain: number;
  /** Side on which it is being passed: 1 is left of it. */
  side: Side;
  /** Seconds until it may be passed after an attempt that failed. */
  rest: number;
}

/** Metres between two cars side by side, and between a car and the edge of the road while it passes another. */
const BESIDE = 0.8,
  EDGE = 0.2;
/** How fast it gives way to the side at most, in m/s, and the share of that it counts on. */
const SIDESTEP = 3.5,
  SURE_SIDESTEP = 0.7;
/** Seconds until the car really moves to the side. */
const DELAY = 0.3;
/** How far ahead it thinks about bends, in seconds. */
const AHEAD = [0.5, 1, 1.5, 2, 2.5] as const;

const sidestep = ({ spare }: Intent): number => SIDESTEP * clamp(spare * 1.2, 0.25, 1);

/** Keeps an eye on the other cars on a route: whom to follow, whom to pass and on which side. */
export class Traffic {
  private known = new WeakMap<CarSimulation, Memory>();
  /** What `low` and `high` are on their way to what they should be, so that the car does not swerve. */
  private low = -Infinity;
  private high = Infinity;
  private readonly left = new Vector3();
  private readonly nose = new Vector3();

  constructor(private readonly car: CarSimulation) {}

  forget(): void {
    this.known = new WeakMap();
    this.low = -Infinity;
    this.high = Infinity;
  }

  /** Looks at every other car and says where that leaves room. */
  judge(intent: Intent, others: Iterable<CarSimulation>, dt: number): Way {
    const { route, spot, speed } = intent,
      { width } = this.car.config.chassis;
    const room = Math.max(0, route.read(route.widths, spot.distance + speed * 0.3) / 2 - width / 2 - EDGE);
    const way: Way = { low: -room, high: room, speed: Infinity, gain: 0 };
    /** Speed behind all those that it would rather pass. */
    let behind = Infinity;
    for (const other of others)
      if (other !== this.car) behind = Math.min(behind, this.meet(other, intent, room, way, dt));
    // No way through between them.
    if (way.low > way.high) {
      way.low = way.high = clamp((way.low + way.high) / 2, -room, room);
      way.speed = Math.min(way.speed, behind, speed - 1);
    }
    const step = Math.min(sidestep(intent), 0.5 + speed * 0.2) * dt,
      here = clamp(spot.offset, -room, room);
    this.low =
      way.low > this.low
        ? Math.min(way.low, Math.max(this.low, Math.min(here, way.low)) + step)
        : Math.max(way.low, this.low - step);
    this.high =
      way.high < this.high
        ? Math.max(way.high, Math.min(this.high, Math.max(here, way.high)) - step)
        : Math.min(way.high, this.high + step);
    way.low = this.low;
    way.high = this.high;
    return way;
  }

  /** Makes room for one other car. Returns how fast to go if it cannot be passed after all. */
  private meet(other: CarSimulation, intent: Intent, room: number, way: Way, dt: number): number {
    const { route, spot, speed, offsetAt, bestAt, paceAt, braking, headway, overtakes } = intent,
      { chassis: mine } = this.car.config,
      { chassis: size } = other.config,
      { body } = other;
    const far = 25 + speed * 4;
    if (body.position.distanceToSquared(this.car.body.position) > far * far) {
      this.known.delete(other);
      return Infinity;
    }
    let memory = this.known.get(other);
    const at = route.nearest(body.position, memory?.distance),
      heading = route.heading(at.distance),
      left = this.left.set(Math.cos(heading), 0, -Math.sin(heading)),
      theirSpeed = body.velocity.x * -left.z + body.velocity.z * left.x;
    if (!memory) this.known.set(other, (memory = { distance: 0, speed: theirSpeed, gain: 0, side: 0, rest: 0 }));
    memory.distance = at.distance;
    if (dt > 0) memory.gain += (clamp((theirSpeed - memory.speed) / dt, -15, 15) - memory.gain) * ease(dt, 0.12);
    memory.speed = theirSpeed;
    // Somewhere beside the road, or on a bridge over it.
    if (at.away - Math.abs(at.offset) > 3 || Math.abs(at.offset) > room + 4) return Infinity;

    const nose = this.nose.set(0, 0, 1).applyQuaternion(body.quaternion),
      // A car that stands across the road takes up more of its width.
      across = Math.min(1, Math.abs(nose.dot(left))),
      along = Math.sqrt(1 - across * across);
    const long = (mine.length + size.length * along + size.width * across) / 2,
      wide = (mine.width + size.width * along + size.length * across) / 2,
      clear = wide + BESIDE;
    const ahead = route.between(spot.distance, at.distance),
      gap = Math.abs(ahead) - long,
      closing = speed - theirSpeed,
      apart = at.offset - spot.offset,
      drift = body.velocity.dot(left);

    const limit = (most: number): void => {
      if (most >= way.speed) return;
      way.speed = Math.max(0, most);
      way.gain = Math.min(0, memory.gain);
    };
    // Whoever comes up fast beside another car cannot go back behind it any more.
    const near = ahead > 0 ? 0.5 + clamp(closing * 0.8, 0, 4) : 1 + clamp(-closing * 0.8, 0, 6);
    if (gap < near && Math.abs(apart) > wide * (gap > 0.5 ? 1 : 0.75)) {
      // Side by side, each keeps to its own, and sees in time that the other comes closer.
      const to = apart > 0 ? -1 : 1,
        bound = at.offset + to * (clear + clamp(to * drift * 0.5, 0, 1));
      if (to > 0) way.low = Math.max(way.low, Math.min(room, bound));
      else way.high = Math.min(way.high, Math.max(-room, bound));
      // No room left there. Whoever is not in front already lets the other go.
      if (to * bound > room + 0.3 && ahead > -long / 2) limit(theirSpeed - 2);
      return Infinity;
    }
    const contact = gap / Math.max(0.1, closing);
    if (ahead < 0 || (gap > 6 + speed * 0.3 && contact > 3.5)) {
      memory.side = 0;
      return Infinity;
    }

    const theirs = Math.max(0, theirSpeed),
      /** How fast the other will be somewhere else, if it goes on using as much of the road's pace as it does now. */
      theirsAt = (distance: number, most: number): number =>
        theirs * clamp(bestAt(distance) / Math.max(1, bestAt(at.distance)), 0.5, most);
    // Most drivers take the same line.
    const soon = clamp(contact, 0, 1.5),
      onLine = Math.abs(at.offset - offsetAt(at.distance)) < 1.5 && theirs > 5,
      then =
        at.offset +
        (onLine ? offsetAt(at.distance + theirs * soon) - offsetAt(at.distance) : drift * Math.min(soon, 0.4));
    // Where the other car is now, this one will be in a moment. It can drive here as fast as the other did, and need not
    // brake at once just because the one ahead has got to the bend.
    const here = theirsAt(spot.distance, 1.4),
      slowest = Math.min(theirs, ...AHEAD.map((t) => theirsAt(at.distance + speed * t, 1))),
      // Cars that drive through a bend one after the other get closer to each other there.
      keep = (long + 1) * clamp(here / Math.max(1, slowest), 1, 2.5) - long + headway * speed,
      // A car that needs its tires for the next bend has little left for the one in front.
      spare = bestAt(spot.distance + speed) > speed * 1.05 ? braking / 2 : 1.5,
      follow = (distance: number): number =>
        Math.min(
          distance > 0 ? here + Math.sqrt(2 * spare * distance) : Math.max(0, here + distance * 1.5),
          // And if it does brake hard, for whatever reason, there must be room to stop.
          Math.sqrt(theirs ** 2 + 1.4 * braking * Math.max(0, gap - 0.7)),
        );
    const inMyWay = Math.abs(apart) < wide + 0.15,
      // Beside its nose and its tail as well, because the line may cross its place at an angle.
      onMyLine = [-long, 0, long].some((d) => Math.abs(then - offsetAt(at.distance + d)) < clear);
    if (!inMyWay && !onMyLine && memory.side === 0) return Infinity;

    const before = memory.side;
    memory.rest = Math.max(0, memory.rest - dt);
    memory.side =
      overtakes && memory.rest === 0
        ? this.choose(before, then, clear, room, intent, at.distance, (to) => {
            const beside = then + to * clear,
              sure = before !== 0;
            if (sure && !inMyWay && gap < 1) return true;
            // There must be time to get out from behind it, and to stay clear of where it is going.
            if (Math.abs(beside - spot.offset) > sidestep(intent) * (contact - DELAY) + (sure ? 0.5 : 0)) return false;
            // Off its line a car is slower in bends. Passing is only worth a try if it is faster than the other one even so.
            return (
              (sure && !inMyWay && gap < 5) ||
              [spot.distance + gap, at.distance + speed * 0.7, at.distance + speed * 1.5].every(
                (d) => paceAt(d, beside) > theirsAt(d, 1.15) * (sure ? 0.97 : 1.03) + (sure ? 0 : 0.5),
              )
            );
          })
        : 0;
    const { side } = memory;
    // It did not work out. Falls back in line before it tries again.
    if (before !== 0 && side !== before) {
      memory.side = 0;
      memory.rest = 0.7;
    }
    if (memory.side === 0) {
      if (inMyWay || onMyLine) limit(follow(gap - keep));
      return Infinity;
    }
    const beside = then + side * clear;
    if (side > 0) way.low = Math.max(way.low, beside);
    else way.high = Math.min(way.high, beside);
    if (inMyWay && Math.abs(beside - spot.offset) > SURE_SIDESTEP * sidestep(intent) * (contact - DELAY))
      limit(follow(gap - 1));
    return follow(gap - keep);
  }

  /** The side to pass on, or 0 to stay behind. */
  private choose(
    before: Side,
    then: number,
    clear: number,
    room: number,
    { route, spot, speed }: Intent,
    distance: number,
    worth: (side: -1 | 1) => boolean,
  ): Side {
    const fits = (side: -1 | 1): boolean => side * then + clear <= room;
    if (before !== 0 && fits(before) && worth(before)) return before;
    // The shorter way, but rather on the inside of the next bend.
    const bend = route.read(route.curvature, distance + 15 + speed * 0.8),
      cost = (side: -1 | 1): number =>
        fits(side) && worth(side)
          ? Math.abs(then + side * clear - spot.offset) - clamp(bend * side * 60, -1.5, 1.5)
          : Infinity;
    const left = cost(1),
      right = cost(-1);
    return Math.min(left, right) === Infinity ? 0 : left <= right ? 1 : -1;
  }
}
