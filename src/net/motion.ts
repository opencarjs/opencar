import { Quaternion, Vector3 } from 'three';

import { clamp01, lerp, smoothstep } from '../physics/math.js';
import { type CarFrame, NUMBER } from './CarFrame.js';

/** How long a car simply keeps going when nothing is heard of it, and how long it then takes to stop, in s. */
const COAST = 0.25,
  STOP = 0.5;
/** Harder than this, a change of speed was a crash, and will not go on. In m/s^2. */
const HARDEST = 20;

const went = new Vector3(),
  turn = new Vector3(),
  early = new Vector3(),
  late = new Vector3(),
  swerve = new Vector3(),
  middle = new Vector3(),
  push = new Vector3(),
  turned = new Quaternion();

/** The shortest turn from one attitude to another, as its axis times its angle in radians. */
export function turnBetween(from: Quaternion, to: Quaternion, out: Vector3): Vector3 {
  turned.copy(from).invert().premultiply(to);
  const sign = turned.w < 0 ? -1 : 1,
    sin = Math.hypot(turned.x, turned.y, turned.z),
    angle = 2 * Math.atan2(sin, turned.w * sign);
  return out.set(turned.x, turned.y, turned.z).multiplyScalar(sin > 1e-9 ? (sign * angle) / sin : 2 * sign);
}

/** Turns an attitude by an axis times an angle. */
export function turnBy(attitude: Quaternion, by: Vector3): Quaternion {
  const angle = by.length();
  if (angle < 1e-12) return attitude;
  const sin = Math.sin(angle / 2) / angle;
  return attitude.premultiply(turned.set(by.x * sin, by.y * sin, by.z * sin, Math.cos(angle / 2))).normalize();
}

/**
 * How a car got from one frame to the next: it drove, it was moved without driving there, as in a rewind, or it
 * was put somewhere else.
 */
export function wayBetween(from: CarFrame, to: CarFrame): 'drove' | 'moved' | 'jumped' {
  if (from.placed !== to.placed) return 'jumped';
  const time = to.time - from.time,
    { velocity: v } = from,
    { velocity: w } = to;
  // Whatever happened in between, the speed on the way was hardly ever outside of the two at its ends.
  went.subVectors(to.position, from.position);
  const off = went.distanceTo(middle.addVectors(v, w).multiplyScalar(time / 2)) - (v.distanceTo(w) * time) / 2,
    slack = 12 * time * time;
  if (off > 3 + slack + 1.5 * time * (v.length() + w.length())) return 'jumped';
  return off > 0.05 + slack ? 'moved' : 'drove';
}

/** Where a car was between two frames, if it did not jump. Goes through both, with the speed it had there. */
export function blend(from: CarFrame, to: CarFrame, time: number, out: CarFrame): void {
  const span = to.time - from.time,
    s = clamp01((time - from.time) / span),
    drove = wayBetween(from, to) === 'drove';
  out.time = time;
  out.placed = from.placed;
  out.steps = from.steps;
  for (let i = 0; i < out.numbers.length; i++) out.numbers[i] = lerp(from.numbers[i]!, to.numbers[i]!, s);

  // A cubic curve: how much of the way is done, and what the speeds at both ends add to it.
  const share = s * s * (3 - 2 * s),
    leave = s * (1 - s) ** 2 * span,
    arrive = -s * s * (1 - s) * span;
  went.subVectors(to.position, from.position);
  if (drove) {
    const { velocity: v } = from,
      { velocity: w } = to;
    out.position.copy(from.position).addScaledVector(went, share).addScaledVector(v, leave).addScaledVector(w, arrive);
    out.velocity
      .copy(went)
      .multiplyScalar((6 * s * (1 - s)) / span)
      .addScaledVector(v, (1 - s) * (1 - 3 * s))
      .addScaledVector(w, s * (3 * s - 2));
  } else {
    out.position.copy(from.position).addScaledVector(went, s);
    out.velocity.copy(went).divideScalar(span);
  }

  turnBetween(from.quaternion, to.quaternion, turn);
  early.copy(from.angularVelocity);
  late.copy(to.angularVelocity);
  // After more than a third of a turn, nobody knows which way round it went.
  if (drove && Math.max(early.length(), late.length()) * span < 2) {
    // At its end the turn grows a little differently from how the car turns, because its axis has moved.
    late.addScaledVector(swerve.crossVectors(turn, late), -0.5);
    turn.multiplyScalar(share).addScaledVector(early, leave).addScaledVector(late, arrive);
  } else turn.multiplyScalar(s);
  turnBy(out.quaternion.copy(from.quaternion), turn);
  out.angularVelocity.lerpVectors(from.angularVelocity, to.angularVelocity, s);
}

/**
 * Where a car probably is a moment after the last that was heard of it. It goes on as it did, and after a while it
 * comes to a stop. Works backwards as well.
 * @param before the frame before, if there is one, which tells how its speed changed
 */
export function coast(from: CarFrame, before: CarFrame | null, time: number, out: CarFrame): void {
  const after = time - from.time,
    way = after < 0 ? -1 : 1,
    x = clamp01((Math.abs(after) - COAST) / STOP),
    pace = 1 - smoothstep(0, 1, x);
  // All that it still covers, as if at full pace.
  const going = Math.min(Math.abs(after), COAST) + STOP * (x - x ** 3 + x ** 4 / 2);
  out.time = time;
  out.placed = from.placed;
  out.steps = from.steps;
  out.numbers.set(from.numbers);
  for (const [at, count] of [
    [NUMBER.rpm, 1],
    [NUMBER.throttle, 1],
    [NUMBER.drive, 1],
    [NUMBER.spin, 4],
    [NUMBER.slip, 8],
  ] as const)
    for (let i = at; i < at + count; i++) out.numbers[i] = out.numbers[i]! * pace;

  const { velocity: v } = from;
  push.set(0, 0, 0);
  let until = going;
  const since = before ? from.time - before.time : 0;
  if (before && after > 0 && since > 0 && since < 0.3 && wayBetween(before, from) === 'drove') {
    push.subVectors(v, before.velocity).divideScalar(since);
    if (push.length() > HARDEST) push.set(0, 0, 0);
    // Brakes stop a car. They do not make it go backwards.
    const against = -push.dot(v);
    if (against > 0) until = Math.min(going, v.lengthSq() / against);
  }
  out.position
    .copy(from.position)
    .addScaledVector(v, way * until)
    .addScaledVector(push, (until * until) / 2);
  out.velocity.copy(v).addScaledVector(push, until).multiplyScalar(pace);
  turnBy(out.quaternion.copy(from.quaternion), turn.copy(from.angularVelocity).multiplyScalar(way * going));
  out.angularVelocity.copy(from.angularVelocity).multiplyScalar(pace);
}

/** The line that a car drives: between two frames if it can be, and otherwise on from the last one. */
export function trace(from: CarFrame, before: CarFrame | null, to: CarFrame | null, time: number, out: CarFrame): void {
  if (to && time >= from.time && wayBetween(from, to) !== 'jumped') blend(from, to, time, out);
  else coast(from, before, time, out);
}
