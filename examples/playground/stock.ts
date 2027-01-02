import type { CarConfig, CarConfigInput } from '../../src/index.js';

type Plain = Readonly<Record<string, unknown>>;
const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function pick(from: unknown, shape: Plain): Plain {
  return Object.fromEntries(
    Object.entries(shape).map(([key, value]) => {
      const own = isPlain(from) ? from[key] : undefined;
      // What the car leaves open has no value to go back to, so the one that means the same stays.
      return [key, isPlain(value) ? pick(own, value) : (own ?? value)];
    }),
  );
}
/**
 * What the stock car has in every place that a change touches. A slider may move both axles, and they
 * need not have been the same before.
 */
export const stockValues = (stock: CarConfig, change: CarConfigInput): CarConfigInput => pick(stock, change);

/** Whether the car has all of these values, give or take a rounding error. */
export function hasValues(config: unknown, values: unknown): boolean {
  if (isPlain(values)) return Object.entries(values).every(([k, v]) => isPlain(config) && hasValues(config[k], v));
  if (typeof config === 'number' && typeof values === 'number')
    return Math.abs(config - values) <= 1e-9 * Math.max(1, Math.abs(values));
  // Left open means: not touched yet.
  return config === undefined || JSON.stringify(config) === JSON.stringify(values);
}
