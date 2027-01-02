import type { SurfaceConfig, TireConfig } from '../config/index.js';
import { noCoat } from './Coat.js';
import { FlatSpots } from './FlatSpots.js';
import { clamp, clamp01, DEG, lerp, sampleCurve, smoothstep } from './math.js';
import { noWater, type Wetness } from './Rain.js';
import { asFields, loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';

const SAVED = [
  'stretchX',
  'stretchY',
  'forceX',
  'forceY',
  'slipRatio',
  'slipAngle',
  'slip',
  'slidingPower',
  'aligningTorque',
  'temperature',
  'tread',
  'damage',
  'pressure',
  'shredded',
  'bare',
  'pressed',
  'coat',
] as const;
const DRY: Readonly<Wetness> = noWater();
/** Combined slip, in multiples of peak slip, beyond which the contact patch stops winding up. */
const MAX_SLIP = 6;

/**
 * Combined-slip tire. Slip builds through a brush-like deflection of the carcass, so the
 * same equations hold the car still on a slope and carry it at speed. Force follows a
 * Pacejka curve fitted to the configured peak slip and sliding grip.
 */
export class Tire {
  private shape = 0;
  private stiffness = 0;
  private peakSlope = 0;
  private tanPeakAngle = 0;
  private stretchX = 0;
  private stretchY = 0;

  /** Forward and leftward force on the car, in N. */
  forceX = 0;
  forceY = 0;
  /** Slip ratio, positive when the tire spins faster than the road. */
  slipRatio = 0;
  /** Slip angle in radians, positive when the contact patch moves to the left. */
  slipAngle = 0;
  /** Combined slip. Grip peaks at 1; above it the tire slides. */
  slip = 0;
  /** Power turned into heat by sliding, in W. */
  slidingPower = 0;
  /** Self-aligning torque in N*m. */
  aligningTorque = 0;
  temperature = 0;
  /** How worn the tread is on its inner edge, in the middle and on its outer edge. 0 is new, 1 worn through. */
  readonly tread: [inner: number, middle: number, outer: number] = [0, 0, 0];
  /** Which edge is pressed down most right now: -1 is the inner one, 0 neither, 1 the outer one. */
  pressed = 0;
  /** Harm from heat and hits, from 0 to 1. At 1 the tire bursts. */
  damage = 0;
  /** Air left, from 1 down to 0 after a blowout. */
  pressure = 1;
  /** How far a burst tire has come off the wheel, from 0 (all there) to 1 (gone). */
  shredded = 0;
  /** How much of the height of the tire is missing, because the wheel stands on its rim: 0 or 1, and in between for a moment. */
  bare = 0;
  /** Dirt or snow in its tread. */
  readonly coat = noCoat();
  readonly flatSpots = new FlatSpots(() => this.config.radius);

  /** Wear of the whole tread, from 0 (new) to 1 (worn through). Setting it wears the tread evenly. */
  get wear(): number {
    return (this.tread[0] + this.tread[1] + this.tread[2]) / 3;
  }
  set wear(wear: number) {
    this.tread.fill(wear);
  }
  /** Wear of the tread that carries the car right now. In corners that is mostly the outer edge. */
  get wearUnderLoad(): number {
    const [inner, middle, outer] = this.tread,
      { pressed } = this;
    return (inner * (1 - pressed) + middle + outer * (1 + pressed)) / 3;
  }
  /** Share of the grip left by the tread. Each strip of it grips by itself, and the one pressed down most counts most. */
  private treadGrip(baldLoss: number): number {
    const [inner, middle, outer] = this.tread,
      { pressed } = this,
      { grip, baldAt } = this.config.wear;
    if (inner + middle + outer === 0) return grip[0]![1];
    const of = (wear: number): number => sampleCurve(grip, wear) * (1 - baldLoss * clamp01(wear / baldAt) ** 2);
    return (of(inner) * (1 - pressed) + of(middle) + of(outer) * (1 + pressed)) / 3;
  }
  /** Wear where the tread is thinnest. */
  get deepestWear(): number {
    const [inner, middle, outer] = this.tread;
    return Math.max(inner, middle, outer);
  }

  /** Share of the grip left by what remains on the wheel. */
  private get wholeness(): number {
    if (this.pressure === 1 && this.bare === 0) return 1;
    const { grip, rimGrip } = this.config.blowout;
    return lerp(lerp(grip, 1, this.pressure), rimGrip, this.bare);
  }

  constructor(private config: TireConfig) {
    this.temperature = config.thermal.initialTemperature;
    this.configure(config);
  }

  configure(config: TireConfig): void {
    this.config = config;
    // sin(C * atan(...)) tends to sin(C * pi/2), which fixes C; the peak position then fixes B.
    this.shape = 2 - (2 / Math.PI) * Math.asin(config.slidingGrip);
    const target = Math.tan(Math.PI / (2 * this.shape)),
      e = config.curvature;
    let lo = 0,
      hi = 1;
    const reached = (x: number): boolean => x - e * (x - Math.atan(x)) >= target;
    while (!reached(hi)) hi *= 2;
    for (let i = 0; i < 50; i++) {
      const middle = (lo + hi) / 2;
      if (reached(middle)) hi = middle;
      else lo = middle;
    }
    this.stiffness = hi;
    this.peakSlope = this.shape * this.stiffness;
    this.tanPeakAngle = Math.tan(config.peakSlipAngle * DEG);
  }

  /** A new tire of the same make. Air comes back over the next moments, or the car would jump. */
  repair(): void {
    this.wear = this.damage = this.shredded = 0;
    this.temperature = this.config.thermal.initialTemperature;
    this.flatSpots.reset();
    Object.assign(this.coat, noCoat());
  }

  reset(): void {
    this.release();
    this.repair();
    this.pressure = 1;
    this.bare = 0;
  }

  /** The tire left the ground. */
  release(): void {
    this.stretchX = this.stretchY = this.forceX = this.forceY = 0;
    this.slipRatio = this.slipAngle = this.slip = this.slidingPower = this.aligningTorque = this.pressed = 0;
  }

  /**
   * @param vx road speed along the tire's heading
   * @param vy road speed to the tire's left
   * @param vs tread speed minus road speed, along the heading
   * @param lean sine of the tire's lean to the right of the road normal
   * @param flat depth of the flat spot on the road right now, in metres
   * @param wet what water on the road does to it
   */
  update(
    load: number,
    vx: number,
    vy: number,
    vs: number,
    lean: number,
    flat: number,
    surface: SurfaceConfig,
    dt: number,
    wet: Readonly<Wetness> = DRY,
  ): void {
    if (load <= 0) return this.release();
    const c = this.config,
      rolling = Math.abs(vx);
    const lengthX = c.longitudinalRelaxation,
      lengthY = c.lateralRelaxation;
    this.stretchX = (this.stretchX + dt * vs) / (1 + (dt * rolling) / lengthX);
    this.stretchY = (this.stretchY + dt * vy) / (1 + (dt * rolling) / lengthY);

    // A heavily loaded tire needs more slip for its grip, so its cornering stiffness grows more slowly than the load.
    const tanPeakAngle = this.tanPeakAngle * Math.max(0.2, load / c.nominalLoad) ** 0.25;
    const camberSlip = c.camberThrust * lean;
    let sx = this.stretchX / (lengthX * c.peakSlipRatio);
    let sy = this.stretchY / (lengthY * tanPeakAngle);
    const wound = Math.hypot(sx, sy);
    if (wound > MAX_SLIP) {
      const k = MAX_SLIP / wound;
      this.stretchX *= k;
      this.stretchY *= k;
      sx *= k;
      sy *= k;
    }
    this.slipRatio = this.stretchX / lengthX;
    this.slipAngle = Math.atan(this.stretchY / lengthY);
    sy += camberSlip / tanPeakAngle;
    const s = Math.hypot(sx, sy);
    this.slip = s;

    const slidingSpeed = Math.hypot(vs, vy) * smoothstep(0.7, 1.5, s);
    const grip =
      (surface.grip *
        wet.grip *
        this.wholeness *
        this.coat.grip *
        (1 - c.flatSpots.gripLoss * clamp01(flat / c.blowout.flatSpotDepth)) *
        clamp(1 - c.loadSensitivity * (load / c.nominalLoad - 1), 0.3, 1.5) *
        (c.thermal.enabled ? sampleCurve(c.thermal.grip, this.temperature) : 1) *
        this.treadGrip(Math.max(surface.baldLoss, wet.baldLoss))) /
      (1 + c.slidingSpeedFalloff * slidingSpeed);
    const limitX = load * grip * c.longitudinalGrip,
      limitY = load * grip * c.lateralGrip;

    const x = this.stiffness * s;
    const normalized = Math.sin(this.shape * Math.atan(x - c.curvature * (x - Math.atan(x))));
    // As s tends to 0, normalized / s tends to the slope at the origin.
    const perSlip = s > 1e-6 ? normalized / s : this.peakSlope;
    let fx = limitX * perSlip * sx,
      fy = -limitY * perSlip * sy;

    // The carcass spring has no damping of its own at a standstill, so add some there.
    const slow = clamp01(1 - rolling / 4);
    if (slow > 0) {
      const wheelMass = c.inertia / (c.radius * c.radius);
      fx += slow * vs * 1.2 * Math.sqrt(((limitX * this.peakSlope) / (lengthX * c.peakSlipRatio)) * wheelMass);
      fy -= slow * vy * 0.5 * Math.sqrt(((limitY * this.peakSlope) / (lengthY * tanPeakAngle)) * (load / 9.81));
      const over = Math.hypot(fx / (limitX || 1), fy / (limitY || 1));
      if (over > 1) {
        fx /= over;
        fy /= over;
      }
    }
    this.forceX = fx;
    this.forceY = fy;
    this.slidingPower = Math.abs(fx * vs) + Math.abs(fy * vy);
    // The pneumatic trail shrinks as the patch starts to slide, which is what makes steering go light.
    this.aligningTorque = -fy * c.width * 0.16 * clamp(1 - s / 1.4, -0.1, 1);
  }

  save(): SavedFields {
    return { ...saveFields(this, SAVED), flatSpots: this.flatSpots.save() };
  }

  load(saved: Saved | undefined, where: string): void {
    loadFields(this, SAVED, saved, where);
    this.flatSpots.load(asFields(saved, where)['flatSpots'], `${where}.flatSpots`);
  }

  /** Advances the temperature using power averaged over the step. `wet` is from 0 (dry) to 1. */
  updateCondition(
    slidingPower: number,
    load: number,
    speed: number,
    air: number,
    road: number,
    dt: number,
    wet = 0,
  ): void {
    const { thermal: t, rollingResistance, nominalLoad } = this.config;
    if (t.enabled) {
      const heating = t.slipHeating * slidingPower + rollingResistance * load * speed;
      const toAir = t.coolingAtRest + t.coolingPerSpeed * speed,
        // Water takes far more heat with it than the road does.
        toRoad = t.roadContact * (1 + 5 * wet) * Math.min(2, load / nominalLoad);
      // Implicit in temperature, so extreme cooling settings stay stable.
      this.temperature =
        (this.temperature + (dt / t.heatCapacity) * (heating + toAir * air + toRoad * road)) /
        (1 + (dt * (toAir + toRoad)) / t.heatCapacity);
    }
  }

  /**
   * Rubs tread off.
   * @param energy of sliding, in J
   * @param outward where the tire is pressed down most: -1 is its inner edge, 0 all of it, 1 its outer edge
   */
  scrub(energy: number, outward: number): void {
    const lost = (energy * this.config.wear.rate) / 1e6;
    for (let i = 0; i < 3; i++) this.tread[i] = clamp01(this.tread[i]! + lost * (1 + (i - 1) * outward));
  }
}
