import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace } from 'three';

const SIZE = 256,
  CELLS = 13;

/** Edge length of the picture on the glass, in metres. */
export const CRACK_SCALE = 0.55;

let drawn: Uint8Array<ArrayBuffer> | null = null;

/** Draws a web of pale cracks between small, irregular pieces. Repeats without a seam. */
function draw(): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(SIZE * SIZE * 4);
  // The same glass every time.
  let seed = 7;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const seeds = Array.from({ length: CELLS * CELLS }, () => [random(), random(), random()] as const);
  for (let py = 0; py < SIZE; py++)
    for (let px = 0; px < SIZE; px++) {
      const x = (px / SIZE) * CELLS,
        y = (py / SIZE) * CELLS,
        cx = Math.floor(x),
        cy = Math.floor(y);
      let first = 9,
        second = 9,
        shade = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const [ox, oy, tone] = seeds[((cy + j + CELLS) % CELLS) * CELLS + ((cx + i + CELLS) % CELLS)]!;
          const d = Math.hypot(cx + i + ox - x, cy + j + oy - y);
          if (d < first) [second, first, shade] = [first, d, tone];
          else if (d < second) second = d;
        }
      const crack = Math.max(0, 1 - (second - first) / 0.09),
        value = 28 + 26 * shade + 175 * crack;
      data.set([value, value * 1.03, value * 1.04, 255], (py * SIZE + px) * 4);
    }
  return data;
}

/** Crazed safety glass. */
export function crackTexture(): DataTexture {
  // Takes a few milliseconds, and looks the same on every car.
  const texture = new DataTexture((drawn ??= draw()), SIZE, SIZE, RGBAFormat);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
