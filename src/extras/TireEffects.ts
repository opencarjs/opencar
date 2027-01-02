import { Color, type DataTexture, Group, Vector3 } from 'three';

import type { Car } from '../Car.js';
import { clamp, ease, frameTime } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import { RIM_HALF } from '../view/wheelModel.js';
import { type Cloud, Clouds } from './Clouds.js';
import { createNoise } from './noise.js';
import { type PieceKind, pieceLife, Pieces, SPARK_LIFE } from './Pieces.js';
import { SkidMarks, Trail } from './SkidMarks.js';
import {
  AT,
  footOf,
  footprintOf,
  inkOf,
  LOOSE,
  nothing,
  slideOf,
  type Thrown,
  thrownBy,
  tracksOf,
  wetnessOf,
} from './slides.js';
import { type FullLook, type SurfaceLook, SurfaceLooks } from './surfaceLooks.js';

/** All cars share these amounts. Once one is used up, the oldest makes room, so more cars never cost more memory. */
export interface TireEffectsOptions {
  /** Pieces of skid marks on the ground. Each is up to 1.2 m long, and shorter in bends. */
  readonly marks?: number;
  /** Puffs of smoke, dust and spray in the air. */
  readonly puffs?: number;
  /** Stones, drops of water and bits of rubber. */
  readonly pieces?: number;
  readonly sparks?: number;
  /** Torn tires that lie around. */
  readonly tires?: number;
  /** Lets sparks light up the ground. Costs a point light, which every material in your scene pays for. */
  readonly sparkLight?: boolean;
  /**
   * How tires mark your own surfaces, by the names in `config.surfaces`, or changes to the usual ones.
   * Surfaces left out look like the usual one that drives most like them.
   */
  readonly surfaces?: Readonly<Record<string, SurfaceLook>>;
}

type AnyCar = Pick<Car, 'on' | 'state' | 'simulation' | 'disposed'>;
interface Track {
  readonly trail: Trail;
  /** What both edges of a bare rim scratch into the ground. */
  readonly scratches: readonly [Trail, Trail];
  readonly thrown: Thrown;
  /** Parts of a puff, a piece or a spark that did not make a whole one yet. */
  readonly owed: Thrown;
  /** Where the tire touched the ground in the last frame. */
  readonly last: Vector3;
  ink: number;
}
interface Watched {
  readonly car: AnyCar;
  readonly tracks: readonly Track[];
  readonly stop: () => void;
  /** It was put somewhere else since the last frame, such as by `Rewind`. */
  jumped: boolean;
}

/** What each kind of cloud looks like, in the order of {@link AT}, and how many puffs one wheel makes per second. */
const CLOUDS: readonly (Cloud & { readonly rate: number })[] = [
  /* smoke */ { life: 2.2, from: 0.5, to: 3.2, strength: 0.42, weight: -0.25, rate: 34 },
  /* dust */ { life: 2.2, from: 0.6, to: 3.6, strength: 0.48, weight: 0.05, rate: 34 },
  /* spray */ { life: 0.7, from: 0.35, to: 1.9, strength: 0.3, weight: 1.5, rate: 44 },
  /* splash */ { life: 0.85, from: 0.5, to: 2.6, strength: 0.6, weight: 8, rate: 110 },
  /* mist */ { life: 1.8, from: 1.4, to: 5, strength: 0.13, weight: -0.1, rate: 14 },
];
/** Thicker clouds than this look like a wall. */
const THICKEST = 1.5;
const PIECES = [
  [AT.crumbs, 'crumbs'],
  [AT.chunks, 'chunks'],
  [AT.dirt, 'dirt'],
  [AT.drops, 'drops'],
] as const satisfies readonly (readonly [number, PieceKind])[];
/**
 * Width of a mark as a share of that of the tire. Its shoulders hardly press on the road. A little of this is lost to
 * the soft edges.
 */
const TREAD = 0.95;
/** Width of what one edge of a bare rim scratches, as a share of that of the tire. */
const EDGE = 0.08;
/** Metres over which a mark gets darker or lighter. */
const BLUR = 0.6;
/** What a bare rim scratches into the ground. */
const SCRATCH = new Color('#a9adb0'),
  RUBBER = [new Color('#0d0d0e'), new Color('#1a1a1b')],
  WATER = [new Color('#cfe0ea')],
  SPRAY = new Color('#dfe7ec');
const some = (): number => Math.random() - 0.5;

/**
 * What tires leave behind: skid marks, smoke, dust, spray, stones, sparks, and torn tires after a blowout. Add it to
 * your scene next to the cars, `watch` them, and call `update` once per frame, after the cars.
 *
 * ```ts
 * const effects = new TireEffects();
 * scene.add(effects);
 * effects.watch(car);
 * effects.update(dt); // every frame
 * ```
 */
