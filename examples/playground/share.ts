import { type CarConfig, type CarConfigInput, feels, presets, resolveCarConfig } from '../../src/index.js';
import type { CarName, Feel } from './settings.js';
import type { TimeOfDay } from './Sky.js';
import type { WeatherName } from './Weather.js';

/** Everything that a link to the demo can hold. */
export interface Shared {
  readonly car: CarName;
  readonly feel: Feel;
  /** What was changed about the car. */
  readonly tuning: CarConfigInput;
  readonly time: TimeOfDay;
  readonly weather: WeatherName;
}

type Plain = Readonly<Record<string, unknown>>;
const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What is different in `after`, or undefined if nothing is. */
function changes(before: unknown, after: unknown): unknown {
  if (!isPlain(before) || !isPlain(after)) return JSON.stringify(before) === JSON.stringify(after) ? undefined : after;
  const found = Object.entries(after)
    .map(([key, value]) => [key, changes(before[key], value)] as const)
    .filter(([, value]) => value !== undefined);
  return found.length > 0 ? Object.fromEntries(found) : undefined;
}

/** These belong to the demo or the visitor, not to the car. Some could also slow a page down a lot. */
const PRIVATE = [
  'simulation.rate',
  'simulation.tireSubsteps',
  'simulation.wheelRays',
  'audio.masterVolume',
  'softBody.resolution',
];
function without(tuning: unknown): CarConfigInput {
  const copy = structuredClone(tuning ?? {}) as Record<string, unknown>;
  for (const path of PRIVATE) {
    const [section, key] = path.split('.') as [string, string],
      inside = copy[section];
    if (!isPlain(inside)) continue;
    delete (inside as Record<string, unknown>)[key];
    if (Object.keys(inside).length === 0) delete copy[section];
  }
  return copy;
}

/** @param base the config the car had before anything was changed about it */
export function pack(shared: Omit<Shared, 'tuning'>, base: CarConfig, now: CarConfig): string {
  const { car, feel, time, weather } = shared,
    tuning = without(changes(base, now)),
    data = {
      car,
      ...(feel !== 'real' && { feel }),
      ...(time !== 'day' && { time }),
      ...(weather !== 'dry' && { weather }),
      ...(Object.keys(tuning).length > 0 && { tuning }),
    };
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/**
 * Reads a link. It comes from a stranger, so whatever does not check out is left out. Null if nothing is left.
 * @param configOf what a car is without any changes
 */
export function unpack(
  text: string,
  configOf: (car: CarName) => CarConfigInput = (car) => (car === 'concept' ? {} : presets[car]),
): Shared | null {
  // Longer than anything the menu can make.
  if (!text || text.length > 12_000) return null;
  let data: unknown;
  try {
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
  if (!isPlain(data)) return null;
  const oneOf = <T extends string>(value: unknown, names: readonly T[], otherwise: T): T =>
    names.includes(value as T) ? (value as T) : otherwise;
  const car = oneOf<CarName>(data['car'], [...(Object.keys(presets) as CarName[]), 'concept'], 'gt'),
    feel = oneOf<Feel>(data['feel'], ['real', ...(Object.keys(feels) as Feel[])], 'real');
  let tuning: CarConfigInput = {};
  try {
    const wanted = without(data['tuning']);
    // Throws if anything in it is unknown or out of range, or does not go together with this car.
    resolveCarConfig(configOf(car), feel === 'real' ? {} : feels[feel], wanted);
    tuning = wanted;
  } catch {
    // The car comes as it was made.
  }
  return {
    car,
    feel,
    tuning,
    time: oneOf<TimeOfDay>(data['time'], ['day', 'evening', 'night'], 'day'),
    weather: oneOf<WeatherName>(data['weather'], ['dry', 'damp', 'rain', 'storm'], 'dry'),
  };
}
