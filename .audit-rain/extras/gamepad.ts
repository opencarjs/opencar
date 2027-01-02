import { clamp01 } from '../physics/math.js';

/** Button numbers of the W3C standard gamepad, which is how browsers report every common controller. */
export const padButtons = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  leftBumper: 4,
  rightBumper: 5,
  leftTrigger: 6,
  rightTrigger: 7,
  view: 8,
  menu: 9,
  leftStick: 10,
  rightStick: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
  home: 16,
} as const;
/** Each way a stick can be pushed: which axis that is, and its sign. */
const padSticks = {
  leftStickLeft: [0, -1],
  leftStickRight: [0, 1],
  leftStickUp: [1, -1],
  leftStickDown: [1, 1],
  rightStickLeft: [2, -1],
  rightStickRight: [2, 1],
  rightStickUp: [3, -1],
  rightStickDown: [3, 1],
} as const;
/** Something on a controller that can be pressed or pushed, by its name on an Xbox controller. */
export type PadInput = keyof typeof padButtons | keyof typeof padSticks;

const isStick = (input: PadInput): input is keyof typeof padSticks => input in padSticks;

/** How far something is pressed or pushed, 0 to 1. */
export function readPad(pad: Gamepad | null, input: PadInput): number {
  if (!pad) return 0;
  if (!isStick(input)) return pad.buttons[padButtons[input]]?.value ?? 0;
  const [axis, sign] = padSticks[input];
  return Math.max(0, sign * (pad.axes[axis] ?? 0));
}
export const isPressed = (pad: Gamepad, input: PadInput): boolean =>
  isStick(input) ? readPad(pad, input) > 0.5 : (pad.buttons[padButtons[input]]?.pressed ?? false);

/** Worn sticks rest a little off centre, and triggers do not always reach their ends. */
export const DEAD_ZONES = { steer: 0.12, look: 0.25, pedals: 0.04 } as const;

/** Rescales what lies between the dead zone and nearly full travel to 0..1, so that nothing jumps at the edge. */
export const live = (value: number, deadZone: number): number =>
  clamp01((Math.abs(value) - deadZone) / (0.97 - deadZone));

/** The controller that was touched last. Those without the standard layout are left out. */
export function latestPad(pads: readonly (Gamepad | null)[]): Gamepad | null {
  let latest: Gamepad | null = null;
  for (const pad of pads)
    if (pad?.connected && pad.mapping === 'standard' && !(latest && latest.timestamp >= pad.timestamp)) latest = pad;
  return latest;
}

/** All controllers. Browsers inside other apps may not have any, or not allow them. */
export function readGamepads(): readonly (Gamepad | null)[] {
  try {
    return navigator.getGamepads();
  } catch {
    return [];
  }
}
