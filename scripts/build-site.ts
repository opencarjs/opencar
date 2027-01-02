/** Builds the playground and the examples into one website: the playground at /, each example at /its-name/. */
import { copyFileSync, cpSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url)),
  examples = path('../examples'),
  outdir = path('../examples/playground/dist');

rmSync(outdir, { recursive: true, force: true });
const others = readdirSync(examples, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !['playground', 'newyork'].includes(entry.name))
  .map((entry) => `${examples}/${entry.name}/index.html`);
const define = { 'process.env.NODE_ENV': '"production"' };
await Bun.build({ entrypoints: [`${examples}/playground/index.html`], outdir, minify: true, define });
await Bun.build({ entrypoints: others, root: examples, outdir, publicPath: '/', minify: true, define });
// The city loads its modules one by one and three from a CDN, so the taxi has to share that copy.
cpSync(`${examples}/newyork/city`, `${outdir}/newyork`, { recursive: true });
const taxi = await Bun.build({
  entrypoints: [`${examples}/newyork/taxi.ts`],
  outdir: `${outdir}/newyork`,
  external: ['three', 'three/*'],
  minify: true,
  define,
});
if (!taxi.success) throw new AggregateError(taxi.logs, 'Could not build the taxi');
// Other sites show these: the card next to links, the other two in the README. Their addresses have to stay the same.
for (const picture of ['card.jpg', 'banner.jpg', 'cars.jpg'])
  copyFileSync(`${examples}/playground/${picture}`, `${outdir}/${picture}`);
console.log(`Built the playground, ${others.length} examples and New York`);
