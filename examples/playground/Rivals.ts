import { Group, Quaternion, Vector3 } from 'three';

import {
  AutoDriver,
  Car,
  CarGroup,
  type CarPart,
  type PresetName,
  presets,
  Route,
  type VehicleWorld,
} from '../../src/index.js';
import { type Circuit, ROAD } from './circuit.js';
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
/** How good the first of them drives, and by how much each after it is better. */
const SKILL = { first: 0.7, step: 0.07 };
const UP = new Vector3(0, 1, 0);

/** Other cars to bump into, and the group that lets them collide with the player's. */
export class Rivals extends Group {
  readonly cars: AnyCar[] = [];
  mode: RivalMode = 'race';
  /** On other tracks there is no line to follow, so they come after the player instead. */
  onCircuit = true;
  private readonly drivers: AutoDriver[] = [];
  private readonly route: Route;
  private readonly group = new CarGroup([], { draft: true });
  private readonly at = new Vector3();
  /** The first of them was thrown into a crash, and nobody drives it until all go back to the grid. */
  private staged = false;

  constructor(
    private player: AnyCar,
    private readonly world: VehicleWorld,
    private readonly circuit: Circuit,
  ) {
    super();
    this.route = new Route(
      circuit.points.map((point) => point.position),
      { closed: true, width: 2 * ROAD, bank: circuit.leans },
    );
    this.group.add(player);
  }

  get amount(): number {
    return this.cars.length;
  }
  set amount(amount: number) {
    while (this.cars.length > amount) {
      const car = this.cars.pop()!;
      this.drivers.pop();
      this.group.remove(car);
      car.dispose();
    }
    while (this.cars.length < amount) {
      const [preset, paint] = LINE_UP[this.cars.length]!;
      const car: AnyCar = new Car(
        [
          presets[preset],
          {
            visuals: { paint, ...(preset === 'muscle' && { stripes: '#15171a' }) },
            lights: { beams: { enabled: false } },
            bodyDamage: { panels: true, glass: true },
          },
        ],
        {
          world: this.world,
        },
      );
      this.drivers.push(new AutoDriver(car, null, { skill: SKILL.first + SKILL.step * this.cars.length, gap: 1 }));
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
    this.staged = false;
    for (let i = 0; i < this.cars.length; i++) this.park(i);
  }

  /** Lets one of them crash into the player, or the other way round. */
  stage(x: number, z: number, angle: number, speed: number): void {
    this.amount = Math.max(1, this.amount);
    this.reset();
    this.staged = true;
    this.cars[0]!.reset({ position: this.at.set(x, 0, z), quaternion: turned(angle), speed });
    this.drivers[0]!.reset();
  }

  /** Advances the player's car as well. */
  update(dt: number): void {
    const goal = this.mode === 'race' && this.onCircuit ? this.route : this.player,
      cars = [this.player, ...this.cars];
    this.drivers.forEach((driver, i) => {
      // Rolls to a stop, and right into whatever was staged.
      if (this.mode === 'parked' || (this.staged && i === 0))
        Object.assign(this.cars[i]!.input, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
      else {
        driver.goal = goal;
        driver.update(dt, cars);
      }
    });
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
    this.drivers[i]!.reset();
  }
}

const turned = (angle: number): Quaternion => new Quaternion().setFromAxisAngle(UP, angle);
