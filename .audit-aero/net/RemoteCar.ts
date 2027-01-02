import { Car, type CarOptions } from '../Car.js';
import type { CarConfig, CarConfigInput } from '../config/index.js';
import type { CarPart } from '../parts/part.js';
import type { VehicleWorld } from '../world/VehicleWorld.js';
import { unpackCar } from './packet.js';
import { Playback } from './Playback.js';
import { PuppetSimulation } from './PuppetSimulation.js';

export interface RemoteCarOptions<P extends readonly CarPart[] = readonly CarPart[]> extends Omit<
  CarOptions<P>,
  'world'
> {
  /**
   * How far behind the quickest packets the car is shown, in seconds. More hides a worse connection. Left out, it
   * follows the connection: just long enough for most packets to arrive in time.
   */
  readonly delay?: number;
}

/** Dents do not travel, so there is no need for a body that can have them. */
const RIGID: CarConfigInput = { softBody: { enabled: false } };

/**
 * A car that somebody drives on another machine. It looks and sounds like a `Car`, but runs no physics. Give it the
 * packets that `packCar` made there, with the same config and parts as there.
 *
 * ```ts
 * const remote = new RemoteCar(config);
 * scene.add(remote);
 * socket.onmessage = ({ data }) => remote.receive(data); // with socket.binaryType = 'arraybuffer'
 * remote.update(deltaSeconds); // every frame
 * ```
 *
 * In a `CarGroup`, your own cars can run into it. Then update the group instead. What you tell it yourself, such as
 * `blowTire` or `reset`, only lasts until the next packet.
 */
export class RemoteCar<const P extends readonly CarPart[] = readonly []> extends Car<P> {
  declare readonly simulation: PuppetSimulation;
  private readonly playback: Playback;

  /** @throws {CarConfigError} if the config is invalid. */
  constructor(config: CarConfigInput | readonly CarConfigInput[] = {}, options: RemoteCarOptions<P> = {}) {
    super([...[config].flat(), RIGID], options);
    this.playback = new Playback(options.delay);
    // Nobody knows where it is yet.
    this.view.visible = false;
  }

  protected override createSimulation(config: CarConfig, world: VehicleWorld, parts?: readonly CarPart[]) {
    return new PuppetSimulation(config, world, parts);
  }

  /**
   * Takes a packet as it came from the network, an `ArrayBuffer` or a view of one. Returns whether it was of any use:
   * broken and foreign data, and packets that come twice or too late, are ignored. Never throws.
   */
  receive(data: unknown): boolean {
    const frame = unpackCar(data);
    return frame !== null && this.playback.receive(frame);
  }

  /** Seconds since the last good packet. After a few, the driver is probably gone. */
  get silentFor(): number {
    return this.playback.silence;
  }

  /** The moment that is shown, on the clock of the driver, give or take a multiple of 1024 seconds. */
  get time(): number {
    return this.playback.frame.time;
  }

  /** How far what is shown is behind the newest packet, in seconds. Negative while packets are late. */
  get lag(): number {
    return this.playback.lag;
  }

  /** Moves the car along, and everything on it. Call once per frame with the time since the last one, in seconds. */
  override update(dt: number): void {
    this.render(dt);
  }

  /** The same as `update`, for a `CarGroup`. */
  override render(dt: number): void {
    if (this.disposed) return;
    const how = this.playback.update(dt);
    if (!how) return;
    this.view.visible = true;
    if (how === 'jumped') this.view.jump();
    try {
      this.simulation.show(this.playback.frame, Number.isFinite(dt) ? dt : 0, how === 'jumped');
    } finally {
      super.render(dt);
    }
  }
}
