import { engineCycles } from '../audio/engineModels.js';
import { type CarConfig, type CarConfigInput, carSchema } from './carSchema.js';
import { withEnginePosition } from './enginePositions.js';
import { type ConfigIssue, defaultOf, resolveField, toJsonSchema } from './schema.js';
import { isJoined, withSuspensionTypes } from './suspensionTypes.js';

export type * from './carSchema.js';
export type { ConfigIssue, Curve, HexColor, Vec3 } from './schema.js';

export class CarConfigError extends Error {
  override readonly name = 'CarConfigError';
  constructor(readonly issues: readonly ConfigIssue[]) {
    super(`Invalid car config:\n${issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
  }
}

/** Mass of an axle that the springs do not carry: both wheels, and the beam if there is one. */
export function unsprungMass({ tires, suspension }: CarConfig, axle: 'front' | 'rear'): number {
  const { type, beamMass } = suspension[axle];
  return 2 * tires[axle].mass + (isJoined(type) ? beamMass : 0);
}

/**
 * Share of the weight on the springs that is over the front axle. `chassis.frontWeight` is that of the whole car, and
 * wheels and beams do not lie where the rest does.
 */
export function sprungFrontWeight(config: CarConfig): number {
  const { mass, frontWeight } = config.chassis,
    front = unsprungMass(config, 'front');
  // Only rounding can take it out of these limits, as no axle may carry less than its own wheels.
  return Math.min(1, Math.max(0, (mass * frontWeight - front) / (mass - front - unsprungMass(config, 'rear'))));
}

function crossCheck(c: CarConfig, issues: ConfigIssue[]): void {
  const check = (ok: boolean, path: string, message: string): void => {
    if (!ok) issues.push({ path, message });
  };
  const { engine: e, transmission: t, tires, chassis, brakes } = c;
  check(e.idleRpm < e.limiterRpm, 'engine.idleRpm', 'must be below engine.limiterRpm');
  check(
    e.limiterHysteresis < e.limiterRpm - e.idleRpm,
    'engine.limiterHysteresis',
    'must be smaller than the idle-to-limiter range',
  );
  check(e.stallRpm < e.idleRpm, 'engine.stallRpm', 'must be below engine.idleRpm');
  const { opens, fullyOpen } = e.thermal.radiator;
  check(opens < fullyOpen, 'engine.thermal.radiator.opens', 'must be below engine.thermal.radiator.fullyOpen');
  check(t.launchRpm > e.idleRpm, 'transmission.launchRpm', 'must be above engine.idleRpm');
  check(
    t.downshiftRpmLight < t.upshiftRpmLight,
    'transmission.downshiftRpmLight',
    'must be below transmission.upshiftRpmLight',
  );
  check(
    t.downshiftRpmFull < t.upshiftRpmFull,
    'transmission.downshiftRpmFull',
    'must be below transmission.upshiftRpmFull',
  );
  for (const axle of ['front', 'rear'] as const) {
    check(
      tires[axle].rimRadius < tires[axle].radius,
      `tires.${axle}.rimRadius`,
      'must be smaller than the tire radius',
    );
    check(4 * tires[axle].mass < chassis.mass, `tires.${axle}.mass`, 'unsprung mass must be well below chassis.mass');
    check(
      !isJoined(c.suspension[axle].type) || unsprungMass(c, axle) < chassis.mass * 0.4,
      `suspension.${axle}.beamMass`,
      'unsprung mass must be well below chassis.mass',
    );
  }
  const front = chassis.mass * chassis.frontWeight;
  check(
    unsprungMass(c, 'front') <= front && unsprungMass(c, 'rear') <= chassis.mass - front,
    'chassis.frontWeight',
    'must leave each axle at least the weight of its own wheels and beam',
  );
  check(chassis.groundClearance < chassis.height, 'chassis.groundClearance', 'must be below chassis.height');
  check(
    brakes.glow.startTemperature < brakes.glow.fullTemperature,
    'brakes.glow.startTemperature',
    'must be below brakes.glow.fullTemperature',
  );
  const { model, overrides } = c.audio.engine,
    cycle = engineCycles[model];
  overrides.cylinders?.forEach(({ fireAngle }, i) =>
    check(
      fireAngle <= cycle,
      `audio.engine.overrides.cylinders.${i}.fireAngle`,
      `must be within the ${cycle} degree cycle of ${model}, got ${fireAngle}`,
    ),
  );
}

function resolveUnknown(layers: readonly unknown[], base?: CarConfig): CarConfig {
  const issues: ConfigIssue[] = [];
  let config: unknown = base;
  for (const layer of layers) {
    const { layout } = ((config ?? defaultCarConfig) as CarConfig).drivetrain;
    config = resolveField(carSchema, config, withEnginePosition(withSuspensionTypes(layer), layout), '', issues);
  }
  const result = (config ?? defaultCarConfig) as CarConfig;
  if (issues.length === 0) crossCheck(result, issues);
  if (issues.length > 0) throw new CarConfigError(issues);
  return result;
}

/** The complete default configuration. */
export const defaultCarConfig = defaultOf(carSchema) as CarConfig;

/**
 * Merges partial configs left to right over the defaults and validates the result.
 * @throws {CarConfigError} listing every problem found.
 */
export const resolveCarConfig = (...layers: readonly CarConfigInput[]): CarConfig => resolveUnknown(layers);

/** Layers a change over an existing complete config. */
export const extendCarConfig = (base: CarConfig, ...layers: readonly CarConfigInput[]): CarConfig =>
  resolveUnknown(layers, base);

/** Like {@link resolveCarConfig}, for untyped data such as a fetched or imported `.json` file. */
export const parseCarConfig = (json: unknown): CarConfig => resolveUnknown([json]);

/** Identity helper that type-checks a partial config while keeping it reusable. */
export const defineCarConfig = <const T extends CarConfigInput>(config: T): T => config;

/** JSON Schema for config files. Also published as `opencarjs/schema.json`. */
export function carConfigJsonSchema(): Record<string, unknown> {
  const schema = toJsonSchema(carSchema) as { properties: Record<string, unknown> };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'opencar configuration',
    ...schema,
    properties: { $schema: { type: 'string' }, ...schema.properties },
  };
}
