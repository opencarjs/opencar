import type { CarConfig } from '../config/index.js';
import type { Fluids } from './Fluids.js';
import { clamp01, lerp, sampleCurve, smoothstep } from './math.js';

/**
 * Temperature after `dt` of heating while touching other things. Implicit, so that it stays stable with any
 * conductance, and never passes the temperature it is heading for.
 * @param power heat put in, in W
 * @param conductance to everything it touches together, in W/K
 * @param inflow sum of each conductance times the temperature on its other side, in W
 */
export function exchangeHeat(
  temperature: number,
  heatCapacity: number,
  power: number,
  conductance: number,
  inflow: number,
  dt: number,
): number {
  const k = dt / heatCapacity;
  return (temperature + k * (power + inflow)) / (1 + k * conductance);
}

/** Heat of the engine, its coolant and the gearbox fluid, and what it does to them. Temperatures are in degC. */
export class PowertrainHeat {
  /** Metal and oil of the engine. */
  engine = 0;
  coolant = 0;
  /** Fluid and housing of the gearbox. */
  transmission = 0;
  /** Share of the engine's torque left by the temperature of its coolant. */
  torque = 1;
  /** Share of the gearbox's efficiency left by the temperature of its fluid. */
  efficiency = 1;

  constructor(
    private config: CarConfig,
    private readonly fluids: Fluids,
  ) {
    this.reset();
  }

  configure(config: CarConfig): void {
    this.config = config;
    this.updateEffects();
  }

  reset(): void {
    this.engine = this.coolant = this.config.engine.thermal.initialTemperature;
    this.transmission = this.config.transmission.thermal.initialTemperature;
    this.updateEffects();
  }

  /** Takes away heat above what a fresh car has. */
  cool(): void {
    const { engine: e, transmission: t } = this.config;
    this.engine = Math.min(this.engine, e.thermal.initialTemperature);
    this.coolant = Math.min(this.coolant, e.thermal.initialTemperature);
    this.transmission = Math.min(this.transmission, t.thermal.initialTemperature);
    this.updateEffects();
  }

  /** Fills up with coolant as cold as the air. */
  addCoolant(air: number): void {
    this.coolant = lerp(air, this.coolant, this.fluids.levels.coolant);
    this.fluids.fill('coolant');
    this.updateEffects();
  }

  /**
   * @param engineEnergy heat left in the engine during this step, in J
   * @param gearEnergy heat left in the gearbox during this step, in J
   * @param speed of the air past the car, in m/s
   */
  step(engineEnergy: number, gearEnergy: number, air: number, speed: number, dt: number): void {
    const { thermal: e } = this.config.engine,
      { thermal: t } = this.config.transmission;
    const wet = this.fluids.supply('coolant');
    const exchange = t.enabled ? t.coolantContact * wet : 0;
    if (e.enabled) {
      const { radiator: r } = e;
      const radiator =
        wet * smoothstep(r.opens, r.fullyOpen, this.coolant) * (r.coolingAtRest + r.coolingPerSpeed * speed);
      // What is left is mostly steam. It follows the engine, but carries little away.
      const contact = e.coolantContact * Math.max(0.01, wet);
      this.engine = exchangeHeat(
        this.engine,
        e.heatCapacity,
        engineEnergy / dt,
        contact + e.airContact,
        contact * this.coolant + e.airContact * air,
        dt,
      );
      this.coolant = exchangeHeat(
        this.coolant,
        e.coolantHeatCapacity * Math.max(0.05, this.fluids.levels.coolant),
        0,
        contact + radiator + exchange,
        contact * this.engine + radiator * air + exchange * this.transmission,
        dt,
      );
    }
    if (t.enabled) {
      const cooling = t.coolingAtRest + t.coolingPerSpeed * speed;
      this.transmission = exchangeHeat(
        this.transmission,
        t.heatCapacity,
        gearEnergy / dt,
        exchange + cooling,
        exchange * this.coolant + cooling * air,
        dt,
      );
    }
    this.updateEffects();
  }

  private updateEffects(): void {
    const { thermal: e } = this.config.engine,
      { thermal: t, damage } = this.config.transmission;
    // Without coolant to go by, what counts is the metal itself.
    const hottest = lerp(this.engine, this.coolant, this.fluids.supply('coolant'));
    this.torque = e.enabled ? Math.max(0, sampleCurve(e.torque, hottest)) : 1;
    this.efficiency =
      (t.enabled ? clamp01(sampleCurve(t.efficiency, this.transmission)) : 1) *
      lerp(damage.dryEfficiency, 1, this.fluids.supply('transmissionFluid'));
  }
}
