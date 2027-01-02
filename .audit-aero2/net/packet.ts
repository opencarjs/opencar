import type { CarSimulation } from '../physics/CarSimulation.js';
import { BitReader, BitWriter, checksum } from './bits.js';
import { captureFrame, type CarFrame, readFrame, writeFrame } from './CarFrame.js';

/** First byte of each packet. Its last digit is the version: raise it whenever the layout changes. */
const TAG = 0xc1;
/** More than the longest packet there is. */
const LONGEST = 128;

/** A `Car`, or a `CarSimulation` on its own. */
export type Packable = CarSimulation | { readonly simulation: CarSimulation };
export const simulationOf = (car: Packable): CarSimulation => ('simulation' in car ? car.simulation : car);

/**
 * What other machines need to show this car, in about 50 bytes. Send it 15 to 30 times a second, and give it to
 * {@link RemoteCar.receive} there. Lost, late and doubled packets do no harm.
 *
 * @param now in seconds, on a clock that runs evenly along with the `dt` of your updates. Any starting point will
 *   do, and the other machines need not know it: `performance.now() / 1000` is fine.
 */
export function packCar(car: Packable, now: number): Uint8Array<ArrayBuffer> {
  if (!Number.isFinite(now)) throw new TypeError(`The time must be a number of seconds, got ${now}`);
  const out = new BitWriter();
  out.put(TAG, 8);
  out.put(0, 8);
  writeFrame(captureFrame(simulationOf(car), now), out);
  const packet = out.finish();
  packet[1] = checksum(packet, 2);
  return packet;
}

/** Reads a packet from `packCar`, or returns null if this is none, or a broken one. Never throws. */
export function unpackCar(data: unknown): CarFrame | null {
  const bytes = bytesOf(data);
  if (!bytes || bytes.length < 3 || bytes.length > LONGEST) return null;
  if (bytes[0] !== TAG || bytes[1] !== checksum(bytes, 2)) return null;
  const from = new BitReader(bytes.subarray(2)),
    frame = readFrame(from);
  return from.whole ? frame : null;
}

function bytesOf(data: unknown): Uint8Array | null {
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return data instanceof ArrayBuffer ? new Uint8Array(data) : null;
}
