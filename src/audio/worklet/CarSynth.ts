import { ENGINE_RATE, FiringOrder } from '../FiringOrder.js';
import type { SoundLevels, SoundMessage, SoundState } from '../protocol.js';
import { Burst, Ear, Noise, OnePole, Resonator, Smooth } from './dsp.js';

const TAU = Math.PI * 2;
const WELL = [1, 0] as const;
/** Without news from the game for this long, the sound fades out: the tab is hidden or the game paused. */
const PATIENCE = 0.35;

/** Everything the car sounds like. Free of browser APIs, so it also renders offline. */
export class CarSynth {
  private engine: FiringOrder | null = null;
  private state: SoundState = {
    rpm: 0,
    throttle: 0,
    cut: false,
    ignition: false,
    interval: 1 / 60,
    gearMesh: 0,
    finalMesh: 0,
    shaftRate: 0,
    driveLoad: 0,
    straightCut: 0,
    roughness: 0,
    grind: 0,
    rattle: 0,
    speed: 0,
    airSpeed: 0,
    squeal: [0, 0, 0, 0],
    load: [1, 1, 1, 1],
    thump: [0, 0, 0, 0],
    wheelRate: [0, 0, 0, 0],
    contact: 1,
    looseness: 0,
    wetness: 0,
  };
  private levels: SoundLevels = {
    engine: 1,
    whine: 1,
    shift: 1,
    rattle: 1,
    squeal: 1,
    squealPitch: 720,
    roll: 1,
    wind: 1,
    impact: 1,
    indicator: 1,
  };
  private silence = Infinity;
  private readonly presence: Smooth;
  private readonly noise = new Noise(0x1f123bb5);
  private readonly ear: Ear;

  private readonly gearMesh: Smooth;
  private readonly finalMesh: Smooth;
  private readonly load: Smooth;
  private readonly speed: Smooth;
  private readonly airSpeed: Smooth;
  private readonly looseness: Smooth;
  private readonly contact: Smooth;
  private readonly wetness: Smooth;
  private readonly splash: OnePole;
  private gearPhase = 0;
  private finalPhase = 0;
  private shaftPhase = 0;
  private lash = 0;
  private lastLoad = 0;

  private readonly clunk: Burst;
  private readonly clunkModes: readonly Resonator[];
  private readonly knock: Burst;
  private readonly knockMode: Resonator;
  private readonly missing: Smooth;
  private crank = 0;
  private readonly grind: Burst;
  private readonly grindModes: readonly [Resonator, Resonator];
  private readonly grindLevel: Smooth;
  private readonly rattleMode: Resonator;
  private readonly rattle: Burst;

  private readonly squeals: readonly { amount: Smooth; phase: number; drift: OnePole }[];
  private readonly scrub: Resonator;
  private readonly rollLow: OnePole;
  private readonly rollLower: OnePole;
  private readonly stones: Resonator;
  private readonly stone: Burst;
  private readonly windLow: OnePole;
  private readonly windHigh: OnePole;
  private readonly gust: OnePole;

  private readonly thump: Burst;
  private readonly crunch: Burst;
  private readonly tinkle: Burst;
  private readonly panel: readonly Resonator[];
  private readonly glass: Resonator;
  private thumpPhase = 0;
  private readonly slaps: readonly { readonly hit: Burst; readonly body: Resonator; phase: number }[];
  private readonly bang: Burst;
  private readonly hiss: Burst;
  private readonly bangLow: OnePole;
  private readonly relay: Burst;
  private readonly relayModes: readonly [Resonator, Resonator];

