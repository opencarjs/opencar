import { type AudioListener, Group, Matrix4, type Quaternion, Vector3 } from 'three';

import { eitherSignal, throwIfAborted } from './abort.js';
import { CarAudio, type CarAudioOptions } from './audio/CarAudio.js';
import { type CarConfig, type CarConfigInput, extendCarConfig, resolveCarConfig } from './config/index.js';
import type { CarPart, PartCommand, PartStates } from './parts/part.js';
import type { Air } from './physics/Air.js';
import {
  type CarFluids,
  type CarFuel,
  type CarInput,
  type CarSave,
  CarSimulation,
  type CarTemperatures,
  type Pose,
} from './physics/CarSimulation.js';
import type { BodyPart, CarCommand, CarState, Differential, Fluid } from './state/carState.js';
import type {
  AnyCarEventListener,
  CarEventListener,
  CarEventName,
  GameEventMap,
  GameEventName,
  WheelIndex,
} from './state/events.js';
import type { ReadonlyStore } from './state/store.js';
import { type CarModel, CarView } from './view/CarView.js';
import { FlatWorld, type VehicleWorld } from './world/VehicleWorld.js';

export interface CarOptions<P extends readonly CarPart[] = readonly CarPart[]> {
  /** What the car drives on. Defaults to an endless flat plane at y = 0. */
  readonly world?: VehicleWorld;
  /** Artwork to use instead of the built-in model. */
  readonly model?: CarModel;
  /** Scripts and moving parts, such as `activeAero()` or your own from `definePart`. */
  readonly parts?: P;
  readonly position?: Vector3;
  readonly quaternion?: Quaternion;
}

const IDENTITY = new Matrix4(),
  ONE = new Vector3(1, 1, 1),
  worldPose = new Matrix4();

/** Changes to these sections need new geometry or materials. */
const looks = (c: CarConfig): string =>
  JSON.stringify([
    { ...c.visuals, headlights: null },
    (['width', 'height', 'length', 'groundClearance', 'wheelbase', 'trackFront', 'trackRear'] as const).map(
      (size) => c.chassis[size],
    ),
    c.tires.front.wear.baldAt,
    c.tires.rear.wear.baldAt,
    c.tires.front.radius,
    c.tires.front.width,
    c.tires.front.rimRadius,
    c.tires.rear.radius,
    c.tires.rear.width,
    c.tires.rear.rimRadius,
    c.brakes.front.discRadius,
    c.brakes.rear.discRadius,
  ]);

/**
 * A complete car. Add it to a scene, write to `input` and call `update` every frame.
 *
 * ```ts
 * const car = new Car({ engine: { limiterRpm: 8200 } });
 * scene.add(car);
 * car.input.throttle = 1;
 * car.update(deltaSeconds);
 * ```
 */
export class Car<const P extends readonly CarPart[] = readonly []> extends Group {
  readonly simulation: CarSimulation;
  view: CarView;
  audio: CarAudio | null = null;
  private readonly model: CarModel | undefined;
  private audioRequest: Promise<CarAudio> | null = null;
  /** Takes the sound back that is on or on its way. */
  private silence: (() => void) | null = null;
  /** Lets `MeshWorld` leave cars out of the ground. */
  readonly isOpenCar = true;
  private readonly lifetime = new AbortController();
  private underTransform = false;

  /** @throws {CarConfigError} if the config is invalid. */
  constructor(config: CarConfigInput | readonly CarConfigInput[] = {}, options: CarOptions<P> = {}) {
    super();
    const layers = (Array.isArray(config) ? config : [config]) as readonly CarConfigInput[];
    this.simulation = this.createSimulation(
      resolveCarConfig(...layers),
      options.world ?? new FlatWorld(),
      options.parts,
    );
    this.simulation.owner = this;
    this.model = options.model;
    this.simulation.reset({
      ...(options.position && { position: options.position }),
      ...(options.quaternion && { quaternion: options.quaternion }),
    });
    this.view = new CarView(this.simulation, this.model);
    this.add(this.view);
    this.syncPose();
  }

  /** Cars that are driven elsewhere put one in that does not move by itself. */
  protected createSimulation(config: CarConfig, world: VehicleWorld, parts?: readonly CarPart[]): CarSimulation {
    return new CarSimulation(config, world, parts);
  }

  get config(): CarConfig {
    return this.simulation.config;
  }
  get input(): CarInput {
    return this.simulation.input;
  }
  /** Road speed in m/s. Negative in reverse. */
  get speed(): number {
    return this.simulation.forwardSpeed;
  }
  get rpm(): number {
    return this.simulation.drivetrain.rpm;
  }
  /** 0 is neutral, -1 reverse. */
  get gear(): number {
    return this.simulation.drivetrain.targetGear;
  }

