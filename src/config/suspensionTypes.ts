import type { CarConfigInput, SuspensionType } from './carSchema.js';

type Axle = 'front' | 'rear';
type Numbers = NonNullable<NonNullable<CarConfigInput['suspension']>[Axle]>;

/**
 * What each design does to a wheel. Front wheels point outwards a little as they move up and rear wheels inwards, which
 * keeps a leaning car calm.
 */
const TYPES: Record<SuspensionType, Record<Axle, Numbers>> = (() => {
  const separate = { beamMass: 0, springSpacing: 1, springFriction: 0, windUp: 0 };
  const own = (front: Numbers, rear: Numbers): Record<Axle, Numbers> => ({
    front: { ...separate, camber: -1.4, toe: 0.05, ...front },
    rear: { ...separate, camber: -1.6, toe: 0.15, ...rear },
  });
  const both = (numbers: Numbers): Record<Axle, Numbers> => ({
    front: { camber: 0, toe: 0, camberGain: 0, bumpSteer: 0, ...numbers },
    rear: { camber: 0, toe: 0, camberGain: 0, bumpSteer: 4, ...numbers },
  });
  return {
    independent: own(
      { camberGain: -18, bumpSteer: 0, rollCenterHeight: 0.06, antiPitch: 0.08 },
      { camberGain: -18, bumpSteer: 0, rollCenterHeight: 0.1, antiPitch: 0.1 },
    ),
    macPherson: own(
      { camberGain: -10, bumpSteer: -2, rollCenterHeight: 0.05, antiPitch: 0.06 },
      { camberGain: -10, bumpSteer: 1, rollCenterHeight: 0.08, antiPitch: 0.08 },
    ),
    doubleWishbone: own(
      { camberGain: -28, bumpSteer: -1, rollCenterHeight: 0.06, antiPitch: 0.09 },
      { camberGain: -28, bumpSteer: 1, rollCenterHeight: 0.1, antiPitch: 0.12 },
    ),
    multiLink: own(
      { camberGain: -22, bumpSteer: -1, rollCenterHeight: 0.07, antiPitch: 0.1 },
      { camberGain: -22, bumpSteer: 3, rollCenterHeight: 0.11, antiPitch: 0.15 },
    ),
    solidAxle: both({
      rollCenterHeight: 0.26,
      antiPitch: 0.14,
      beamMass: 70,
      springSpacing: 0.75,
      springFriction: 0,
      windUp: 0,
    }),
    leafSpring: both({
      rollCenterHeight: 0.28,
      antiPitch: 0.1,
      beamMass: 75,
      springSpacing: 0.72,
      springFriction: 300,
      windUp: 0.008,
    }),
  };
})();

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Puts the numbers that belong to a `suspension.*.type` under those the same layer gives itself. */
export function withSuspensionTypes(layer: unknown): unknown {
  if (!isObject(layer) || !isObject(layer['suspension'])) return layer;
  const suspension = { ...layer['suspension'] };
  let changed = false;
  for (const axle of ['front', 'rear'] as const) {
    const given = suspension[axle];
    if (!isObject(given)) continue;
    const { type } = given;
    // The check that follows complains about any other.
    if (typeof type !== 'string' || !Object.hasOwn(TYPES, type)) continue;
    const own = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
    suspension[axle] = { ...TYPES[type as SuspensionType][axle], ...own };
    changed = true;
  }
  return changed ? { ...layer, suspension } : layer;
}

/** Whether a beam joins the two wheels. */
export const isJoined = (type: SuspensionType): boolean => type === 'solidAxle' || type === 'leafSpring';
