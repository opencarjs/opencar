import type { CarConfig } from '../config/index.js';
import { clamp01, sampleCurve, smoothstep } from './math.js';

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

  constructor(private config: CarConfig) {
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

  /**
   * @param engineEnergy heat left in the engine during this step, in J
   * @param gearEnergy heat left in the gearbox during this step, in J
   * @param speed of the air past the car, in m/s
   */
  step(engineEnergy: number, gearEnergy: number, air: number, speed: number, dt: number): void {
    const { thermal: e } = this.config.engine,
      { thermal: t } = this.config.transmission;
    const exchange = t.enabled ? t.coolantContact : 0;
    if (e.enabled) {
      const { radiator: r } = e;
      const radiator = smoothstep(r.opens, r.fullyOpen, this.coolant) * (r.coolingAtRest + r.coolingPerSpeed * speed);
      this.engine = exchangeHeat(
        this.engine,
        e.heatCapacity,
        engineEnergy / dt,
        e.coolantContact + e.airContact,
        e.coolantContact * this.coolant + e.airContact * air,
        dt,
      );
      this.coolant = exchangeHeat(
        this.coolant,
        e.coolantHeatCapacity,
        0,
        e.coolantContact + radiator + exchange,
        e.coolantContact * this.engine + radiator * air + exchange * this.transmission,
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
      { thermal: t } = this.config.transmission;
    this.torque = e.enabled ? Math.max(0, sampleCurve(e.torque, this.coolant)) : 1;
    this.efficiency = t.enabled ? clamp01(sampleCurve(t.efficiency, this.transmission)) : 1;
  }
}
