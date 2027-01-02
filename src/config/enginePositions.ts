import type { CarConfigInput, DriveLayout, EnginePosition } from './carSchema.js';
import { isObject } from './suspensionTypes.js';

type Chassis = NonNullable<CarConfigInput['chassis']>;

/** What the engine, as the heaviest part, does to balance and to how willingly a car turns. */
function chassisFor(position: EnginePosition, layout: DriveLayout): Chassis {
  if (position === 'middle') return { frontWeight: 0.43, inertiaScale: [1, 0.75, 1] };
  // Gearbox and differential of a front-wheel drive car sit at the front, wherever its engine is.
  if (position === 'rear') return { frontWeight: layout === 'fwd' ? 0.41 : 0.39, inertiaScale: [1, 0.88, 1] };
  return { frontWeight: { rwd: 0.52, awd: 0.55, fwd: 0.61 }[layout], inertiaScale: [1, 0.85, 1] };
}

const POSITIONS: readonly unknown[] = ['front', 'middle', 'rear'] satisfies EnginePosition[];
const LAYOUTS: readonly unknown[] = ['rwd', 'fwd', 'awd'] satisfies DriveLayout[];

/** Puts the weight that belongs to an `engine.position` under what the same layer says about the chassis. */
export function withEnginePosition(layer: unknown, before: DriveLayout): unknown {
  if (!isObject(layer) || !isObject(layer['engine'])) return layer;
  const { position } = layer['engine'],
    { drivetrain, chassis = {} } = layer;
  // The check that follows complains about anything else.
  if (!POSITIONS.includes(position) || !isObject(chassis)) return layer;
  const given = isObject(drivetrain) ? drivetrain['layout'] : undefined,
    layout = LAYOUTS.includes(given) ? (given as DriveLayout) : before;
  const own = Object.fromEntries(Object.entries(chassis).filter(([, value]) => value !== undefined));
  return { ...layer, chassis: { ...chassisFor(position as EnginePosition, layout), ...own } };
}
