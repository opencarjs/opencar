import { AudioContext as SharedContext, AudioListener, type Group, type Object3D, Quaternion, Vector3 } from 'three';

import { Car, type CarConfigInput, type PushableBody, type RayHit, type VehicleWorld } from '../../src/index.js';

/** A wall of the city, as its own collision code keeps it: a box along the axes, a turned box or an outline. */
interface Collider {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly minY?: number;
  readonly maxY: number;
  readonly obb?: {
    readonly cx: number;
    readonly cz: number;
    readonly hx: number;
    readonly hz: number;
    readonly cs: number;
    readonly sn: number;
  };
  readonly polygon?: { readonly outer: readonly Corner[]; readonly holes: readonly (readonly Corner[])[] };
}
interface Corner {
  readonly x: number;
  readonly z: number;
}
/** A car or bus of the traffic, moving or parked. */
export interface Neighbour {
  readonly x: number;
  readonly z: number;
  readonly sin: number;
  readonly cos: number;
  readonly halfW: number;
  readonly halfL: number;
  readonly height: number;
  readonly body: PushableBody;
}
/** What the city offers. */
export interface City {
  readonly keys: Readonly<Record<'forward' | 'backward' | 'left' | 'right' | 'up', boolean | number>>;
  getGroundHeight(x: number, z: number, mode: string, y?: number): number;
  nearColliders(x: number, z: number, radius: number): readonly Collider[];
  shore(z: number): { readonly westX: number; readonly eastX: number };
  isGrass(x: number, z: number): boolean;
  isPark(x: number, z: number): boolean;
  traffic?: { neighbours(x: number, z: number, radius: number): readonly Neighbour[] };
}
/** The city's record of the player's car. Its cameras, sounds, traffic and people read it. */
export interface Entity {
  readonly position: Vector3;
  prevX: number;
  prevZ: number;
  heading: number;
  speed: number;
  vx: number;
  vz: number;
  angularVel: number;
  skid: number;
  readonly chassisPivot: Group;
  readonly shadow: Object3D;
  readonly carState: { readonly value: { x: number; w: number } };
}

/** A New York cab of the nineties: a big V8 at the front, a solid axle at the back, and springs like a sofa. */
export const taxi = {
  name: 'NYC Yellow Taxi',
  chassis: {
    mass: 1850,
    frontWeight: 0.55,
    centerOfMassHeight: 0.56,
    wheelbase: 3.066,
    trackFront: 1.72,
    trackRear: 1.72,
    length: 5.5,
    width: 1.98,
    height: 1.5,
    groundClearance: 0.2,
  },
  engine: {
    torqueCurve: [
      [0, 200],
      [1000, 370],
      [2500, 450],
      [4000, 470],
      [5000, 410],
      [5600, 300],
    ],
    idleRpm: 680,
    limiterRpm: 5400,
    inertia: 0.22,
    frictionTorque: 28,
    turbo: { enabled: false },
  },
  transmission: {
    gears: [2.84, 1.55, 1, 0.7],
    finalDrive: 3.55,
    shiftTime: 0.22,
    launchRpm: 2400,
    clutchTorque: 900,
    upshiftRpmLight: 2300,
    upshiftRpmFull: 5100,
    downshiftRpmLight: 1100,
    downshiftRpmFull: 2600,
  },
  suspension: {
    front: {
      type: 'doubleWishbone',
      springRate: 29_000,
      bumpDamping: 1900,
      reboundDamping: 3300,
      antiRollBar: 18_000,
      bumpTravel: 0.1,
      droopTravel: 0.12,
    },
    rear: {
      type: 'solidAxle',
      springRate: 29_000,
      bumpDamping: 1900,
      reboundDamping: 3300,
      antiRollBar: 6000,
      bumpTravel: 0.11,
      droopTravel: 0.12,
    },
  },
  tires: {
    front: { radius: 0.35, rimRadius: 0.212, width: 0.225, lateralGrip: 0.98, longitudinalGrip: 1.06 },
    rear: { radius: 0.35, rimRadius: 0.212, width: 0.225, lateralGrip: 1.02, longitudinalGrip: 1.1 },
  },
  brakes: { front: { maxTorque: 3200 }, rear: { maxTorque: 1700 } },
  aero: { dragArea: 0.85 },
  softBody: { crushStrength: 170_000, wheelDamage: 0.35 },
  // The city has crashes of its own.
  audio: { engine: { model: 'muscle-v8', microphone: 'outside' }, impactVolume: 0, masterVolume: 0.8 },
} as const satisfies CarConfigInput;

