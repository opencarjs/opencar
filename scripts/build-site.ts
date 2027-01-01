/** Builds the playground and the examples into one website: the playground at /, each example at /its-name/. */
import { copyFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url)),
  examples = path('../examples'),
  outdir = path('../examples/playground/dist');

rmSync(outdir, { recursive: true, force: true });
const others = readdirSync(examples, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== 'playground')
  .map((entry) => `${examples}/${entry.name}/index.html`);
const define = { 'process.env.NODE_ENV': '"production"' };
await Bun.build({ entrypoints: [`${examples}/playground/index.html`], outdir, minify: true, define });
await Bun.build({ entrypoints: others, root: examples, outdir, publicPath: '/', minify: true, define });
// The picture that other sites show next to a link. Its address has to stay the same.
copyFileSync(`${examples}/playground/card.jpg`, `${outdir}/card.jpg`);
console.log(`Built the playground and ${others.length} examples`);
