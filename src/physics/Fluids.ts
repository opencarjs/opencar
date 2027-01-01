import type { CarConfig } from '../config/index.js';
import { type Fluid, fluidNames } from '../state/carState.js';
import type { EventSpine } from '../state/EventSpine.js';
import { smoothstep } from './math.js';

/** Below this level a pump starts to draw air. */
const LOW = 0.25;

/** How full everything is that can leak. 1 is full, 0 empty. */
export class Fluids {
  readonly levels: Record<Fluid, number> = { coolant: 1, engineOil: 1, transmissionFluid: 1, brakeFluid: 1 };

  constructor(private readonly events: EventSpine) {}

  /** How well a fluid still does its job, from 1 down to 0. A little can be missing without harm. */
  supply(fluid: Fluid): number {
    return smoothstep(0, LOW, this.levels[fluid]);
  }

  fill(fluid: Fluid): void {
    this.levels[fluid] = 1;
  }

  step({ mechanicalDamage: { leakRate, rate } }: CarConfig, dt: number): void {
    const { leaks } = this.events.state;
    for (const fluid of fluidNames)
      if (leaks[fluid]) this.levels[fluid] = Math.max(0, this.levels[fluid] - leakRate * rate * dt);
  }
}