  /** Subscribes to an event and returns the function that unsubscribes. */
  on<K extends CarEventName>(name: K, listener: CarEventListener<K>): () => void {
    return this.simulation.on(name, listener);
  }

  /** Subscribes to every event at once, for logs, replays or networking. `name` tells them apart. */
  onAny(listener: AnyCarEventListener): () => void {
    return this.simulation.onAny(listener);
  }

  /**
   * Switches, lamps, gear, engine and tire conditions, in a store like zustand's.
   *
   * ```ts
   * car.state.getState().lights.headlights; // 'low'
   * car.state.subscribe((s) => s.lamps.brake, (lit) => console.log(lit));
   * ```
   */
  get state(): ReadonlyStore<CarState<PartStates<P>>> {
    return this.simulation.state as unknown as ReadonlyStore<CarState<PartStates<P>>>;
  }

  /**
   * Tells the car something only your game knows, such as driving in another car's draft:
   * `car.emit('draft', { strength: 0.7 })`, or the weather: `car.emit('wind', { velocity: [8, 0, 0] })`.
   * It stays true until you say otherwise. Returns whether anything changed.
   */
  emit<K extends GameEventName>(name: K, event: GameEventMap[K]): boolean {
    return this.simulation.emit(name, event);
  }

  /** Works a light switch or a part, such as `'indicators.left'` or `'wing.break'`. Returns whether that changed anything. */
  send(command: CarCommand | PartCommand<P>): boolean {
    return this.simulation.send(command as CarCommand);
  }

  /** Bursts a tire: 0 front left, 1 front right, 2 rear left, 3 rear right. `repair()` fits a new one. */
  blowTire(wheel: WheelIndex): void {
    this.simulation.blowTire(wheel);
  }

  /** Advances physics, visuals and sound. Call once per frame with the time since the last one, in seconds. */
  update(dt: number): void {
    this.simulation.advance(dt);
    this.render(dt);
  }

  /** Shows and sounds what the physics did. `update` and {@link CarGroup} call this for you. */
  render(dt: number): void {
    // A listener may have disposed the car during the step before.
    if (this.disposed) return;
    this.syncPose();
    this.view.update();
    this.audio?.update(dt);
  }

  /** Physics runs in world space, so undo whatever transform the parent adds. */
  private syncPose(): void {
    const { position, quaternion } = this.simulation;
    this.parent?.updateWorldMatrix(true, false);
    if (!this.parent || this.parent.matrixWorld.equals(IDENTITY)) {
      this.position.copy(position);
      this.quaternion.copy(quaternion);
      if (this.underTransform) this.scale.setScalar(1);
      this.underTransform = false;
      return;
    }
    this.underTransform = true;
    this.matrix
      .copy(this.parent.matrixWorld)
      .invert()
      .multiply(worldPose.compose(position, quaternion, ONE))
      .decompose(this.position, this.quaternion, this.scale);
  }

  /** Retunes the running car. Only what you pass changes. */
  configure(...changes: readonly CarConfigInput[]): void {
    const before = this.config,
      next = extendCarConfig(before, ...changes);
    this.simulation.configure(next);
    if (this.disposed) return;
    if (looks(before) !== looks(next)) {
      this.view.dispose();
      this.view.removeFromParent();
      this.view = new CarView(this.simulation, this.model);
      this.add(this.view);
    }
    this.audio?.configure(next);
  }

  /**
   * Turns sound on. Browsers only start audio after a click or key press, so call this from
   * one, or resume `listener.context` in one later. Rejects with an `AbortError` if the car is
   * disposed while loading.
   */
  enableAudio(listener: AudioListener, options?: CarAudioOptions): Promise<CarAudio> {
    if (this.disposed) return Promise.reject(new DOMException('This car was disposed', 'AbortError'));
    // Somebody may have disposed it directly.
    if (this.audio?.disposed) this.disableAudio();
    if (!this.audioRequest) {
      const off = new AbortController(),
        signal = eitherSignal(eitherSignal(this.lifetime.signal, off.signal), options?.signal);
      const request = CarAudio.create(this.simulation, listener, { ...options, signal }).then((audio) => {
        // Turned off in the moment between building and arriving here.
        if (signal.aborted) audio.dispose();
        throwIfAborted(signal);
        signal.removeEventListener('abort', forget);
        this.add((this.audio = audio));
        return audio;
      });
      const forget = (): void => {
        if (this.audioRequest === request) this.audioRequest = null;
      };
      // At once, so that sound can be asked for again before this one has wound down.
      signal.addEventListener('abort', forget);
      request.catch(forget);
      this.audioRequest = request;
      this.silence = () => off.abort();
    }
    if (listener.context.state === 'suspended') void listener.context.resume();
    return this.audioRequest;
  }

