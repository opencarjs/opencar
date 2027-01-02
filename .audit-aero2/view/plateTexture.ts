import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace } from 'three';

/** Letters of 5 by 7 dots, each row as a number whose bits are the dots. */
const LETTERS: Readonly<Record<string, readonly number[]>> = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 14],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 21, 19, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [14, 17, 16, 14, 1, 17, 14],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 6, 8, 16, 31],
  3: [14, 17, 1, 6, 1, 17, 14],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14],
  6: [14, 16, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 1, 14],
  '-': [0, 0, 0, 14, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12],
};
const WIDTH = 256,
  HEIGHT = 58,
  PAPER = [222, 225, 219] as const,
  INK = [24, 27, 33] as const;

/** A number plate with up to ten letters and digits. Drawn without a canvas, so that it works anywhere. */
export function plateTexture(text: string): DataTexture {
  const letters = Array.from(text.toUpperCase()).slice(0, 10),
    pixels = new Uint8Array(WIDTH * HEIGHT * 4),
    // Dots per letter, with a gap of one.
    across = letters.length * 6 - 1,
    size = Math.min((WIDTH - 34) / Math.max(across, 1), 5.1),
    left = (WIDTH - across * size) / 2,
    bottom = (HEIGHT - 7 * size) / 2;
  const dot = (column: number, row: number): number => {
    if (column < 0 || row < 0 || row > 6 || column % 6 === 5) return 0;
    const rows = LETTERS[letters[Math.floor(column / 6)] ?? ''];
    return rows ? (rows[row]! >> (4 - (column % 6))) & 1 : 0;
  };
  for (let j = 0; j < HEIGHT; j++)
    for (let i = 0; i < WIDTH; i++) {
      // Between the dots, so that their corners come out round.
      const x = (i + 0.5 - left) / size - 0.5,
        y = 6.5 - (j + 0.5 - bottom) / size,
        c = Math.floor(x),
        r = Math.floor(y),
        u = x - c,
        v = y - r;
      const near =
        (dot(c, r) * (1 - u) + dot(c + 1, r) * u) * (1 - v) + (dot(c, r + 1) * (1 - u) + dot(c + 1, r + 1) * u) * v;
      const edge = Math.min(i, j, WIDTH - 1 - i, HEIGHT - 1 - j),
        ink = Math.max(Math.min(1, Math.max(0, (near - 0.38) * 5)), edge >= 2 && edge < 4 ? 1 : 0);
      for (let k = 0; k < 3; k++) pixels[(j * WIDTH + i) * 4 + k] = PAPER[k]! + (INK[k]! - PAPER[k]!) * ink;
      pixels[(j * WIDTH + i) * 4 + 3] = 255;
    }
  const texture = new DataTexture(pixels, WIDTH, HEIGHT, RGBAFormat);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