/** Nothing of the taxi reaches further than this from its middle. */
const REACH = 3.1;
const BUMP = 0.06;
/** Distance between remembered heights, in metres. */
const CELL = 0.5;

/** Streets, kerbs, walls and traffic of the city, for the car's rays. */
class Streets implements VehicleWorld {
  private walls: readonly Collider[] = [];
  private cars: readonly Neighbour[] = [];
  private inPark = false;
  private readonly heights = new Map<number, number>();
  private readonly lawns = new Map<number, boolean>();
  private level = 0;

  constructor(private readonly city: City) {}

  /** Call once per frame: gathers what the car could touch before the next one. */
  look({ x, y, z }: Vector3, speed: number): void {
    this.inPark = this.city.isPark(x, z);
    // Under a bridge the ground is another one than on it.
    if (Math.abs(y - this.level) > 1.5 || this.heights.size > 50_000) {
      this.heights.clear();
      this.lawns.clear();
      this.level = y;
    }
    const radius = REACH + 1 + speed * 0.06;
    // The city hands out the same list every time.
    this.walls = this.city.nearColliders(x, z, radius).slice();
    this.cars = this.city.traffic?.neighbours(x, z, radius + 3) ?? [];
  }

  /**
   * Streets are level, which the city can tell at once. Its park is hilly and slow to ask, so heights there are
   * remembered every half metre.
   */
  private height(x: number, z: number, y: number): number {
    if (!this.inPark) return this.city.getGroundHeight(x, z, 'car', y);
    const ix = Math.floor(x / CELL),
      iz = Math.floor(z / CELL),
      fx = x / CELL - ix,
      fz = z / CELL - iz;
    const near = this.corner(ix, iz, y) * (1 - fx) + this.corner(ix + 1, iz, y) * fx,
      far = this.corner(ix, iz + 1, y) * (1 - fx) + this.corner(ix + 1, iz + 1, y) * fx;
    return near * (1 - fz) + far * fz;
  }

  private corner(ix: number, iz: number, y: number): number {
    const key = ix * 100_003 + iz;
    let height = this.heights.get(key);
    if (height === undefined) {
      height = this.city.getGroundHeight(ix * CELL, iz * CELL, 'car', y);
      this.heights.set(key, height);
    }
    return height;
  }

  private surface(x: number, z: number): string {
    if (!this.inPark) return 'asphalt';
    const key = Math.round(x / CELL) * 100_003 + Math.round(z / CELL);
    let grass = this.lawns.get(key);
    if (grass === undefined) this.lawns.set(key, (grass = this.city.isGrass(x, z)));
    return grass ? 'grass' : 'asphalt';
  }

