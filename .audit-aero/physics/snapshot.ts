/** Plain data that survives JSON. */
export type Saved = number | boolean | string | null | readonly Saved[] | { readonly [key: string]: Saved };
export type SavedFields = Readonly<Record<string, Saved>>;

/** Anything from three with these two, such as a vector or a quaternion. */
interface ArrayLike3 {
  toArray(): number[];
  fromArray(values: readonly number[]): unknown;
}
const isVector = (value: unknown): value is ArrayLike3 =>
  typeof value === 'object' && value !== null && 'fromArray' in value && 'toArray' in value;
const isNumbers = (value: unknown): value is number[] | Float64Array =>
  Array.isArray(value) || value instanceof Float64Array;
const isFinite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Copies these fields into plain data: numbers, flags, names, vectors, lists of numbers, and records of those. */
export function saveFields(source: object, keys: readonly string[]): SavedFields {
  const fields = source as Record<string, unknown>,
    saved: Record<string, Saved> = {};
  for (const key of keys) {
    if (!(key in fields)) throw new Error(`There is no "${key}" to save`);
    saved[key] = saveValue(fields[key]);
  }
  return saved;
}

function saveValue(value: unknown): Saved {
  if (isVector(value)) return value.toArray();
  if (isNumbers(value)) return Array.from(value);
  if (typeof value === 'object' && value !== null) return saveFields(value, Object.keys(value));
  return value as Saved;
}

/** Puts back what {@link saveFields} took. Throws if the data has another shape. */
export function loadFields(target: object, keys: readonly string[], saved: Saved | undefined, where: string): void {
  const fields = target as Record<string, unknown>,
    data = asFields(saved, where);
  for (const key of keys) {
    const value = data[key],
      at = `${where}.${key}`,
      current = fields[key];
    if (isVector(current)) current.fromArray(asNumbers(value, at, current.toArray().length));
    else if (isNumbers(current)) {
      const numbers = asNumbers(value, at, current.length);
      for (let i = 0; i < numbers.length; i++) current[i] = numbers[i]!;
    } else if (typeof current === 'object' && current !== null) loadFields(current, Object.keys(current), value, at);
    else {
      if (typeof value !== typeof current || (typeof value === 'number' && !isFinite(value))) throw misfit(at);
      fields[key] = value;
    }
  }
}

export function asFields(value: Saved | undefined, where: string): SavedFields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw misfit(where);
  return value as SavedFields;
}

export function asList(value: Saved | undefined, where: string, length?: number): readonly Saved[] {
  if (!Array.isArray(value) || (length !== undefined && value.length !== length)) throw misfit(where);
  return value as readonly Saved[];
}

function asNumbers(value: Saved | undefined, where: string, length: number): readonly number[] {
  const list = asList(value, where, length);
  if (!list.every(isFinite)) throw misfit(where);
  return list;
}

export const misfit = (where: string): Error => new Error(`This save does not fit the car: ${where}`);
