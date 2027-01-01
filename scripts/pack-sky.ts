/**
 * Packs the visible half of a Radiance .hdr sky into a small WebP for the playground:
 *   bun scripts/pack-sky.ts sky_4k.hdr examples/playground/models/sky.webp
 * Brightness is stored as its 2.4th root, up to MAX. Sky.ts undoes that. Needs ffmpeg.
 */
import { argv } from 'node:process';

const MAX = 2.5,
  BELOW = 1.5;
const [from, to] = argv.slice(2);
if (!from || !to) throw new Error('Usage: bun scripts/pack-sky.ts <sky.hdr> <sky.webp>');
const data = new Uint8Array(await Bun.file(from).arrayBuffer());
let at = 0;
const line = (): string => {
  const end = data.indexOf(10, at),
    text = new TextDecoder().decode(data.subarray(at, end));
  at = end + 1;
  return text.trim();
};
while (line() !== '');
const [, height, , width] = line().split(' ').map(Number) as [number, number, number, number];
const rows = Math.round((height * (90 + BELOW)) / 180),
  row = new Uint8Array(width * 4),
  out = new Uint8Array(width * rows * 3);
let sun = { light: 0, u: 0, elevation: 0 };
for (let y = 0; y < rows; y++) {
  // Every row starts with four bytes, then holds its red, green, blue and exponent, each packed by repeats.
  at += 4;
  for (let c = 0; c < 4; c++)
    for (let x = 0; x < width;) {
      const n = data[at++]!;
      if (n > 128) {
        row.fill(data[at++]!, c * width + x, c * width + x + n - 128);
        x += n - 128;
      } else {
        row.set(data.subarray(at, at + n), c * width + x);
        at += n;
        x += n;
      }
    }
  for (let x = 0; x < width; x++) {
    const scale = 2 ** (row[3 * width + x]! - 136),
      rgb = [0, 1, 2].map((c) => row[c * width + x]! * scale) as [number, number, number],
      light = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    if (light > sun.light) sun = { light, u: (x + 0.5) / width, elevation: 90 - (180 * (y + 0.5)) / height };
    rgb.forEach((v, c) => (out[(y * width + x) * 3 + c] = Math.round(255 * Math.min(1, v / MAX) ** (1 / 2.4))));
  }
}
const input = `-f rawvideo -pix_fmt rgb24 -s ${width}x${rows} -i -`,
  output = '-c:v libwebp -quality 90 -compression_level 6';
const ffmpeg = Bun.spawn(['ffmpeg', '-v', 'error', '-y', ...input.split(' '), ...output.split(' '), to], {
  stdin: out,
  stdout: 'inherit',
  stderr: 'inherit',
});
if ((await ffmpeg.exited) !== 0) throw new Error('ffmpeg could not write the picture');
console.log(`${width} x ${rows}, ${(Bun.file(to).size / 1024).toFixed(0)} KB, sun at`, sun);
