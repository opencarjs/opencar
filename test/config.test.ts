import { describe, expect, it } from 'bun:test';

import { type EngineModelId, engineModelIds } from '../src/audio/engineModels.js';
import {
  CarConfigError,
  carConfigJsonSchema,
  defaultCarConfig,
  extendCarConfig,
  parseCarConfig,
  resolveCarConfig,
} from '../src/config/index.js';
import { presets } from '../src/config/presets.js';

const issuesOf = (json: unknown): readonly { path: string; message: string }[] => {
  try {
    parseCarConfig(json);
  } catch (error) {
    if (error instanceof CarConfigError) return error.issues;
    throw error;
  }
  return [];
};

describe('config', () => {
  it('fills in defaults and keeps siblings when overriding deeply', () => {
    const c = resolveCarConfig({ brakes: { front: { maxTorque: 3100 } } });
    expect(c.brakes.front.maxTorque).toBe(3100);
    expect(c.brakes.front.discMass).toBe(defaultCarConfig.brakes.front.discMass);
    expect(c.brakes.rear).toEqual(defaultCarConfig.brakes.rear);
  });

  it('merges layers left to right and extends without touching the original', () => {
    const c = resolveCarConfig(presets.muscle, { chassis: { mass: 1500 } });
    expect(c.chassis.mass).toBe(1500);
    expect(c.audio.engine.model).toBe('muscle-v8');
    const d = extendCarConfig(c, { chassis: { mass: 1400 } });
    expect([c.chassis.mass, d.chassis.mass]).toEqual([1500, 1400]);
  });

  it('reports every problem at once, with paths and suggestions', () => {
    const issues = issuesOf({
      brakes: { front: { maxTorqe: 1 } },
      engine: { idleRpm: 'fast' },
      chassis: { mass: -5 },
      drivetrain: { layout: 'fwdd' },
    });
    expect(issues.map((i) => i.path).sort()).toEqual([
      'brakes.front.maxTorqe',
      'chassis.mass',
      'drivetrain.layout',
      'engine.idleRpm',
    ]);
    expect(issues.find((i) => i.path.endsWith('maxTorqe'))!.message).toContain('maxTorque');
  });

  it.each([
    [
      {
        engine: {
          torqueCurve: [
            [0, 1],
            [0, 2],
          ],
        },
      },
      'engine.torqueCurve',
    ],
    [{ engine: { torqueCurve: [] } }, 'engine.torqueCurve'],
    [{ engine: { idleRpm: 9000 } }, 'engine.idleRpm'],
    [{ engine: { thermal: { radiator: { opens: 99 } } } }, 'engine.thermal.radiator.opens'],
    [{ chassis: { mass: NaN } }, 'chassis.mass'],
    [{ softBody: { resolution: [2, 2] } }, 'softBody.resolution'],
    [{ softBody: { resolution: [2.5, 2, 2] } }, 'softBody.resolution.0'],
    [{ visuals: { paint: 'red' } }, 'visuals.paint'],
    [{ audio: { engine: { overrides: { exhaust: [{ length: -1 }] } } } }, 'audio.engine.overrides.exhaust.0.length'],
    [null, '(root)'],
    ['car', '(root)'],
  ])('rejects %j', (json, path) => {
    expect(issuesOf(json)[0]?.path).toBe(path);
  });

  it('accepts custom surfaces, whatever they are called', () => {
    const c = parseCarConfig(
      JSON.parse('{"surfaces":{"lava":{"grip":0.3},"__proto__":{"grip":9},"constructor":{"grip":2}}}'),
    );
    expect(c.surfaces['lava']).toMatchObject({ grip: 0.3, roughness: 0 });
    expect(c.surfaces['asphalt']!.grip).toBe(1);
    expect(Object.hasOwn(c.surfaces, '__proto__')).toBe(true);
    expect(c.surfaces['__proto__']).toMatchObject({ grip: 9, roughness: 0 });
    expect(c.surfaces['constructor']).toMatchObject({ grip: 2 });
    expect(extendCarConfig(c, {}).surfaces['__proto__']).toMatchObject({ grip: 9 });
    expect(resolveCarConfig().surfaces['constructor']).toBeUndefined();
  });

  it.each([new Date(), new Map(), /x/, new Error('no')])('rejects %p, which is no plain object', (value) => {
    expect(issuesOf(value)[0]?.path).toBe('(root)');
  });

  it('rejects lists with holes', () => {
    // oxlint-disable-next-line no-sparse-arrays -- the point of the test
    const hole = [, 1, 1];
    const paths = issuesOf({
      softBody: { resolution: hole },
      chassis: { inertiaScale: hole },
      audio: { engine: { overrides: { exhaust: Array(2) } } },
    }).map((i) => i.path);
    expect(paths).toContain('softBody.resolution.0');
    expect(paths).toContain('chassis.inertiaScale.0');
    expect(paths).toContain('audio.engine.overrides.exhaust.1');
    const curve: unknown[] = [[0, 1]];
    curve[2] = [2, 1];
    expect(issuesOf({ engine: { torqueCurve: curve } })[0]?.path).toBe('engine.torqueCurve');
    const point: unknown[] = [0];
    point.length = 2;
    expect(issuesOf({ engine: { torqueCurve: [point] } })[0]?.path).toBe('engine.torqueCurve');
  });

  it('shares defaults that nobody can change', () => {
    const frozen = (v: unknown): boolean =>
      typeof v !== 'object' || v === null || (Object.isFrozen(v) && Object.values(v).every(frozen));
    expect(frozen(defaultCarConfig)).toBe(true);
    expect(frozen(resolveCarConfig(presets.muscle))).toBe(true);
  });

  it('accepts pipe sections as short as those in the built-in engines', () => {
    // The baffle cone of the two-stroke dirt bike.
    expect(issuesOf({ audio: { engine: { overrides: { exhaust: [{ length: 0.04, diameter: 0.052 }] } } } })).toEqual(
      [],
    );
  });

  it('checks firing angles against the cycle of the chosen engine', () => {
    const at = (model: EngineModelId, fireAngle: number): readonly { path: string }[] =>
      issuesOf({ audio: { engine: { model, overrides: { cylinders: [{ fireAngle }] } } } });
    expect(at('twin-rotor-rotary', 900)).toEqual([]);
    expect(at('muscle-v8', 720)).toEqual([]);
    expect(at('muscle-v8', 900)[0]?.path).toBe('audio.engine.overrides.cylinders.0.fireAngle');
    expect(at('two-stroke-dirt-bike', 400)).toHaveLength(1);
  });

  it('survives a JSON round trip', () => {
    for (const preset of Object.values(presets)) {
      const c = resolveCarConfig(preset);
      expect(JSON.stringify(parseCarConfig(JSON.parse(JSON.stringify(c))))).toBe(JSON.stringify(c));
    }
  });

  it('describes itself as JSON Schema', () => {
    const schema = carConfigJsonSchema() as {
      properties: Record<
        string,
        {
          properties: Record<
            string,
            { default: unknown; enum?: unknown; properties: Record<string, { enum: unknown }> }
          >;
        }
      >;
    };
    expect(schema.properties['engine']!.properties['idleRpm']).toMatchObject({ type: 'number', default: 850 });
    expect(schema.properties['audio']!.properties['engine']!.properties['model']!.enum).toEqual(engineModelIds);
  });
});