export class TireEffects extends Group {
  /** Lets `MeshWorld` leave them out of the ground. */
  readonly isOpenCar = true;
  private readonly noise: DataTexture = createNoise();
  private readonly marks: SkidMarks;
  private readonly clouds: Clouds;
  private readonly pieces: Pieces;
  private readonly looks: SurfaceLooks;
  private readonly cars: Watched[] = [];
  private readonly room: { readonly puffs: number; readonly pieces: number; readonly sparks: number };
  private readonly at = new Vector3();
  private readonly velocity = new Vector3();
  private readonly axle = new Vector3();
  private readonly tint = new Color();
  /** What all cars ask for, as the number that would be in the air at once. */
  private readonly asked = { puffs: 0, pieces: 0, sparks: 0 };
  private gone = false;
  private light = 1;

  constructor({
    marks = 4000,
    puffs = 900,
    pieces = 1000,
    sparks = 600,
    tires = 8,
    sparkLight = false,
    surfaces,
  }: TireEffectsOptions = {}) {
    super();
    const whole = (amount: number): number => Math.max(0, Math.floor(amount) || 0);
    this.room = { puffs: whole(puffs), pieces: whole(pieces), sparks: whole(sparks) };
    this.looks = new SurfaceLooks(surfaces);
    // An empty buffer is an error on some graphics cards.
    this.marks = new SkidMarks(Math.max(1, whole(marks)), this.noise);
    this.clouds = new Clouds(Math.max(1, this.room.puffs), this.noise);
    this.pieces = new Pieces(this.room.pieces, this.room.sparks, whole(tires), sparkLight && this.room.sparks > 0);
    this.marks.visible = whole(marks) > 0;
    this.clouds.visible = this.room.puffs > 0;
    this.add(this.marks, this.clouds, this.pieces);
  }

  /** Marks and clouds take no light from your scene. 1 is for the day, and about 0.1 for the night. */
  get brightness(): number {
    return this.light;
  }
  set brightness(brightness: number) {
    this.light = brightness;
    for (const { material } of [this.marks, this.clouds]) material.uniforms['brightness']!.value = brightness;
  }

  /** Shows what this car's tires do from now on, until it is disposed. Returns the function that stops it earlier. */
  watch(car: AnyCar): () => void {
    const known = this.cars.find((each) => each.car === car);
    if (known) return known.stop;
    if (this.gone) return () => {};
    const offs = [
      car.on('blowout', ({ wheel }) => this.burst(car, car.simulation.wheels[wheel])),
      car.on('tireLost', ({ wheel }) => this.lose(car, car.simulation.wheels[wheel])),
      car.on('load', () => {
        watched.jumped = true;
      }),
    ];
    const watched: Watched = {
      car,
      tracks: car.simulation.wheels.map(({ contactPoint }) => ({
        trail: new Trail(),
        scratches: [new Trail(), new Trail()] as const,
        thrown: nothing(),
        // Or all wheels would let go of their first ones at the same time, and far too late when there is little room.
        owed: nothing().map(() => Math.random()),
        last: contactPoint.clone(),
        ink: 0,
      })),
      jumped: true,
      stop: () => {
        for (const off of offs) off();
        const at = this.cars.indexOf(watched);
        if (at >= 0) this.cars.splice(at, 1);
      },
    };
    this.cars.push(watched);
    return watched.stop;
  }

  update(dt: number): void {
    if (this.gone) return;
    const { cars, room } = this,
      step = frameTime(dt, 0.1);
    for (let i = cars.length - 1; i >= 0; i--) if (cars[i]!.car.disposed) cars[i]!.stop();
    if (step === 0) return;
    this.standStill();
    // Loops count in here, because iterators would make garbage for every wheel in every frame.
    const { asked } = this;
    asked.puffs = asked.pieces = asked.sparks = 0;
    for (let i = 0; i < cars.length; i++) this.look(cars[i]!, step);
    // If all of them ask for too much, each gets less. Otherwise new ones would push out others in plain view.
    const puffs = Math.min(1, (0.9 * room.puffs) / (asked.puffs || 1)),
      pieces = Math.min(1, room.pieces / (asked.pieces || 1)),
      sparks = Math.min(1, room.sparks / (asked.sparks || 1));
    for (let i = 0; i < cars.length; i++) {
      const { car, tracks } = cars[i]!;
      for (let k = 0; k < tracks.length; k++)
        this.throw(car, car.simulation.wheels[k]!, tracks[k]!, puffs, pieces, sparks, step);
    }
    this.marks.send();
    this.clouds.update(step);
    this.pieces.update(step);
  }

