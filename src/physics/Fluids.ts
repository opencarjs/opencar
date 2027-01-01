import type { CarConfig } from '../config/index.js';
import { type Fluid, fluidNames } from '../state/carState.js';
import type { EventSpine } from '../state/EventSpine.js';
import { clamp01, ease, noise3, smoothstep } from './math.js';
import { loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';

const SAVED = ['levels', 'flow', 'feeding', 'time'] as const;
/** Below this level a pump starts to draw air. */
const LOW = 0.25;

/** How full everything is that can leak. 1 is full, 0 empty. */
export class Fluids {
  readonly levels: Record<Fluid, number> = { coolant: 1, engineOil: 1, transmissionFluid: 1, brakeFluid: 1, fuel: 1 };
  /** Fuel burnt right now, in l/s. Known even while `fuel.consumption` is off. */
  flow = 0;
  /** Whether fuel reaches the engine in this step. */
  feeding = true;
  private time = 0;

  constructor(private readonly events: EventSpine) {}

  save(): SavedFields {
    return saveFields(this, SAVED);
  }

  load(saved: Saved | undefined, where: string): void {
    loadFields(this, SAVED, saved, where);
  }

  /** How well a fluid still does its job, from 1 down to 0. A little can be missing without harm. */
  supply(fluid: Fluid): number {
    return smoothstep(0, LOW, this.levels[fluid]);
  }

  fill(fluid: Fluid): void {
    this.levels[fluid] = 1;
  }

  /**
   * Burns what the engine asked for and watches the tank.
   * @param power of combustion before friction, in W
   * @param pull sideways and lengthwise acceleration of the car, in g
   */
  burn({ fuel }: CarConfig, power: number, pull: number, dt: number): void {
    const { levels } = this;
    const wanted = power / (fuel.energy * fuel.efficiency);
    this.flow += (wanted - this.flow) * ease(dt, 0.15);
    if (fuel.consumption) levels.fuel = Math.max(0, levels.fuel - (wanted * fuel.rate * dt) / fuel.capacity);
    const to = levels.fuel === 0 ? 'empty' : levels.fuel <= fuel.reserve ? 'low' : 'ok';
    this.time += dt;
    // What is left sloshes away from the pump, and comes back in gulps.
    const dry = levels.fuel < fuel.reserve ? 0.5 * clamp01(1.4 * pull - (1.3 * levels.fuel) / fuel.reserve) : 0;
    this.feeding = levels.fuel > 0 && (dry === 0 || noise3(this.time * 7, 0.5, 0.5) > 1.6 * dry - 0.8);
    const from = this.events.state.fuelLevel;
    if (to !== from) this.events.emit('fuelLevel', { from, to });
  }

  step({ mechanicalDamage: { leakRate, rate } }: CarConfig, dt: number): void {
    const { leaks } = this.events.state;
    for (const fluid of fluidNames)
      if (leaks[fluid]) this.levels[fluid] = Math.max(0, this.levels[fluid] - leakRate * rate * dt);
  }
}