  raycast(origin: Vector3, direction: Vector3, range: number, hit: RayHit): boolean {
    let nearest = range;
    if (direction.y < -0.05) {
      // The ground is level but for kerbs and the park, so looking twice finds it.
      let along = 0,
        ground = 0;
      for (let i = 0; i < 3; i++) {
        ground = this.height(origin.x + direction.x * along, origin.z + direction.z * along, origin.y);
        along = Math.max(0, (origin.y - ground) / -direction.y);
        if (direction.y < -0.999) break;
      }
      if (along <= nearest && origin.y >= ground - 0.5) {
        nearest = along;
        const x = origin.x + direction.x * along,
          z = origin.z + direction.z * along;
        hit.distance = along;
        hit.surface = this.surface(x, z);
        hit.normal.set(
          this.height(x - BUMP, z, origin.y) - this.height(x + BUMP, z, origin.y),
          2 * BUMP,
          this.height(x, z - BUMP, origin.y) - this.height(x, z + BUMP, origin.y),
        );
        // Across a kerb that would be steep. Its top is level.
        if (Math.hypot(hit.normal.x, hit.normal.z) > BUMP) hit.normal.set(0, 1, 0);
        hit.normal.normalize();
      }
      // Straight down there is nothing else.
      if (direction.y < -0.95) return nearest < range;
    } else if (range < 1.2 && Math.abs(direction.y) < 0.3) nearest = this.kerb(origin, direction, nearest, hit);
    for (const wall of this.walls) nearest = this.wall(wall, origin, direction, nearest, hit);
    for (const car of this.cars) {
      const dx = origin.x - car.x,
        dz = origin.z - car.z,
        { sin, cos } = car;
      const found = box(
        dx * cos - dz * sin,
        dx * sin + dz * cos,
        direction.x * cos - direction.z * sin,
        direction.x * sin + direction.z * cos,
        car.halfW,
        car.halfL,
        nearest,
      );
      if (!found || !between(origin.y + direction.y * found.at, 0.15, car.height)) continue;
      nearest = hit.distance = found.at;
      hit.normal.set(found.x * cos + found.z * sin, 0, found.z * cos - found.x * sin);
      hit.surface = 'metal';
      hit.object = car.body;
      hit.body = car.body;
      car.body.velocityAt(point.copy(origin).addScaledVector(direction, found.at), hit.velocity);
    }
    const shore = this.city.shore(origin.z);
    for (const [edge, side] of [
      [shore.westX + 8, 1],
      [shore.eastX - 8, -1],
    ] as const) {
      const at = (edge - origin.x) / direction.x;
      if (direction.x * side >= 0 || !(at >= 0) || at >= nearest) continue;
      nearest = hit.distance = at;
      hit.normal.set(side, 0, 0);
      hit.surface = 'concrete';
      hit.object = hit.body = null;
    }
    return nearest < range;
  }

  mayOverlap(center: Vector3, halfSize: Vector3, rotation: Quaternion): boolean {
    if (this.walls.length > 0 || this.cars.length > 0) return true;
    up.set(0, 1, 0).applyQuaternion(rotation);
    // Level, it stands on its wheels. Otherwise the bodywork may touch the ground.
    return up.y < 0.9 || center.y - halfSize.y < this.height(center.x, center.z, center.y) + 0.12;
  }

  /** The face of a kerb, for a tire that slides into it. */
  private kerb(origin: Vector3, direction: Vector3, nearest: number, hit: RayHit): number {
    const above = (at: number): boolean => {
      const x = origin.x + direction.x * at,
        z = origin.z + direction.z * at;
      return this.height(x, z, origin.y) > origin.y + direction.y * at;
    };
    if (above(0) || !above(nearest)) return nearest;
    let low = 0,
      high = nearest;
    for (let i = 0; i < 6; i++) {
      const middle = (low + high) / 2;
      if (above(middle)) high = middle;
      else low = middle;
    }
    hit.distance = high;
    hit.normal.set(-direction.x, 0, -direction.z).normalize();
    hit.surface = 'concrete';
    return high;
  }

