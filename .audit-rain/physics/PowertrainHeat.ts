import type { CarConfig, DifferentialConfig } from '../config/index.js';
import type { Differential } from '../state/carState.js';
import type { Fluids } from './Fluids.js';
import { clamp01, lerp, sampleCurve, smoothstep } from './math.js';
import { loadFields, type Saved, type SavedFields, saveFields } from './snapshot.js';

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

const SAVED = ['engine', 'coolant', 'transmission', 'clutch', 'differentials'] as const;
const housingsOf = ({ drivetrain: d }: CarConfig): readonly (readonly [Differential, DifferentialConfig])[] => [
  ['front', d.frontDifferential],
  ['center', d.centerDifferential],
  ['rear', d.rearDifferential],
];

/** Heat of the engine, its coolant and the gearbox fluid, and what it does to them. Temperatures are in degC. */
export class PowertrainHeat {
  /** Metal and oil of the engine. */
  engine = 0;
  coolant = 0;
  /** Fluid and housing of the gearbox. */
  transmission = 0;
  /** Disc, pressure plate and flywheel. */
  clutch = 0;
  readonly differentials: Record<Differential, number> = { front: 0, center: 0, rear: 0 };
  /** Share of the clutch's torque left by its temperature. */
  clutchFriction = 1;
  /** Share of each differential's locking left by its temperature. */
  readonly locking: Record<Differential, number> = { front: 1, center: 1, rear: 1 };
  /** Share of the engine's torque left by the temperature of its coolant. */
  torque = 1;
  /** Share of the gearbox's efficiency left by the temperature of its fluid. */
  efficiency = 1;

  private housings: readonly (readonly [Differential, DifferentialConfig])[];

  constructor(
    private config: CarConfig,
    private readonly fluids: Fluids,
  ) {
    this.housings = housingsOf(config);
    this.reset();
  }

  configure(config: CarConfig): void {
    this.config = config;
    this.housings = housingsOf(config);
    this.updateEffects();
  }

  reset(): void {
    this.engine = this.coolant = this.config.engine.thermal.initialTemperature;
    this.transmission = this.config.transmission.thermal.initialTemperature;
    this.clutch = this.config.transmission.clutch.thermal.initialTemperature;
    for (const [d, c] of this.housings) this.differentials[d] = c.thermal.initialTemperature;
    this.updateEffects();
  }

  save(): SavedFields {
    return saveFields(this, SAVED);
  }

  load(saved: Saved | undefined, where: string): void {
    loadFields(this, SAVED, saved, where);
    this.updateEffects();
  }

  /** Takes away heat above what a fresh car has. */
  cool(): void {
    const { engine: e, transmission: t } = this.config;
    this.engine = Math.min(this.engine, e.thermal.initialTemperature);
    this.coolant = Math.min(this.coolant, e.thermal.initialTemperature);
    this.transmission = Math.min(this.transmission, t.thermal.initialTemperature);
    this.clutch = Math.min(this.clutch, t.clutch.thermal.initialTemperature);
    for (const [d, c] of this.housings)
      this.differentials[d] = Math.min(this.differentials[d], c.thermal.initialTemperature);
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
    this.updateFluidEffects();
  }

  /** Warms clutch and differentials with what they lost by slipping during this step, in J. */
  stepCouplings(
    clutchEnergy: number,
    energies: Readonly<Record<Differential, number>>,
    air: number,
    speed: number,
    dt: number,
  ): void {
    const { thermal: c } = this.config.transmission.clutch;
    if (c.enabled) {
      const cooling = c.coolingAtRest + c.coolingPerSpeed * speed;
      this.clutch = exchangeHeat(this.clutch, c.heatCapacity, clutchEnergy / dt, cooling, cooling * air, dt);
    }
    for (const [d, { thermal: h }] of this.housings) {
      if (!h.enabled) continue;
      const cooling = h.coolingAtRest + h.coolingPerSpeed * speed;
      this.differentials[d] = exchangeHeat(
        this.differentials[d],
        h.heatCapacity,
        energies[d] / dt,
        cooling,
        cooling * air,
        dt,
      );
    }
    this.updateCouplings();
  }

  private updateEffects(): void {
    this.updateCouplings();
    this.updateFluidEffects();
  }

  private updateCouplings(): void {
    const { thermal: c } = this.config.transmission.clutch;
    this.clutchFriction = c.enabled ? Math.max(0, sampleCurve(c.friction, this.clutch)) : 1;
    for (const [d, { thermal: h }] of this.housings)
      this.locking[d] = h.enabled ? Math.max(0, sampleCurve(h.locking, this.differentials[d])) : 1;
  }

  private updateFluidEffects(): void {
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