  constructor(private readonly rate: number) {
    const smooth = (seconds: number): Smooth => new Smooth(seconds, rate);
    this.presence = smooth(0.06);
    this.ear = new Ear(ENGINE_RATE / rate);
    this.gearMesh = smooth(0.025);
    this.finalMesh = smooth(0.025);
    this.load = smooth(0.03);
    this.speed = smooth(0.08);
    this.airSpeed = smooth(0.15);
    this.looseness = smooth(0.08);
    this.contact = smooth(0.02);
    this.wetness = smooth(0.15);
    this.splash = new OnePole(1500, rate);
    this.clunk = new Burst(0.018, rate);
    this.clunkModes = (
      [
        [165, 7],
        [410, 11],
        [980, 14],
        [2150, 12],
      ] as const
    ).map(([f, q]) => new Resonator(f, q, rate));
    this.knock = new Burst(0.004, rate);
    this.knockMode = new Resonator(430, 7, rate);
    this.missing = smooth(0.006);
    this.grind = new Burst(0.003, rate);
    this.grindModes = [new Resonator(690, 2.5, rate), new Resonator(2300, 3, rate)];
    this.grindLevel = smooth(0.02);
    this.rattle = new Burst(0.0014, rate);
    this.rattleMode = new Resonator(1450, 5, rate);
    this.squeals = [0, 1, 2, 3].map(() => ({ amount: smooth(0.05), phase: 0, drift: new OnePole(9, rate) }));
    this.scrub = new Resonator(950, 0.8, rate);
    this.rollLow = new OnePole(400, rate);
    this.rollLower = new OnePole(90, rate);
    this.stone = new Burst(0.0008, rate);
    this.stones = new Resonator(2100, 1.6, rate);
    this.windLow = new OnePole(600, rate);
    this.windHigh = new OnePole(140, rate);
    this.gust = new OnePole(1.2, rate);
    this.thump = new Burst(0.085, rate);
    this.crunch = new Burst(0.11, rate);
    this.tinkle = new Burst(0.35, rate);
    this.panel = (
      [
        [235, 9],
        [395, 12],
        [690, 14],
        [1180, 15],
        [1930, 12],
        [3100, 9],
      ] as const
    ).map(([f, q]) => new Resonator(f, q, rate));
    this.glass = new Resonator(5200, 6, rate);
    this.slaps = [0, 1, 2, 3].map((i) => ({
      hit: new Burst(0.007, rate),
      body: new Resonator(68 + 5 * i, 2.2, rate),
      phase: 0,
    }));
    this.bang = new Burst(0.045, rate);
    this.hiss = new Burst(0.28, rate);
    this.bangLow = new OnePole(900, rate);
    this.relay = new Burst(0.0011, rate);
    this.relayModes = [new Resonator(1750, 9, rate), new Resonator(3900, 12, rate)];
  }

  receive(message: SoundMessage): void {
    switch (message.type) {
      case 'state': {
        const s = (this.state = message.state);
        this.silence = 0;
        this.engine?.hold(s.rpm, s.throttle, s.cut, s.ignition, Math.min(0.1, Math.max(0.004, s.interval * 1.25)));
        return;
      }
      case 'levels':
        this.levels = message.levels;
        return;
      case 'engine': {
        const engine = new FiringOrder(
          message.program instanceof ArrayBuffer ? new WebAssembly.Module(message.program) : message.program,
        );
        engine.restore(message.snapshot);
        this.engine = engine;
        return;
      }
      case 'shift':
        this.clunk.hit(message.strength);
        this.engine?.click(9 * message.strength);
        return;
      case 'impact': {
        const s = message.strength;
        this.thump.hit(s);
        this.thumpPhase = 0;
        this.crunch.hit(s);
        if (s > 0.45) this.tinkle.hit((s - 0.45) * 1.4);
        return;
      }
      case 'kerb':
        this.slaps[message.wheel]?.hit.hit(2.5 * message.strength);
        return;
      case 'glass':
        this.tinkle.hit(message.strength);
        return;
      case 'blowout':
        this.bang.hit(1);
        this.hiss.hit(1);
        return;
      case 'tick':
        // It falls back a little softer than it pulls in.
        this.relay.hit(message.on ? 1 : 0.7);
        return;
      case 'stop':
        this.silence = Infinity;
    }
  }

  /** Fills stereo engine, mono transmission and mono road buffers of equal length. */
  process(engineLeft: Float32Array, engineRight: Float32Array, transmission: Float32Array, road: Float32Array): void {
    const frames = engineLeft.length;
    this.silence += frames / this.rate;
    this.presence.target = this.silence < PATIENCE ? 1 : 0;
    if (this.silence > PATIENCE + 1) {
      for (const buffer of [engineLeft, engineRight, transmission, road]) buffer.fill(0);
      return;
    }
    if (this.engine) this.ear.read(this.engine, engineLeft, engineRight);
    const s = this.state;
    this.gearMesh.target = s.gearMesh;
    this.finalMesh.target = s.finalMesh;
    this.load.target = s.driveLoad;
    this.speed.target = s.speed;
    this.airSpeed.target = s.airSpeed;
    this.looseness.target = s.looseness;
    this.contact.target = s.contact;
    this.wetness.target = s.wetness;
    this.tuneRoad();
    for (let i = 0; i < frames; i++) {
      const presence = this.presence.next(),
        gain = presence * this.levels.engine;
      const [beat, knock] = this.wornEngine();
      engineLeft[i] = (engineLeft[i]! * beat + knock) * gain;
      engineRight[i] = (engineRight[i]! * beat + knock) * gain;
      transmission[i] = this.gears() * presence;
      road[i] = (this.road() + this.crash() + this.tires() + this.indicator()) * presence;
    }
  }