  /** Lets go of what is due, when there is room for these shares of it. */
  private throw(car: AnyCar, w: Wheel, track: Track, puffs: number, pieces: number, sparks: number, dt: number): void {
    const { thrown } = track;
    for (let kind = 0; kind < CLOUDS.length; kind++) {
      const thick = Math.min(THICKEST, thrown[kind]!);
      for (let n = this.due(track, kind, thick * CLOUDS[kind]!.rate * puffs * dt); n > 0; n--)
        this.puff(car, w, track, kind, thick);
    }
    for (let i = 0; i < PIECES.length; i++) {
      const at = PIECES[i]![0],
        force = at === AT.drops ? 1 + 1.6 * thrown[AT.splash]! : 1;
      for (let n = this.due(track, at, thrown[at]! * pieces * dt); n > 0; n--) this.piece(car, w, PIECES[i]![1], force);
    }
    for (let n = this.due(track, AT.sparks, thrown[AT.sparks]! * sparks * dt); n > 0; n--)
      this.pieces.spark(car.simulation, w);
    track.last.copy(w.contactPoint);
  }

  /** Undoes whatever transform the parent has, because everything in here is placed in the world. */
  private standStill(): void {
    this.matrixAutoUpdate = false;
    if (this.parent) {
      this.parent.updateWorldMatrix(true, false);
      this.matrix.copy(this.parent.matrixWorld).invert();
    } else this.matrix.identity();
    this.matrixWorldNeedsUpdate = true;
  }

