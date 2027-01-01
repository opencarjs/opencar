/**
 * A tiny schema DSL. One declaration yields the static type, the default value,
 * runtime validation and a JSON Schema, so those four can never drift apart.
 */

export interface NumberField {
  readonly kind: 'number';
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly unit: string;
  readonly integer: boolean;
}
export interface BooleanField {
  readonly kind: 'boolean';
  readonly default: boolean;
}
export interface TextField {
  readonly kind: 'text';
  readonly default: string;
}
/** `#rrggbb` */
export interface ColorField {
  readonly kind: 'color';
  readonly default: HexColor;
}
export interface EnumField<T extends string> {
  readonly kind: 'enum';
  readonly default: T;
  readonly values: readonly T[];
}
export interface Vec3Field {
  readonly kind: 'vec3';
  readonly default: Vec3;
  readonly min: number;
  readonly max: number;
  readonly unit: string;
  readonly integer: boolean;
}
export interface NumberListField {
  readonly kind: 'list';
  readonly default: readonly number[];
  readonly min: number;
  readonly max: number;
  readonly unit: string;
  readonly integer: boolean;
}
export interface CurveField {
  readonly kind: 'curve';
  readonly default: Curve;
  readonly xUnit: string;
  readonly yUnit: string;
}
export interface ObjectField<S extends Shape> {
  readonly kind: 'object';
  readonly shape: S;
}
export interface RecordField<F extends Field> {
  readonly kind: 'record';
  readonly item: F;
  readonly default: Readonly<Record<string, unknown>>;
}

/** Absent unless set. */
export interface OptionalField<F extends Field> {
  readonly kind: 'optional';
  readonly item: F;
}
/** A list of objects. Replaced whole when merging. */
export interface ArrayField<F extends Field> {
  readonly kind: 'array';
  readonly item: F;
}

export type Field =
  | OptionalField<Field>
  | ArrayField<Field>
  | NumberField
  | BooleanField
  | TextField
  | ColorField
  | EnumField<string>
  | Vec3Field
  | NumberListField
  | CurveField
  | ObjectField<Shape>
  | RecordField<ObjectField<Shape>>;
export interface Shape {
  readonly [key: string]: Field;
}

export type HexColor = `#${string}`;
export type Vec3 = readonly [number, number, number];
/** Piecewise-linear curve as `[x, y]` points with strictly increasing `x`. Clamped at both ends. */
export type Curve = readonly (readonly [x: number, y: number])[];

type Leaf<F> = F extends NumberField
  ? number
  : F extends BooleanField
    ? boolean
    : F extends ColorField
      ? HexColor
      : F extends TextField
        ? string
        : F extends EnumField<infer T>
          ? T
          : F extends Vec3Field
            ? Vec3
            : F extends NumberListField
              ? readonly number[]
              : F extends CurveField
                ? Curve
                : never;

/** The static type a field describes. */
export type Infer<F> = F extends { readonly kind: 'object'; readonly shape: infer S }
  ? { readonly [K in keyof S]: Infer<S[K]> }
  : F extends { readonly kind: 'record'; readonly item: infer I }
    ? Readonly<Record<string, Infer<I>>>
    : F extends { readonly kind: 'optional'; readonly item: infer I }
      ? Infer<I> | undefined
      : F extends { readonly kind: 'array'; readonly item: infer I }
        ? readonly Infer<I>[]
        : Leaf<F>;

/** Every key optional at every depth, also inside lists of objects. Lists and curves are replaced whole, never merged. */
export type DeepInput<T> = T extends readonly (infer I)[]
  ? I extends number | readonly unknown[]
    ? T
    : readonly DeepInput<I>[]
  : T extends object
    ? { readonly [K in keyof T]?: DeepInput<T[K]> | undefined }
    : T;

interface NumericOptions {
  readonly min?: number;
  readonly max?: number;
  readonly unit?: string;
  readonly integer?: boolean;
}
const numeric = (o: NumericOptions) => ({
  min: o.min ?? -Infinity,
  max: o.max ?? Infinity,
  unit: o.unit ?? '',
  integer: o.integer ?? false,
});

