import { asList, misfit, type Saved } from './snapshot.js';

/** A tire keeps this many flat faces. Another one takes the place of the shallowest. */
const MOST = 12;
/** As a share of the radius. Also holds if the tire is made smaller later. */
const DEEPEST = 0.2;
const TURN = Math.PI * 2;
/** Shortest way between two angles. */
const apart = (a: number, b: number): number => {
  const d = (((a - b) % TURN) + TURN) % TURN;
  return d > Math.PI ? TURN - d : d;
};

export interface FlatFace {
  /** Rotation of the wheel, in radians, at which it lies on the road. */
  readonly angle: number;
  /** In metres. */
  readonly depth: number;
}

/** Flat faces ground into a tire. Each is a chord of the circle, as wide as its depth makes it. */
export class FlatSpots {
  private spots: { angle: number; depth: number }[] = [];
  /** Goes up whenever the shape changes. */
  version = 0;
  /** Depth of the deepest spot in metres. */
  depth = 0;

  constructor(private readonly radius: () => number) {}

  reset(): void {
    if (this.spots.length > 0) this.version++;
    this.spots = [];
    this.depth = 0;
  }

  /** Tread missing at the bottom of a wheel turned this far, in metres. */
  at(rotation: number): number {
    let missing = 0;
    const radius = this.spots.length > 0 ? this.radius() : 0;
    for (const { angle, depth } of this.spots) {
      const cos = Math.cos(apart(rotation, angle));
      if (cos > 0) missing = Math.max(missing, radius - (radius - Math.min(depth, radius * DEEPEST)) / cos);
    }
    return missing;
  }

  /** Grinds the bottom of the tire deeper by `amount` metres, but never deeper than `most`. */
  grind(rotation: number, amount: number, most = Infinity): void {
    if (amount <= 0) return;
    // A wheel that still creeps works on the spot it began.
    let spot = this.spots.find(
      (s) => apart(s.angle, rotation) < Math.max(0.04, Math.acos(1 - s.depth / this.radius()) / 2),
    );
    if (!spot) {
      spot = { angle: rotation % TURN, depth: this.at(rotation) };
      if (this.spots.length === MOST) this.spots.sort((a, b) => b.depth - a.depth).pop();
      this.spots.push(spot);
    }
    spot.depth = Math.min(spot.depth + amount, this.radius() * DEEPEST, Math.max(most, spot.depth));
    this.depth = Math.max(this.depth, spot.depth);
    this.version++;
  }

  save(): Saved {
    return this.spots.map(({ angle, depth }) => [angle, depth]);
  }

  load(saved: Saved | undefined, where: string): void {
    this.spots = asList(saved, where).map((spot) => {
      const [angle, depth] = asList(spot, where, 2);
      if (typeof angle !== 'number' || typeof depth !== 'number') throw misfit(where);
      return { angle, depth };
    });
    this.depth = Math.max(0, ...this.spots.map((s) => s.depth));
    this.version++;
  }

  get faces(): readonly FlatFace[] {
    return this.spots;
  }

  /**
   * The beat you feel once per turn, in metres, strongest when the deepest spot hits the road. A spot
   * touches the road for only a few milliseconds, so this is wider than that: something that looks
   * 60 times a second would miss it otherwise.
   */
  beat(rotation: number): number {
    let beat = 0;
    for (const { angle, depth } of this.spots) {
      const cos = Math.cos(apart(rotation, angle));
      if (cos > 0) beat = Math.max(beat, depth * cos ** 8);
    }
    return beat;
  }
}