  /** A damaged engine: how much of each beat is left, and the knock of a loose bearing. */
  private wornEngine(): readonly [beat: number, knock: number] {
    const { roughness, rpm, ignition } = this.state;
    if (roughness === 0 || !ignition) return WELL;
    // Twice per turn of the crank a cylinder may miss its turn.
    this.crank += (rpm / 60 / this.rate) * 2;
    if (this.crank >= 1) {
      this.crank %= 1;
      this.missing.target = this.noise.unit() < roughness * 0.4 ? 0.75 : 0;
      this.knock.hit(roughness * (0.6 + 0.4 * this.noise.unit()));
    }
    const hit = this.knock.next();
    return [1 - this.missing.next(), this.knockMode.run(hit * this.noise.next()) * 0.8];
  }

  private gears(): number {
    const { rate, levels, state: s, noise } = this;
    const load = this.load.next(),
      pull = Math.min(1, Math.abs(load)),
      gearHz = this.gearMesh.next(),
      finalHz = this.finalMesh.next();
    this.gearPhase = (this.gearPhase + gearHz / rate) % 1;
    this.finalPhase = (this.finalPhase + finalHz / rate) % 1;
    this.shaftPhase = (this.shaftPhase + s.shaftRate / rate) % 1;

    // Torque swinging from drive to overrun takes up the backlash with a knock.
    if (load * this.lastLoad < 0 && Math.abs(load - this.lash) > 0.12) {
      this.clunk.hit(Math.min(0.35, Math.abs(load - this.lash)) * 0.6);
      this.lash = load;
    }
    if (load !== 0) this.lastLoad = load;

    // Straight-cut teeth meet all at once, so they are louder and richer in harmonics than helical ones.
    const cut = s.straightCut,
      g = TAU * this.gearPhase,
      f = TAU * this.finalPhase;
    const fade = (hz: number): number => Math.min(1, hz / 180) * (1 / (1 + (hz / 5200) ** 2));
    const wobble = 1 + 0.16 * Math.sin(TAU * this.shaftPhase);
    const gear = (Math.sin(g) + cut * (0.55 * Math.sin(2 * g + 0.4) + 0.3 * Math.sin(3 * g + 1.1))) * fade(gearHz);
    const final = (Math.sin(f) + (0.2 + 0.3 * cut) * Math.sin(2 * f + 0.7)) * fade(finalHz);
    const whine =
      (gear * (0.035 + 0.2 * cut) + final * (0.028 + 0.05 * cut)) * (0.22 + 0.78 * pull) * wobble * levels.whine;

    if (s.rattle > 0 && noise.unit() < ((s.rpm / 60) * 6) / rate) this.rattle.hit(0.4 + 0.6 * noise.unit());
    const rattle = this.rattleMode.run(this.rattle.next() * noise.next()) * s.rattle * 0.5 * levels.rattle;

    // Teeth that hit each other instead of meeting, faster the faster the gears turn.
    this.grindLevel.target = s.grind;
    const grinding = this.grindLevel.next();
    if (grinding > 0.001 && noise.unit() < (60 + (s.rpm / 60) * 9) / rate) this.grind.hit(0.5 + 0.5 * noise.unit());
    const teeth = this.grind.next() * noise.next(),
      grind =
        grinding > 0.001
          ? (this.grindModes[0].run(teeth) * 1.1 + this.grindModes[1].run(teeth) * 0.7) * grinding * levels.shift
          : 0;

    const hit = this.clunk.next() * (0.6 + 0.8 * noise.next());
    const [low, mid, high, top] = this.clunkModes as readonly [Resonator, Resonator, Resonator, Resonator];
    const clunk = (low.run(hit) * 3.2 + mid.run(hit) * 2 + high.run(hit) * 1.1 + top.run(hit) * 0.5) * levels.shift;
    return whine + rattle + clunk + grind;
  }

  /** Filter settings that only need to follow the car once per block. */
  private tuneRoad(): void {
    const v = this.speed.value;
    this.rollLow.tune(180 + 16 * v, this.rate);
    this.windLow.tune(250 + 14 * this.airSpeed.value, this.rate);
  }

