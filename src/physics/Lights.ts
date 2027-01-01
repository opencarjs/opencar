import type { CarConfig } from '../config/index.js';
import { type LampName, lampNames, type Lamps } from '../state/carState.js';
import type { EventSpine } from '../state/EventSpine.js';
import { DEG } from './math.js';
import { loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';

/** What the lamps need to know about the car. */
export interface LightInputs {
  /** Brake pedal, after the pedals were swapped for reversing. */
  readonly brake: number;
  /** Steering wheel, -1 (left) to 1 (right). */
  readonly steer: number;
  /** Turn rate in rad/s, positive to the left. */
  readonly yawRate: number;
  /** Whether a wheel is on wet ground. */
  readonly wet: boolean;
}

/** Seconds the automatic rain light stays on after the last wet ground. */
const RAIN_HOLD = 4;

const SAVED = ['blinkTime', 'turned', 'indicating', 'rainTime', 'sinceWet'] as const;

/** Turns switches, pedals and time into lit lamps. */
export class Lights {
  private blinkTime = 0;
  /** How far the car turned since the indicators were set, in radians to the left. */
  private turned = 0;
  private indicating: string = 'off';
  private rainTime = 0;
  /** A long time, but one that JSON can hold. */
  private sinceWet = 1e6;

  constructor(private readonly spine: EventSpine) {}

  save(): SavedFields {
    return saveFields(this, SAVED);
  }

  load(saved: Saved | undefined, where: string): void {
    loadFields(this, SAVED, saved, where);
  }

  update({ lights: c }: CarConfig, { brake, steer, yawRate, wet }: LightInputs, dt: number): void {
    const { spine } = this;
    if (spine.state.lights.indicators !== this.indicating) {
      this.indicating = spine.state.lights.indicators;
      this.blinkTime = this.turned = 0;
    } else this.blinkTime += dt;
    this.turned += yawRate * dt;
    // Like a real stalk: once the turn is made and the wheel comes back to the middle, it switches itself off.
    const made = this.indicating === 'left' ? this.turned : -this.turned;
    if (c.indicators.selfCancelAngle > 0 && made > c.indicators.selfCancelAngle * DEG && Math.abs(steer) < 0.1)
      spine.send('indicators.cancel');

    const { lights, gear, engine, lamps } = spine.state;
    this.sinceWet = wet ? 0 : this.sinceWet + dt;
    const rain = lights.rainLight === 'on' || (c.rainLight.automatic && this.sinceWet < RAIN_HOLD);
    this.rainTime = rain ? this.rainTime + dt : 0;
    const beam = lights.headlights !== 'off',
      hazard = lights.indicators === 'hazard',
      // Lit first, so that a switch always answers at once.
      blink = ((this.blinkTime * c.indicators.rate) / 60) % 1 < 0.5;
    const next: Record<LampName, boolean> = {
      drl: c.daytimeRunningLights && engine === 'running' && !beam,
      lowBeam: beam,
      highBeam: lights.headlights === 'high',
      frontFog: lights.frontFog === 'on' && beam,
      tail: beam,
      brake: brake > 0.02,
      reverse: gear < 0,
      // A steady lamp next to it, or in the same glass, would hide the flashing.
      rearFog: lights.rearFog === 'on' && beam && !rain,
      rainLight: rain && ((this.rainTime * c.rainLight.rate) / 60) % 1 < 0.5,
      left: (hazard || lights.indicators === 'left') && blink,
      right: (hazard || lights.indicators === 'right') && blink,
    };
    if (lampNames.some((name) => next[name] !== lamps[name])) spine.store.setState({ lamps: next satisfies Lamps });
  }
}