  /** Sees what each wheel does, and draws the marks. */
  private look(watched: Watched, dt: number): void {
    const { car, tracks } = watched,
      { wheels, body } = car.simulation,
      conditions = car.state.getState().tires,
      speed = body.velocity.length(),
      // A wheel that moved further than this was put somewhere else, or is back from a jump.
      reach = 1 + 2 * speed * dt;
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i]!,
        w = wheels[i]!,
        slide = slideOf(w),
        length = footprintOf(w),
        over = body.velocityAt(w.contactPoint, this.velocity).length();
      if (watched.jumped || track.last.distanceTo(w.contactPoint) > reach) {
        track.thrown.fill(0);
        track.ink = 0;
        track.last.copy(w.contactPoint);
      } else {
        thrownBy(w, conditions[i]!, speed, slide, track.thrown);
        // Nothing is left on the roof of another car.
        const rim = conditions[i] === 'gone' && w.load > 0 && w.surface.looseness < LOOSE,
          ink = w.groundBody || !w.grounded ? 0 : rim ? Math.max(0.5, slide) : inkOf(w, over);
        // A tire that hops would leave dashes otherwise, and so would ABS, of which real marks show no sign.
        track.ink += (ink - track.ink) * ease(dt, clamp(BLUR / Math.max(over, 0.1), 0.03, 0.2));
        this.ask(track.thrown);
      }
      const bare = w.tire.bare > 0.5,
        look = this.looks.of(w.surfaceName, w.surface),
        wet = w.surface.looseness < LOOSE ? wetnessOf(w) : 0,
        rubber = track.ink < 0.03 ? 0 : 0.78 * track.ink * (bare ? 1 : 1 - 0.75 * wet),
        // Dirt and snow that came along with the tire. On loose ground nobody would see it.
        dirt = bare || w.groundBody || w.surface.looseness >= LOOSE ? 0 : 0.5 * tracksOf(w) * (1 - 0.5 * wet),
        strength = Math.max(rubber, dirt < 0.015 ? 0 : dirt);
      this.tint.copy(bare ? SCRATCH : look.mark);
      // Also when there is too little of it to see, or its tracks would end in black.
      if (dirt > 0) this.tint.lerp(this.stuck(car, w).tracks, dirt / (dirt + rubber));
      const { marks, tint } = this,
        { width } = w.tireConfig,
        axle = this.axle.set(Math.cos(w.steerAngle), 0, -Math.sin(w.steerAngle)).applyQuaternion(body.quaternion);
      marks.draw(track.trail, w, bare ? 0 : strength, tint, axle, width * TREAD, length, reach);
      for (let k = 0; k < 2; k++)
        marks.draw(
          track.scratches[k]!,
          w,
          bare ? strength : 0,
          tint,
          axle,
          width * EDGE,
          0.03,
          reach,
          (k === 0 ? 1 : -1) * RIM_HALF * width,
        );
    }
    watched.jumped = false;
  }

  /** What the dirt on a tire looks like. */
  private stuck({ simulation }: AnyCar, { tire, surface, surfaceName }: Wheel): FullLook {
    const { of } = tire.coat;
    return this.looks.of(of || surfaceName, simulation.config.surfaces[of] ?? surface);
  }

  /** What solid things that fly off a wheel look like: the ground, or what it brought along. */
  private loose(car: AnyCar, w: Wheel): FullLook {
    return w.grounded && w.surface.looseness >= LOOSE ? this.looks.of(w.surfaceName, w.surface) : this.stuck(car, w);
  }

  private ask(thrown: Thrown): void {
    const { asked } = this;
    for (let kind = 0; kind < CLOUDS.length; kind++) {
      const { rate, life } = CLOUDS[kind]!;
      asked.puffs += Math.min(THICKEST, thrown[kind]!) * rate * life;
    }
    for (let i = 0; i < PIECES.length; i++) asked.pieces += thrown[PIECES[i]![0]]! * pieceLife(PIECES[i]![1]);
    asked.sparks += thrown[AT.sparks]! * SPARK_LIFE;
  }

  /** How many whole ones are due, after `more` were added. */
  private due({ owed }: Track, kind: number, more: number): number {
    const all = owed[kind]! + more,
      whole = Math.floor(all);
    owed[kind] = all - whole;
    return whole;
  }

  private puff(car: AnyCar, w: Wheel, track: Track, kind: number, thick: number): void {
    const { at, velocity } = this,
      { simulation } = car,
      { body, quaternion, forwardSpeed, air } = simulation,
      look = kind === AT.dust ? this.loose(car, w) : this.looks.of(w.surfaceName, w.surface),
      solid = kind === AT.smoke || kind === AT.dust;
    // Anywhere along the way since the last frame, or fast cars would leave single balls.
    // Next to the car rather than inside of it, where its doors would cut the puff in two.
    at.set(w.side * 0.2 + some() * 0.25, 0.1 + 0.1 * Math.random(), some() * 0.25)
      .applyQuaternion(quaternion)
      // In the air, both of these stay behind.
      .add(
        w.grounded ? velocity.lerpVectors(track.last, w.contactPoint, Math.random()) : footOf(simulation, w, velocity),
      );
    if (kind === AT.splash) {
      // To both sides of the wheel, further on the outside.
      const out = Math.random() < 0.7 ? w.side : -w.side;
      velocity
        .set(out * (4 + 8 * Math.random()), 2.5 + 3.5 * Math.random(), some() * 3)
        .multiplyScalar(0.5 + 0.5 * thick);
    } else {
      // A spinning tread throws it backwards, a locked one drags it along.
      const thrown = (w.spin * w.rollingRadius - forwardSpeed) * -0.16;
      velocity.set(some() * 1.4, 0.4 + Math.random() * 0.9, thrown + some());
      if (kind === AT.mist) velocity.set(some() * 2.5, 0.6 + Math.random() * 1.2, 0);
      if (kind === AT.spray) velocity.y += 0.4 + 0.05 * Math.abs(forwardSpeed);
    }
    velocity
      .applyQuaternion(quaternion)
      .addScaledVector(body.velocity, kind === AT.splash ? 0.75 : solid ? 0.25 : 0.45);
    this.clouds.puff(
      at,
      velocity,
      air.wind,
      w.contactPoint.y,
      solid ? look.cloud : SPRAY,
      CLOUDS[kind]!,
      Math.min(1.3, thick) * (solid ? look.clouds : 1),
    );
  }

  private piece(car: AnyCar, w: Wheel, kind: PieceKind, force = 1): void {
    const look = this.loose(car, w),
      colors = kind === 'dirt' ? look.pieces : kind === 'drops' ? WATER : RUBBER,
      color = colors[Math.floor(Math.random() * colors.length)];
    if (color) this.pieces.throw(car.simulation, w, kind, color, kind === 'dirt' && look.blades, force);
  }

  /** The cloud from a bursting tire, and rubber in all directions. */
  private burst(car: AnyCar, w: Wheel): void {
    const track = this.cars.find((each) => each.car === car)?.tracks[w.index];
    if (!track) return;
    for (let n = 0; n < 24; n++) this.puff(car, w, track, AT.smoke, 0.8);
    for (let n = 0; n < 45; n++) this.piece(car, w, 'chunks', 3);
  }

  /** What is left of a burst tire leaves the wheel. */
  private lose({ simulation }: AnyCar, w: Wheel): void {
    this.pieces.lose(simulation, w);
  }

  /** Clears everything and leaves the scene. It cannot be used any more after this. */
  override dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.removeFromParent();
    for (const { stop } of Array.from(this.cars)) stop();
    for (const { geometry, material } of [this.marks, this.clouds]) {
      geometry.dispose();
      material.dispose();
    }
    this.pieces.dispose();
    this.noise.dispose();
  }
}