  private wall(c: Collider, o: Vector3, d: Vector3, nearest: number, hit: RayHit): number {
    const low = c.minY ?? -10;
    if (c.polygon) {
      for (const ring of [c.polygon.outer, ...c.polygon.holes])
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[j]!,
            b = ring[i]!,
            ex = b.x - a.x,
            ez = b.z - a.z,
            across = d.x * ez - d.z * ex;
          if (Math.abs(across) < 1e-9) continue;
          const at = ((a.x - o.x) * ez - (a.z - o.z) * ex) / across,
            share = ((a.x - o.x) * d.z - (a.z - o.z) * d.x) / across;
          if (at < 0 || at >= nearest || share < 0 || share > 1 || !between(o.y + d.y * at, low, c.maxY)) continue;
          nearest = at;
          solid(hit, at, -ez, ex, c);
        }
      return nearest;
    }
    const b = c.obb,
      cs = b ? b.cs : 1,
      sn = b ? b.sn : 0,
      dx = o.x - (b ? b.cx : (c.minX + c.maxX) / 2),
      dz = o.z - (b ? b.cz : (c.minZ + c.maxZ) / 2);
    const found = box(
      dx * cs - dz * sn,
      dx * sn + dz * cs,
      d.x * cs - d.z * sn,
      d.x * sn + d.z * cs,
      b ? b.hx : (c.maxX - c.minX) / 2,
      b ? b.hz : (c.maxZ - c.minZ) / 2,
      nearest,
    );
    if (!found || !between(o.y + d.y * found.at, low, c.maxY)) return nearest;
    solid(hit, found.at, found.x * cs + found.z * sn, found.z * cs - found.x * sn, c);
    return found.at;
  }
}

const point = new Vector3(),
  up = new Vector3(),
  ahead = new Vector3();
const between = (y: number, low: number, high: number): boolean => y > low && y < high;

function solid(hit: RayHit, at: number, nx: number, nz: number, object: unknown): void {
  hit.distance = at;
  hit.normal.set(nx, 0, nz).normalize();
  hit.surface = 'concrete';
  hit.velocity.set(0, 0, 0);
  hit.object = object;
  hit.body = null;
}

/** A level ray against a box around the origin. Gives the distance and the side it enters by. */
function box(
  x: number,
  z: number,
  dx: number,
  dz: number,
  hx: number,
  hz: number,
  nearest: number,
): { at: number; x: number; z: number } | null {
  const ax = dx === 0 ? (Math.abs(x) < hx ? -Infinity : Infinity) : (-Math.sign(dx) * hx - x) / dx,
    az = dz === 0 ? (Math.abs(z) < hz ? -Infinity : Infinity) : (-Math.sign(dz) * hz - z) / dz,
    at = Math.max(ax, az);
  if (!(at >= 0) || at >= nearest) return null;
  if (ax > az ? Math.abs(z + dz * at) > hz : Math.abs(x + dx * at) > hx) return null;
  return ax > az ? { at, x: -Math.sign(dx), z: 0 } : { at, x: 0, z: -Math.sign(dz) };
}

/** Puts opencar under the city's taxi. The city goes on reading `entity`, and may push it. */
export class TaxiDriver {
  readonly car: Car;
  private readonly streets: Streets;
  private readonly last = { x: 0, z: 0, vx: 0, vz: 0, turn: 0 };
  private steering = 0;
  private ears: AudioListener | null = null;
  /** True once the city can leave the sound of this car to opencar. */
  sounding = false;

  /** `wheels`: front left, front right, rear left, rear right. */
  constructor(
    readonly city: City,
    readonly entity: Entity,
    body: Object3D,
    wheels: readonly [Object3D, Object3D, Object3D, Object3D],
  ) {
    this.streets = new Streets(city);
    this.car = new Car(taxi, {
      world: this.streets,
      model: { body, wheels, deformable: (mesh) => mesh.userData['rigid'] !== true },
    });
    // Lamps and the camera behind the wheel move with the car.
    this.car.add(entity.chassisPivot);
    Object.assign(globalThis, { opencarTaxi: this });
    this.arrive();
  }

  /** Takes the car to wherever the city has put it, repaired. */
  arrive(): void {
    const { position, heading } = this.entity;
    this.car.reset({
      position: position.clone(),
      quaternion: new Quaternion().setFromAxisAngle(up.set(0, 1, 0), heading),
    });
    this.steering = 0;
    this.report();
  }

