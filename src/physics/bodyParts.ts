import type { Vector3 } from 'three';

import { styleOf } from '../config/bodyStyles.js';
import type { CarConfig } from '../config/index.js';
import { type BodyPart, windowNames } from '../state/carState.js';

interface Place {
  /**
   * In halves of the car's width, heights above its floor, and halves of its length. The body style knows better
   * where along the car windows and mirrors are.
   */
  readonly at: readonly [number, number, number];
  /** How close a hit has to be, in metres. */
  readonly reach: number;
  /** Closing speed in m/s that cracks or loosens it, and the one that takes it off. */
  readonly crack: number;
  readonly lose: number;
}

const PLACES: Readonly<Record<BodyPart, Place>> = {
  frontBumper: { at: [0, 0.18, 0.95], reach: 1.05, crack: Infinity, lose: 9 },
  rearBumper: { at: [0, 0.22, -0.95], reach: 1.05, crack: Infinity, lose: 9 },
  leftMirror: { at: [0.97, 0.66, 0.25], reach: 0.75, crack: Infinity, lose: 4 },
  rightMirror: { at: [-0.97, 0.66, 0.25], reach: 0.75, crack: Infinity, lose: 4 },
  // Laminated glass: it crazes, but mostly stays where it is.
  windscreen: { at: [0, 0.82, 0.22], reach: 1.5, crack: 11, lose: 24 },
  rearWindow: { at: [0, 0.82, -0.43], reach: 1.4, crack: 11, lose: 15 },
  leftWindow: { at: [0.8, 0.8, -0.1], reach: 1.2, crack: 6, lose: 9 },
  rightWindow: { at: [-0.8, 0.8, -0.1], reach: 1.2, crack: 6, lose: 9 },
};
/** Permanent bend at a window, in metres, that cracks it, and that breaks it out. */
const BEND_CRACKS = 0.04,
  BEND_BREAKS = 0.13;

export const isWindow = (part: BodyPart): boolean => (windowNames as readonly string[]).includes(part);

/** Where a part sits on an undamaged car, in the car's frame. */
export function placeOf(part: BodyPart, config: CarConfig, out: Vector3): Vector3 {
  const { chassis: c } = config,
    style = styleOf(config),
    middle = ([from, to]: readonly [number, number]): number => (from + to) / 2;
  const [x] = PLACES[part].at;
  let [, y, z] = PLACES[part].at;
  switch (part) {
    case 'windscreen':
    case 'rearWindow':
      z = middle(style[part]);
      break;
    case 'leftWindow':
    case 'rightWindow':
      z = middle([style.sideWindows[0]![0], style.sideWindows.at(-1)![1]]);
      break;
    case 'leftMirror':
    case 'rightMirror':
      y = style.mirror.height;
      z = style.mirror.at;
      break;
    case 'frontBumper':
    case 'rearBumper':
      break;
  }
  return out.set((x * c.width) / 2, c.groundClearance + y * (c.height - c.groundClearance), (z * c.length) / 2);
}

/** What a hit does to a part. */
export function judge(
  part: BodyPart,
  distance: number,
  speed: number,
  bend: number,
  toughness: number,
): 'crack' | 'lose' | null {
  const { reach, crack, lose } = PLACES[part],
    hard = distance <= reach ? speed / toughness : 0,
    bent = isWindow(part) ? bend / toughness : 0;
  if (hard >= lose || bent >= BEND_BREAKS) return 'lose';
  return hard >= crack || bent >= BEND_CRACKS ? 'crack' : null;
}