  /** Turns sound off and frees it, also while it is still loading. `enableAudio` brings it back. */
  disableAudio(): void {
    this.silence?.();
    this.silence = null;
    this.audioRequest = null;
    this.audio?.dispose();
    this.audio = null;
  }

  shiftUp(): void {
    this.simulation.drivetrain.selectGear(this.gear + 1);
  }
  shiftDown(): void {
    this.simulation.drivetrain.selectGear(this.gear - 1);
  }

  /** Moves the car, repairs it and sets it rolling at `pose.speed`. Without a pose it stops and repairs on the spot. */
  reset(pose: Pose = {}): void {
    this.simulation.reset(pose);
    this.syncPose();
    this.view.update();
  }

  /** Fits new tires while driving: on all wheels, or on those you name, such as `repairTires(0, 1)` for the front. */
  repairTires(...wheels: readonly WheelIndex[]): void {
    this.simulation.repairTires(...wheels);
  }

  /** Puts the car back on its wheels where it lies, at rest and as damaged as it was. */
  recover(): void {
    this.simulation.recover();
    this.syncPose();
    this.view.update();
  }

  /** Drag, downforce, lift and draft from the last physics step, in N. */
  get air(): Air {
    return this.simulation.air;
  }

  /** Air, road, tires, brakes, brake fluid, engine, coolant and gearbox fluid in degC. */
  get temperatures(): CarTemperatures {
    return this.simulation.temperatures;
  }

  /**
   * Puts used tires on: 0 is new, 0.8 bald and 1 worn through. On all wheels, or on those you name.
   * Never makes them newer, which `repairTires` does.
   */
  wearTires(wear: number, ...wheels: readonly WheelIndex[]): void {
    this.simulation.wearTires(wear, ...wheels);
  }

  /** What is left of each fluid, from 1 down to 0. */
  get fluids(): CarFluids {
    return this.simulation.fluids;
  }

  /** Makes a fluid leak: `coolant`, `engineOil`, `transmissionFluid`, `brakeFluid` or `fuel`. */
  leak(fluid: Fluid): void {
    this.simulation.leak(fluid);
  }

  /** Seals leaks and fills up while driving: everything, or only the fluids you name. */
  refill(...fluids: readonly Fluid[]): void {
    this.simulation.refill(...fluids);
  }

  /** Harms the engine by a share of its health. 1, the default, makes it seize. */
  damageEngine(amount?: number): void {
    this.simulation.damageEngine(amount);
  }

  /** Harms the gearbox by a share of its health. 1, the default, breaks it, and then no gear gives drive. */
  damageGearbox(amount?: number): void {
    this.simulation.damageGearbox(amount);
  }

  /** Breaks a gear for good, so that it gives no drive. `-1` is reverse. An automatic gearbox skips broken gears. */
  breakGear(gear: number): void {
    this.simulation.breakGear(gear);
  }

  /**
   * Everything about the car as plain data: where it is, how fast, how dented, worn, hot and full. It survives
   * `JSON.stringify`. Keep `car.config` along with it if that can change.
   */
  save(): CarSave {
    return this.simulation.save();
  }

  /** Puts the car back into a saved state. Throws and changes nothing if the save does not fit this car. */
  load(save: CarSave): void {
    this.simulation.load(save);
    this.syncPose();
    this.view.jump();
  }

  /** Takes off a bumper or a mirror, or breaks a window. With `'crack'`, a window only cracks. */
  breakBodyPart(part: BodyPart, how?: 'crack' | 'lose'): void {
    this.simulation.breakBodyPart(part, how);
  }

  /** Litres in the tank, and what the engine burns. */
  get fuel(): CarFuel {
    return this.simulation.fuel;
  }

  /** Fills the tank to this many litres, or drains it. For a full one, `refill('fuel')` also seals leaks. */
  setFuel(litres: number): void {
    this.simulation.setFuel(litres);
  }

  /** Wears the clutch by a share of its life. 1, the default, burns it through. */
  wearClutch(amount?: number): void {
    this.simulation.wearClutch(amount);
  }

  /** Breaks the `front`, `center` or `rear` differential. Throws if the car has none there. */
  breakDifferential(differential: Differential): void {
    this.simulation.breakDifferential(differential);
  }

  /** Fixes the body, tires, engine, gearbox, clutch and differentials, and fills up all fluids, without stopping the car. */
  repair(): void {
    this.simulation.repair();
  }

  /** Whether `dispose` was called. */
  get disposed(): boolean {
    return this.lifetime.signal.aborted;
  }

  /**
   * Frees GPU and audio resources and leaves the scene. Your own model is handed back as it came. Take the car out
   * of its `CarGroup` as well. It cannot be used any more after this.
   */
  override dispose(): void {
    if (this.disposed) return;
    this.lifetime.abort();
    this.view.dispose();
    this.disableAudio();
    this.removeFromParent();
  }
}
