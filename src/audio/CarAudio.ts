import { type AudioListener, Group, PositionalAudio } from 'three';

import { throwIfAborted } from '../abort.js';
import type { CarConfig } from '../config/index.js';
import { isWindow } from '../physics/bodyParts.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp, clamp01, smoothstep } from '../physics/math.js';
import { FiringOrder } from './FiringOrder.js';
import { NEEDS_BYTES, type SoundMessage, type SoundState } from './protocol.js';

export interface CarAudioOptions {
  /**
   * Where to load the worklet from. By default it comes from a `blob:` URL, which a strict
   * Content-Security-Policy may forbid. In that case host `opencarjs/worklet.js` yourself.
   */
  readonly workletUrl?: string;
  /** Varies combustion between cars with the same engine. */
  readonly seed?: number;
  /** Gives up loading when aborted. `Car` does this by itself when it is disposed. */
  readonly signal?: AbortSignal;
}

const loading = new WeakMap<BaseAudioContext, Promise<void>>();

function loadWorklet(context: BaseAudioContext, source: string, url?: string): Promise<void> {
  let promise = loading.get(context);
  if (!promise) {
    const address = url ?? URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    promise = context.audioWorklet.addModule(address).finally(() => {
      if (url === undefined) URL.revokeObjectURL(address);
    });
    promise.catch(() => loading.delete(context));
    loading.set(context, promise);
  }
  return promise;
}

/** Settings that need the engine rebuilt rather than adjusted. */
const engineKey = ({ audio: { engine: e }, engine }: CarConfig): string =>
  JSON.stringify([e.model, e.overrides, e.microphone, e.levelControl, engine.idleRpm, engine.limiterRpm]);

/** The car's sound: exhaust, gearbox and road as three positional sources. */
export class CarAudio extends Group {
  private readonly node: AudioWorkletNode;
  private readonly sources: readonly PositionalAudio[];
  private readonly unsubscribe: readonly (() => void)[];
  private key = '';
  private sendBytes = false;
  private crash = 0;
  private interval = 1 / 60;

  /** Loads the worklet and builds the engine. Rejects with the signal's reason if aborted. Sound starts once the audio context is allowed to run. */
  static async create(
    simulation: CarSimulation,
    listener: AudioListener,
    options: CarAudioOptions = {},
  ): Promise<CarAudio> {
    // Loaded on demand: games that never turn sound on never download the engine.
    const { workletSource, wasmBase64 } = await import('./worklet.generated.js');
    throwIfAborted(options.signal);
    await loadWorklet(listener.context, workletSource, options.workletUrl);
    const wasm = Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0)).buffer;
    const module = await WebAssembly.compile(wasm);
    // The constructor builds the engine, which is the slow part, so this is the last chance to skip it.
    throwIfAborted(options.signal);
    return new CarAudio(simulation, listener, wasm, module, options.seed ?? 0);
  }

  private constructor(
    private readonly simulation: CarSimulation,
    private readonly listener: AudioListener,
    private readonly wasm: ArrayBuffer,
    private readonly module: WebAssembly.Module,
    private readonly seed: number,
  ) {
    super();
    const { context } = listener;
    this.node = new AudioWorkletNode(context, 'opencar', {
      numberOfInputs: 0,
      numberOfOutputs: 3,
      outputChannelCount: [2, 1, 1],
    });
    this.node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (data !== NEEDS_BYTES || this.sendBytes || this.disposed) return;
      this.sendBytes = true;
      this.key = '';
      this.configure(simulation.config);
    };
    this.sources = [0, 1, 2].map((output) => {
      const gain = context.createGain(),
        source = new PositionalAudio(listener);
      this.node.connect(gain, output);
      source.setNodeSource(gain);
      this.add(source);
      return source;
    });
    this.unsubscribe = [
      simulation.on('kerb', ({ wheel, speed }) => {
        this.send({ type: 'kerb', wheel, strength: Math.min(1, 0.15 + speed / 25) });
      }),
      simulation.on('bodyPart', ({ part, to }) => {
        if (isWindow(part)) this.send({ type: 'glass', strength: to === 'gone' ? 1 : 0.45 });
      }),
      simulation.on('blowout', () => this.send({ type: 'blowout' })),
      simulation.state.subscribe(
        ({ lamps }) => lamps.left || lamps.right,
        (on) => this.send({ type: 'tick', on }),
      ),
      simulation.on('shift', ({ to }) => {
        if (to === 0) return;
        const pull = clamp01(Math.abs(simulation.drivetrain.engineTorque) / 200);
        this.send({ type: 'shift', strength: 0.55 + 0.45 * pull });
      }),
      simulation.on('collision', ({ speed, impulse }) => {
        const strength = Math.min(1.5, (speed / 13) ** 0.7) * clamp01(impulse / (simulation.body.wholeMass * 0.25));
        // A crash reports contact on every step. Only a clearly harder hit gets its own sound.
        if (strength < 0.04 || strength < this.crash * 1.25) return;
        this.crash = strength;
        this.send({ type: 'impact', strength });
      }),
    ];
    this.configure(simulation.config);
  }

  /** Whether `dispose` was called. */
  disposed = false;

  private send(message: SoundMessage, transfer: Transferable[] = []): void {
    if (this.disposed) return;
    this.node.port.postMessage(message, transfer);
  }

  /** Some browsers refuse to send a compiled module here, others lose it on arrival. Both then get the bytes. */
  private sendEngine(snapshot: ArrayBuffer): void {
    if (!this.sendBytes) {
      try {
        this.send({ type: 'engine', program: this.module, snapshot }, [snapshot]);
        return;
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'DataCloneError')) throw error;
        this.sendBytes = true;
      }
    }
    this.send({ type: 'engine', program: this.wasm, snapshot }, [snapshot]);
  }

  configure(config: CarConfig): void {
    const { audio: a, chassis: c } = config,
      { position } = config.engine,
      t = a.transmission,
      road = a.tires;
    const key = engineKey(config);
    if (key !== this.key) {
      // Building takes too long for the audio thread, so build here and ship the finished machine.
      const engine = new FiringOrder(this.module);
      engine.build(config, this.seed);
      const snapshot = engine.snapshot();
      this.sendEngine(snapshot);
      this.key = key;
    }
    this.send({
      type: 'levels',
      levels: {
        engine: a.engine.volume,
        whine: t.volume * t.whineVolume,
        shift: t.volume * t.shiftVolume,
        rattle: t.volume * t.rattleVolume,
        squeal: road.volume * road.squealVolume,
        squealPitch: road.squealPitch,
        roll: road.volume * road.rollVolume,
        wind: road.volume * road.windVolume,
        impact: a.impactVolume,
        indicator: a.indicatorVolume,
      },
    });
    const places = [
      [0.3, -c.length / 2],
      [0.4, c.wheelbase * (position === 'front' ? 0.25 : -0.4)],
      [0.2, 0],
    ] as const;
    this.sources.forEach((source, i) => {
      source.position.set(0, places[i]![0], places[i]![1]);
      source.setRefDistance(a.referenceDistance);
      source.setVolume(a.masterVolume);
    });
  }

  /** Call once per rendered frame. */
  update(dt: number): void {
    this.crash *= Math.exp(-dt / 0.18);
    if (this.disposed || this.listener.context.state !== 'running') return;
    this.interval += (clamp(dt, 0.001, 0.1) - this.interval) * 0.2;
    this.send({ type: 'state', state: describeSound(this.simulation, this.interval) });
  }

  override dispose(): void {
    if (this.disposed) return;
    for (const stop of this.unsubscribe) stop();
    this.send({ type: 'stop' });
    this.disposed = true;
    this.node.disconnect();
    for (const source of this.sources) source.disconnect();
    this.removeFromParent();
  }
}