  private road(): number {
    const { noise, levels, rate } = this,
      loads = this.state.load,
      squeals = this.state.squeal;
    const v = this.speed.next(),
      past = this.airSpeed.next(),
      loose = this.looseness.next(),
      contact = this.contact.next(),
      wet = this.wetness.next();

    let squeal = 0,
      rub = 0;
    for (let i = 0; i < 4; i++) {
      const q = this.squeals[i]!;
      q.amount.target = squeals[i]!;
      const amount = q.amount.next(),
        drift = q.drift.low(noise.next());
      if (amount < 1e-4) continue;
      rub += amount;
      // Stick-slip of the tread: the pitch sinks under load and wanders as the blocks let go.
      const pitch = levels.squealPitch * (1.16 - 0.16 * Math.min(2, loads[i]!)) * (1 + 0.035 * (i - 1.5) + 2.2 * drift);
      q.phase = (q.phase + pitch / rate) % 1;
      const p = TAU * q.phase;
      squeal += amount * amount * (Math.sin(p + 0.9 * Math.sin(p)) + 0.3 * Math.sin(2 * p)) * (0.8 + 5 * drift);
    }
    const rubbing = this.scrub.run(noise.next()) * rub * 0.16;
    const pavement = (squeal * 0.085 * (1 - loose) + rubbing * (0.5 + loose)) * levels.squeal;

    const raw = noise.next();
    const rumble = this.rollLow.low(raw) - 0.6 * this.rollLower.low(raw);
    const pace = Math.min(1.4, v / 45);
    if (noise.unit() < (loose * v * 22) / rate) this.stone.hit(0.3 + 0.7 * noise.unit());
    const gravel = this.stones.run(this.stone.next() * noise.next()) * 0.55 * Math.min(1, v / 8);
    const roll = (rumble * pace * (0.5 + 1.5 * loose) + gravel) * contact * levels.roll;

    const air = noise.next(),
      body = this.windLow.low(air);
    const gust = 1 + 9 * this.gust.low(noise.next());
    const wind = (body - this.windHigh.low(body)) * (past / 55) ** 2 * gust * 0.8 * levels.wind;
    // Water thrown up by the tread: a bright hiss that grows with speed.
    const hiss =
      wet > 1e-4 ? (raw - this.splash.low(raw)) * wet * Math.min(1.3, v / 32) ** 1.5 * contact * 0.13 * levels.roll : 0;
    return pavement + roll + wind + hiss;
  }

  /** Tires that burst or are no longer round. */
  private tires(): number {
    const { noise, levels, rate } = this,
      { thump, wheelRate } = this.state;
    let out = 0;
    for (let i = 0; i < 4; i++) {
      const slap = this.slaps[i]!;
      const turn = slap.phase + wheelRate[i]! / rate;
      slap.phase = turn % 1;
      // Slow wheels lay the flat spot down gently.
      if (turn >= 1 && thump[i]! > 0) slap.hit.hit(thump[i]! * Math.min(1, wheelRate[i]! / 7));
      const hit = slap.hit.next();
      out += slap.body.run(hit > 1e-5 ? hit * (1 + 0.5 * noise.next()) : 0) * 0.85;
    }
    const bang = this.bang.next(),
      hiss = this.hiss.next();
    if (bang + hiss > 1e-5) {
      const air = noise.next();
      out += Math.tanh((this.bangLow.low(air) * 9 + air) * bang) * 0.85 + air * hiss * 0.16;
    }
    return out * levels.roll;
  }

  private indicator(): number {
    const hit = this.relay.next(),
      [low, high] = this.relayModes;
    return (low.run(hit) + high.run(hit) * 0.6) * 2.2 * this.levels.indicator;
  }

  private crash(): number {
    const { noise, levels, rate } = this;
    const t = this.thump.next(),
      c = this.crunch.next(),
      g = this.tinkle.next();
    if (t + c + g < 1e-5) return 0;
    this.thumpPhase = (this.thumpPhase + (42 + 45 * t) / rate) % 1;
    const tearing = c * noise.next() * (noise.unit() < 0.3 ? 2.2 : 0.5);
    let metal = 0.25 * tearing;
    for (const mode of this.panel) metal += mode.run(tearing) * 0.9;
    const shards = this.glass.run(noise.unit() < 0.012 ? g * 9 * noise.next() : 0);
    return Math.tanh((Math.sin(TAU * this.thumpPhase) * t * 1.1 + metal * 1.3 + shards) * 0.9) * levels.impact;
  }
}
