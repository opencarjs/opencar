import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';

const SIZE = 128;

/** Lumpy noise that can be tiled, two different ones in red and green. For smoke, and for the grain of skid marks. */
export function createNoise(): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
  for (const channel of [0, 1]) {
    const sum = new Float32Array(SIZE * SIZE);
    for (const [cells, share] of [
      [4, 0.5],
      [8, 0.27],
      [16, 0.15],
      [32, 0.08],
    ] as const)
      addNoise(sum, cells, share);
    sum.forEach((value, i) => (data[i * 4 + channel] = value * 255));
  }
  const texture = new DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function addNoise(sum: Float32Array, cells: number, share: number): void {
  const heights = Float32Array.from({ length: cells * cells }, () => Math.random()),
    smooth = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = (x / SIZE) * cells,
        v = (y / SIZE) * cells,
        i = Math.floor(u),
        j = Math.floor(v),
        a = smooth(u - i),
        b = smooth(v - j);
      const at = (di: number, dj: number): number => heights[((j + dj) % cells) * cells + ((i + di) % cells)]!;
      sum[y * SIZE + x]! +=
        share * ((at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b);
    }
}
