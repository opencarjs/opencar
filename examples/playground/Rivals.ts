import { Group, Quaternion, Vector3 } from 'three';

import { Car, CarGroup, type CarPart, type PresetName, presets, type VehicleWorld } from '../../src/index.js';
import type { Circuit } from './circuit.js';
import { START } from './scenery.js';

type AnyCar = Car<readonly CarPart[]>;

const LINE_UP: readonly (readonly [PresetName, `#${string}`])[] = [
  ['hotHatch', '#1f6fd6'],
  ['muscle', '#e6b91e'],
  ['rally', '#f2f3ee'],
  ['gt', '#1f7a4a'],
];
/** Places on the grid: points of the circuit ahead of the start line, and metres to the left. */
const GRID = [
  [8, 2.6],
  [12, -2.6],
  [16, 2.6],
  [20, -2.6],
] as const;
export type RivalMode = 'parked' | 'race' | 'chase';
/** What the fastest of them dares in bends and on the brakes, in m/s^2. */
const CORNERING = 8.6,
  BRAKING = 7;
const UP = new Vector3(0, 1, 0);

/** Other cars to bump into, and the group that lets them collide with the player's. */
export class Rivals extends Group {
  readonly cars: AnyCar[] = [];
  mode: RivalMode = 'parked';
  /** On other tracks there is no line to follow, so they come after the player instead. */
  onCircuit = true;
  /** How fast each point of the circuit can be driven. */
  private readonly pace: readonly number[];
  /** Where each of them drives, in metres to the left of the ideal line. */
  private readonly lanes = LINE_UP.map(() => 0);
  private readonly group = new CarGroup([], { draft: true });
  private readonly at = new Vector3();
  /** Seconds each of them has been stuck for. */
  private readonly stuck = LINE_UP.map(() => 0);

  constructor(
    private player: AnyCar,
    private readonly world: VehicleWorld,
    private readonly circuit: Circuit,
  ) {
    super();
    const pace = circuit.points.map(({ curvature }) =>
      Math.min(75, Math.sqrt(CORNERING / Math.max(1e-4, Math.abs(curvature)))),
    );
    // From the end backwards: each place leaves room to brake for the next. Twice, because the track is a loop.
    for (let i = pace.length * 2; i > 0; i--) {
      const at = (i - 1) % pace.length,
        next = pace[i % pace.length]!;
      pace[at] = Math.min(pace[at]!, Math.sqrt(next ** 2 + 2 * BRAKING * circuit.spacing));
    }
    this.pace = pace;
    this.group.add(player);
  }

  get amount(): number {
    return this.cars.length;
  }
  set amount(amount: number) {
    while (this.cars.length > amount) {
      const car = this.cars.pop()!;
      this.group.remove(car);
      car.dispose();
    }
    while (this.cars.length < amount) {
      const [preset, paint] = LINE_UP[this.cars.length]!;
      const car: AnyCar = new Car(
        [
          presets[preset],
          { visuals: { paint }, lights: { beams: { enabled: false } }, bodyDamage: { panels: true, glass: true } },
        ],
        {
          world: this.world,
        },
      );
      this.cars.push(car);
      this.add(car);
      this.group.add(car);
      this.park(this.cars.length - 1);
    }
  }

  replacePlayer(player: AnyCar): void {
    this.group.remove(this.player);
    this.player = player;
    this.group.add(player);
  }

  /** Repairs them all and puts them back where they started. */
  reset(): void {
    for (let i = 0; i < this.cars.length; i++) this.park(i);
  }

  /** Lets one of them crash into the player, or the other way round. */
  stage(x: number, z: number, angle: number, speed: number): void {
    this.amount = Math.max(1, this.amount);
    this.reset();
    this.cars[0]!.reset({ position: this.at.set(x, 0, z), quaternion: turned(angle), speed });
  }

  /** Advances the player's car as well. */
  update(dt: number): void {
    this.cars.forEach((car, i) => this.drive(car, i, dt));
    this.group.update(dt);
  }