export const num = (value: number, options: NumericOptions = {}): NumberField => ({
  kind: 'number',
  default: value,
  ...numeric(options),
});
/** A number in 0..1. */
export const unit = (value: number): NumberField => num(value, { min: 0, max: 1 });
export const bool = (value: boolean): BooleanField => ({ kind: 'boolean', default: value });
export const text = (value: string): TextField => ({ kind: 'text', default: value });
export const color = (value: HexColor): ColorField => ({ kind: 'color', default: value });
export const oneOf = <const T extends string>(values: readonly T[], value: NoInfer<T>): EnumField<T> => ({
  kind: 'enum',
  default: value,
  values,
});
export const vec3 = (value: Vec3, options: NumericOptions = {}): Vec3Field => ({
  kind: 'vec3',
  default: Object.freeze([...value]),
  ...numeric(options),
});
export const list = (value: readonly number[], options: NumericOptions = {}): NumberListField => ({
  kind: 'list',
  default: Object.freeze([...value]),
  ...numeric(options),
});
export const curve = (xUnit: string, yUnit: string, value: Curve): CurveField => ({
  kind: 'curve',
  default: Object.freeze(value.map(([x, y]) => Object.freeze([x, y] as const))),
  xUnit,
  yUnit,
});
export const object = <S extends Shape>(shape: S): ObjectField<S> => ({ kind: 'object', shape });
type LeafInside<F> = F extends OptionalField<infer I> ? Leaf<I> : Leaf<F>;
export const record = <S extends Shape>(
  item: ObjectField<S>,
  value: Readonly<Record<string, { readonly [K in keyof NoInfer<S>]?: LeafInside<NoInfer<S>[K]> }>>,
): RecordField<ObjectField<S>> => ({
  kind: 'record',
  item,
  default: value,
});

export const optional = <F extends Field>(item: F): OptionalField<F> => ({ kind: 'optional', item });
export const array = <F extends Field>(item: F): ArrayField<F> => ({ kind: 'array', item });

export interface ConfigIssue {
  /** Dotted path, e.g. `brakes.front.maxTorque`. */
  readonly path: string;
  readonly message: string;
}

/** Object literals and parsed JSON, also from another window. Not arrays, dates, maps or class instances. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const prototype: unknown = Object.getPrototypeOf(v);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
/** Turns holes into `undefined`. Array methods skip holes, which would let them through unchecked. */
const dense = (values: readonly unknown[]): unknown[] => Array.from(values);
/** Reads a user-chosen key such as "__proto__" without reaching into the prototype. */
const own = (from: Readonly<Record<string, unknown>>, key: string): unknown =>
  Object.hasOwn(from, key) ? from[key] : undefined;