  /** Plays the car into the city's own mix. The city moves the ears. */
  async sound(context: AudioContext, mix: AudioNode): Promise<void> {
    SharedContext.setContext(context);
    const ears = new AudioListener();
    ears.gain.disconnect();
    ears.gain.connect(mix);
    await this.car.enableAudio(ears);
    this.ears = ears;
    this.sounding = true;
  }

  /** Call while the player walks, rides or flies: nobody sits in the car. */
  rest(): void {
    this.ears?.setMasterVolume(0);
  }

  repair(): void {
    const { velocity, angularVelocity } = this.car.simulation.body;
    if (velocity.length() < 1 && angularVelocity.length() < 1) this.car.recover();
    this.car.repair();
  }

  update(dt: number): void {
    const { car, city, entity } = this,
      { body } = car.simulation,
      { keys } = city,
      { last } = this;
    // What the city did to it since: people it ran into, or a street it was put on.
    const dx = entity.position.x - last.x,
      dz = entity.position.z - last.z;
    if (Math.hypot(dx, dz) > 2) this.arrive();
    else {
      body.position.x += dx;
      body.position.z += dz;
      const sin = Math.sin(entity.heading),
        cos = Math.cos(entity.heading);
      body.velocity.x += sin * entity.speed + entity.vx - last.vx;
      body.velocity.z += cos * entity.speed + entity.vz - last.vz;
      body.angularVelocity.y += entity.angularVel - last.turn;
    }
    entity.prevX = entity.position.x;
    entity.prevZ = entity.position.z;

    const wanted = Number(keys.right) - Number(keys.left);
    // A stick gives all between 0 and 1 and is smooth already. Keys only know all or nothing.
    const digital = wanted === Math.trunc(wanted);
    const step = (digital ? 7 : 60) * dt;
    this.steering += Math.max(-step, Math.min(step, wanted - this.steering));
    car.input.steer = digital ? this.steering : Math.sign(this.steering) * Math.abs(this.steering) ** 1.6;
    car.input.throttle = Number(keys.forward);
    car.input.brake = Number(keys.backward);
    car.input.handbrake = Number(keys.up);
    this.streets.look(body.position, body.velocity.length());
    this.ears?.setMasterVolume(1);
    car.update(dt);
    this.report();
  }

  /** Tells the city where the car is and how it moves. */
  private report(): void {
    const { car, entity, last } = this,
      { body, position } = car.simulation;
    ahead.set(0, 0, 1).applyQuaternion(car.simulation.quaternion);
    entity.heading = Math.atan2(ahead.x, ahead.z);
    entity.position.copy(position);
    const sin = Math.sin(entity.heading),
      cos = Math.cos(entity.heading);
    entity.speed = body.velocity.x * sin + body.velocity.z * cos;
    entity.vx = body.velocity.x - sin * entity.speed;
    entity.vz = body.velocity.z - cos * entity.speed;
    entity.angularVel = body.angularVelocity.y;
    entity.skid = Math.min(1, Math.max(0, ...car.simulation.wheels.map((w) => (w.grounded ? w.tire.slip - 1 : 0))));
    const { brake, throttle } = car.input,
      reversing = car.gear < 0;
    entity.carState.value.x = (reversing ? throttle : brake) > 0.05 ? 1 : 0;
    entity.carState.value.w = reversing ? 1 : 0;
    entity.shadow.position.set(
      position.x,
      this.city.getGroundHeight(position.x, position.z, 'car', position.y) + 0.02,
      position.z,
    );
    entity.shadow.rotation.y = entity.heading;
    Object.assign(last, {
      x: entity.position.x,
      z: entity.position.z,
      vx: body.velocity.x,
      vz: body.velocity.z,
      turn: body.angularVelocity.y,
    });
  }
}