/** Translates the car's physical state into what its parts sound like. */
export function describeSound(simulation: CarSimulation, interval: number): SoundState {
  const { config, drivetrain: d, wheels } = simulation,
    { transmission: t } = config.audio;
  const turns = Math.abs(d.shaftSpeed) / (2 * Math.PI),
    ratio = Math.abs(d.ratio());
  const shaftRate = ratio > 0 ? (turns / ratio) * config.transmission.finalDrive : 0;
  const peak =
    Math.max(...config.engine.torqueCurve.map((p) => p[1])) *
    (1 + (config.engine.turbo.enabled ? config.engine.turbo.torqueGain : 0));
  const grounded = wheels.filter((w) => w.grounded);
  const loose = (w: (typeof wheels)[number]): number => w.surface.looseness;
  return {
    rpm: d.rpm,
    throttle: d.throttle,
    // Starved of fuel, it sputters just like on the limiter.
    cut: d.limiting || !simulation.feeding,
    ignition: d.ignition,
    interval,
    gearMesh: turns * t.inputTeeth,
    finalMesh: shaftRate * t.pinionTeeth,
    shaftRate,
    driveLoad: peak > 0 ? clamp(d.clutchTorque / peak, -1, 1) : 0,
    straightCut: d.gear < 0 ? Math.max(0.8, t.straightCut) : t.straightCut,
    roughness: d.ignition ? clamp01((1 - d.health) * 1.25) : 0,
    grind: d.grinding,
    rattle: d.ignition
      ? (1 - d.clutchEngagement) * (1 - smoothstep(config.engine.idleRpm * 1.2, config.engine.idleRpm * 2.2, d.rpm))
      : 0,
    speed: simulation.body.velocity.length(),
    airSpeed: simulation.air.speed,
    squeal: wheels.map((w) => {
      if (!w.grounded || w.load <= 0) return 0;
      // Needs both a sliding tread and real sliding speed, or parking would squeal.
      const slidingSpeed = w.tire.slidingPower / (w.load * Math.max(0.1, w.groundGrip));
      return (
        smoothstep(0.75, 1.7, w.tire.slip) *
        smoothstep(0.35, 3, slidingSpeed) *
        Math.min(1.2, w.load / w.usualLoad) *
        // Water is a lubricant.
        (1 - 0.85 * w.wet.amount)
      );
    }),
    load: wheels.map((w) => w.load / w.usualLoad),
    thump: wheels.map((w) =>
      w.grounded
        ? Math.max(1 - w.tire.pressure, clamp01(w.tire.flatSpots.depth / 0.004)) * clamp01(w.load / w.usualLoad)
        : 0,
    ),
    wheelRate: wheels.map((w) => Math.abs(w.spin) / (2 * Math.PI)),
    contact: grounded.length / 4,
    looseness: grounded.length ? grounded.reduce((sum, w) => sum + loose(w), 0) / grounded.length : 0,
    wetness: grounded.length
      ? grounded.reduce((sum, w) => sum + (w.surfaceName === 'wet' ? 1 : w.wet.amount * (1 - loose(w))), 0) /
        grounded.length
      : 0,
  };
}