const show = (v: unknown): string =>
  typeof v === 'string' ? `"${v}"` : Array.isArray(v) ? 'an array' : isPlainObject(v) ? 'an object' : String(v);

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(
        Math.min(
          row[j]! + 1,
          next[j - 1]! + 1,
          row[j - 1]! + (a[i - 1]!.toLowerCase() === b[j - 1]!.toLowerCase() ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[b.length]!;
}

function suggestion(key: string, known: readonly string[]): string {
  const best = known.map((k) => [distance(key, k), k] as const).sort((a, b) => a[0] - b[0])[0];
  return best && best[0] <= Math.max(2, key.length / 3) ? ` Did you mean "${best[1]}"?` : '';
}

function numberIssue(v: unknown, f: { min: number; max: number; unit: string; integer: boolean }): string | null {
  const u = f.unit && ` ${f.unit}`;
  if (typeof v !== 'number' || !Number.isFinite(v)) return `expected a finite number, got ${show(v)}`;
  if (f.integer && !Number.isInteger(v)) return `expected an integer, got ${v}`;
  if (v < f.min) return `must be >= ${f.min}${u}, got ${v}`;
  if (v > f.max) return `must be <= ${f.max}${u}, got ${v}`;
  return null;
}

/** The schema's complete default value. */
export function defaultOf(field: Field): unknown {
  return resolveField(field, undefined, undefined, '', []);
}

/**
 * Layers `input` over `base` (or the schema defaults), validating as it goes.
 * Every problem is appended to `issues`; the walk never stops at the first.
 */
export function resolveField(
  field: Field,
  base: unknown,
  input: unknown,
  path: string,
  issues: ConfigIssue[],
): unknown {
  const at = (key: string | number): string => (path ? `${path}.${key}` : String(key));
  const fail = (message: string, where = path): void => void issues.push({ path: where || '(root)', message });

  if (field.kind === 'object') {
    const from = isPlainObject(base) ? base : {};
    if (input !== undefined && !isPlainObject(input)) fail(`expected an object, got ${show(input)}`);
    const over = isPlainObject(input) ? input : {};
    const known = Object.keys(field.shape);
    for (const key of Object.keys(over)) {
      if (!Object.hasOwn(field.shape, key) && !(path === '' && key === '$schema'))
        fail(`unknown option.${suggestion(key, known)}`, at(key));
    }
    const out: Record<string, unknown> = {};
    for (const key of known) out[key] = resolveField(field.shape[key]!, from[key], over[key], at(key), issues);
    return Object.freeze(out);
  }

  if (field.kind === 'record') {
    const from: Readonly<Record<string, unknown>> = isPlainObject(base) ? base : field.default;
    if (input !== undefined && !isPlainObject(input)) fail(`expected an object, got ${show(input)}`);
    const over = isPlainObject(input) ? input : {};
    // Null prototype: user-chosen keys like "constructor" must not resolve to Object members.
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of new Set([...Object.keys(from), ...Object.keys(over)])) {
      const entry = resolveField(field.item, undefined, own(from, key), at(key), issues);
      out[key] = resolveField(field.item, entry, own(over, key), at(key), issues);
    }
    return Object.freeze(out);
  }

  if (field.kind === 'optional') {
    return input === undefined && base === undefined ? undefined : resolveField(field.item, base, input, path, issues);
  }
  if (field.kind === 'array') {
    if (input === undefined) return base ?? [];
    if (!Array.isArray(input) || input.length === 0)
      return (fail(`expected a non-empty array, got ${show(input)}`), base ?? []);
    return Object.freeze(
      dense(input).map((v, i) => {
        if (v === undefined) fail('must not be empty', at(i));
        return resolveField(field.item, undefined, v, at(i), issues);
      }),
    );
  }

  const fallback = base === undefined ? field.default : base;
  if (input === undefined) return fallback;
  const reject = (message: string): unknown => (fail(message), fallback);

  switch (field.kind) {
    case 'number': {
      const issue = numberIssue(input, field);
      return issue ? reject(issue) : input;
    }
    case 'boolean':
      return typeof input === 'boolean' ? input : reject(`expected true or false, got ${show(input)}`);
    case 'text':
      return typeof input === 'string' ? input : reject(`expected a string, got ${show(input)}`);
    case 'color':
      return typeof input === 'string' && /^#[0-9a-f]{6}$/i.test(input)
        ? input
        : reject(`expected a "#rrggbb" color, got ${show(input)}`);
    case 'enum':
      return typeof input === 'string' && field.values.includes(input)
        ? input
        : reject(`expected one of ${field.values.map((v) => `"${v}"`).join(', ')}, got ${show(input)}`);
    case 'vec3':
    case 'list': {
      if (!Array.isArray(input)) return reject(`expected an array of numbers, got ${show(input)}`);
      if (field.kind === 'vec3' && input.length !== 3) return reject(`expected exactly 3 numbers, got ${input.length}`);
      if (input.length === 0) return reject('must not be empty');
      const before = issues.length;
      const values = dense(input);
      values.forEach((v, i) => {
        const issue = numberIssue(v, field);
        if (issue) fail(issue, at(i));
      });
      return issues.length > before ? fallback : Object.freeze(values);
    }
    case 'curve': {
      const ok = (p: unknown): p is [number, number] =>
        Array.isArray(p) && p.length === 2 && dense(p).every((n) => typeof n === 'number' && Number.isFinite(n));
      const points = Array.isArray(input) ? dense(input) : [];
      if (points.length === 0 || !points.every(ok)) return reject('expected a non-empty array of [x, y] number pairs');
      if (points.some((p, i) => i > 0 && p[0] <= points[i - 1]![0]))
        return reject('x values must be strictly increasing');
      return Object.freeze(points.map((p) => Object.freeze([p[0], p[1]])));
    }
  }
}

/** Converts a schema to JSON Schema (draft 2020-12) for editor completion in `.json` files. */
export function toJsonSchema(field: Field, base: unknown = defaultOf(field)): Record<string, unknown> {
  const bounds = (f: { min: number; max: number; integer: boolean; unit: string }): Record<string, unknown> => ({
    type: f.integer ? 'integer' : 'number',
    ...(Number.isFinite(f.min) && { minimum: f.min }),
    ...(Number.isFinite(f.max) && { maximum: f.max }),
    ...(f.unit && { description: `Unit: ${f.unit}` }),
  });
  switch (field.kind) {
    case 'number':
      return { ...bounds(field), default: base };
    case 'boolean':
      return { type: 'boolean', default: base };
    case 'text':
      return { type: 'string', default: base };
    case 'color':
      return { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', default: base };
    case 'enum':
      return { enum: field.values, default: base };
    case 'vec3':
      return { type: 'array', items: bounds(field), minItems: 3, maxItems: 3, default: base };
    case 'list':
      return { type: 'array', items: bounds(field), minItems: 1, default: base };
    case 'curve':
      return {
        type: 'array',
        description: `[${field.xUnit}, ${field.yUnit}] points, strictly increasing in x`,
        items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        minItems: 1,
        default: base,
      };
    case 'optional':
      return toJsonSchema(field.item, base);
    case 'array':
      return { type: 'array', minItems: 1, items: toJsonSchema(field.item) };
    case 'object': {
      const from = (base ?? defaultOf(field)) as Record<string, unknown>;
      return {
        type: 'object',
        additionalProperties: false,
        properties: Object.fromEntries(Object.entries(field.shape).map(([k, f]) => [k, toJsonSchema(f, from[k])])),
      };
    }
    case 'record':
      return { type: 'object', additionalProperties: toJsonSchema(field.item), default: base };
  }
}
