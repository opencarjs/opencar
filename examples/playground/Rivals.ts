import { Group, Quaternion, Vector3 } from 'three';

import { Car, CarGroup, type CarPart, type PresetName, presets, type VehicleWorld } from '../../src/index.js';

type AnyCar = Car<readonly CarPart[]>;

const LINE_UP: readonly (readonly [PresetName, `#${string}`])[] = [
  ['hotHatch', '#1f6fd6'],
  ['muscle', '#e6b91e'],
  ['rally', '#f2f3ee'],
  ['gt', '#1f7a4a'],
];
/** Where they park, and which way they face. */
const PLACES = [
  [5.5, 9, 0.5],
  [-6.5, 12, -0.4],
  [5, -9, 0.2],
  [-6, -8, 2.8],
] as const;
const UP = new Vector3(0, 1, 0);

/** Other cars to bump into, and the group that lets them collide with the player's. */
export class Rivals extends Group {
  readonly cars: AnyCar[] = [];
  /** Whether they come after the player. Otherwise they stand still. */
  chasing = false;
  private readonly group = new CarGroup([], { draft: true });
  private readonly at = new Vector3();
  /** Seconds each of them has been stuck for. */
  private readonly stuck = LINE_UP.map(() => 0);

  constructor(
    private player: AnyCar,
    private readonly world: VehicleWorld,
  ) {
    super();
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
    const [x, z, angle] = PLACES[i]!;
    this.cars[i]!.reset({ position: this.at.set(x, 0, z), quaternion: turned(angle) });
    this.stuck[i] = 0;
  }

  private drive(car: AnyCar, i: number, dt: number): void {
    const { input } = car,
      stuck = this.stuck[i] ?? 0;
    Object.assign(input, { throttle: 0, brake: 0, steer: 0, handbrake: this.chasing ? 0 : 1 });
    if (!this.chasing) return;
    if (car.state.getState().attitude !== 'upright') {
      this.stuck[i] = stuck + dt;
      if (stuck > 3) {
        this.stuck[i] = 0;
        car.recover();
      }
      return;
    }
    const to = this.at.copy(this.player.position).sub(car.position);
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
    input.steer = Math.max(-1, Math.min(1, angle * 1.8));
    // Slower in bends, and with a little room behind the player.
    const wanted = Math.min(55, 9 + distance * 1.2) * (1 - 0.7 * Math.min(1, Math.abs(angle) / 1.2));
    const missing = wanted - car.speed;
    input.throttle = Math.max(0, Math.min(1, missing / 5));
    input.brake = car.speed > 3 ? Math.max(0, Math.min(1, -missing / 8)) : 0;
  }
}

const turned = (angle: number): Quaternion => new Quaternion().setFromAxisAngle(UP, angle);