  private park(i: number): void {
    const [ahead, left] = GRID[i]!,
      at = START + ahead;
    if (this.onCircuit)
      this.cars[i]!.reset({ position: this.circuit.place(at, left, this.at), quaternion: this.circuit.facing(at) });
    else {
      // In a row behind the player.
      this.at
        .set(0, 0.1, -7 * (i + 1))
        .applyQuaternion(this.player.simulation.quaternion)
        .add(this.player.simulation.position);
      this.cars[i]!.reset({ position: this.at, quaternion: this.player.simulation.quaternion.clone() });
    }
    this.lanes[i] = left * 0.5;
    this.stuck[i] = 0;
  }

  private drive(car: AnyCar, i: number, dt: number): void {
    const { input } = car,
      stuck = this.stuck[i] ?? 0;
    Object.assign(input, { throttle: 0, brake: 0, steer: 0, handbrake: this.mode === 'parked' ? 1 : 0 });
    if (this.mode === 'parked') return;
    if (car.state.getState().attitude !== 'upright') {
      this.stuck[i] = stuck + dt;
      if (stuck > 3) {
        this.stuck[i] = 0;
        car.recover();
      }
      return;
    }
    const racing = this.mode === 'race' && this.onCircuit ? this.follow(car, i, dt) : null;
    const to = this.at.copy(racing?.aim ?? this.player.position).sub(car.position);
    const distance = to.length();
    to.applyQuaternion(car.quaternion.clone().invert());
    const angle = Math.atan2(-to.x, to.z);
    // Backs off for a moment when it gets nowhere.
    const slow = Math.abs(car.speed) < 1 && distance > 6;
    this.stuck[i] = slow ? stuck + dt : Math.max(0, stuck - dt);
    if (stuck > 1.5) {
      input.brake = 0.7;
      input.steer = -Math.sign(angle);
      return;
    }
    input.steer = Math.max(-1, Math.min(1, angle * (racing ? 2.6 : 1.8)));
    // Slower in bends, and with a little room behind the player.
    const wanted = (racing?.speed ?? Math.min(55, 9 + distance * 1.2)) * (1 - 0.7 * Math.min(1, Math.abs(angle) / 1.2));
    const missing = wanted - car.speed;
    input.throttle = Math.max(0, Math.min(1, missing / 5));
    input.brake = car.speed > 3 ? Math.max(0, Math.min(1, -missing / 8)) : 0;
  }

  /** Where to aim on the ideal line, and how fast to be. Keeps away from cars that are slower. */
  private follow(car: AnyCar, i: number, dt: number): { readonly aim: Vector3; readonly speed: number } {
    const { circuit } = this,
      near = circuit.nearest(car.position.x, car.position.z, 40) ?? { index: START, distance: 0 };
    let speed = this.pace[(near.index + Math.ceil((car.speed * 0.12) / circuit.spacing)) % this.pace.length]!;
    // The later in the line-up, the better the driver.
    speed *= 0.86 + 0.035 * i;
    let lane = this.lanes[i]!,
      wanted = lane * 0.995;
    const ahead = new Vector3();
    for (const other of [this.player, ...this.cars]) {
      if (other === car) continue;
      ahead.copy(other.position).sub(car.position).applyQuaternion(car.quaternion.clone().invert());
      const room = ahead.z - 4.6;
      if (ahead.z < 0 || room > 6 + car.speed * 0.5 || Math.abs(ahead.x) > 2.6) continue;
      // Passes on the side with more room.
      wanted = lane + (ahead.x > 0 ? -3 : 3);
      if (Math.abs(ahead.x) < 1.9 && room < 2 + car.speed * 0.25) speed = Math.min(speed, Math.max(3, other.speed - 1));
    }
    lane += Math.max(-2.5 * dt, Math.min(2.5 * dt, wanted - lane));
    this.lanes[i] = Math.max(-3.5, Math.min(3.5, lane));
    const reach = near.index + (6 + car.speed * 0.42) / circuit.spacing;
    let bend = 0;
    for (let k = -4; k <= 4; k++) bend += circuit.point(reach + k).curvature / 9;
    const ideal = Math.max(-3.4, Math.min(3.4, bend * 110));
    return { aim: circuit.place(reach, Math.max(-4.6, Math.min(4.6, ideal + this.lanes[i]))), speed };
  }
}

const turned = (angle: number): Quaternion => new Quaternion().setFromAxisAngle(UP, angle);
