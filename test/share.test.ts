import { describe, expect, it } from 'bun:test';

import { pack, unpack } from '../examples/playground/share.js';
import { extendCarConfig, resolveCarConfig } from '../src/config/index.js';
import { presets } from '../src/config/presets.js';

const base = resolveCarConfig(presets.muscle),
  plain = { car: 'muscle', feel: 'real', time: 'day', weather: 'dry' } as const;
const encode = (data: unknown): string => btoa(JSON.stringify(data));

describe('links to a car', () => {
  it('bring back what was changed and nothing else', () => {
    const now = extendCarConfig(base, {
      visuals: { paint: '#1f7a4a', plate: 'HÉLLO 1' },
      brakes: { balance: 0.7 },
      transmission: { gears: [3, 2, 1] },
      audio: { masterVolume: 0.2 },
    });
    const text = pack({ ...plain, feel: 'drift', time: 'night', weather: 'rain' }, base, now);
    expect(text).toMatch(/^[\w-]+$/);
    expect(text.length).toBeLessThan(300);
    expect(unpack(text)).toEqual({
      car: 'muscle',
      feel: 'drift',
      time: 'night',
      weather: 'rain',
      tuning: {
        visuals: { paint: '#1f7a4a', plate: 'HÉLLO 1' },
        brakes: { balance: 0.7 },
        transmission: { gears: [3, 2, 1] },
      },
    });
    expect(unpack(pack(plain, base, base))).toEqual({ ...plain, tuning: {} });
  });

  it('do no harm if somebody made them up', () => {
    expect(unpack('')).toBeNull();
    expect(unpack('%%%')).toBeNull();
    expect(unpack(encode([1, 2]))).toBeNull();
    expect(unpack('A'.repeat(20_000))).toBeNull();
    const odd = unpack(
      encode({ car: '__proto__', feel: 7, time: null, weather: 'lava', tuning: { engine: { limiterRpm: -4 } } }),
    );
    expect(odd).toEqual({ car: 'gt', feel: 'real', time: 'day', weather: 'dry', tuning: {} });
    // Would freeze the page.
    const slow = {
      simulation: { rate: 2000, tireSubsteps: 32 },
      softBody: { resolution: [24, 24, 24] },
      chassis: { mass: 900 },
    };
    expect(unpack(encode({ car: 'gt', tuning: slow }))?.tuning).toEqual({ chassis: { mass: 900 } });
  });
});
