// Adds the files that tsc does not make: the standalone worklet and the JSON Schema.
import { carConfigJsonSchema } from '../src/config/index.js';

await Bun.$`bun scripts/build-worklet.ts --dist`.cwd(Bun.fileURLToPath(new URL('..', import.meta.url)));
await Bun.file(new URL('../dist/schema.json', import.meta.url)).write(
  `${JSON.stringify(carConfigJsonSchema(), null, 2)}\n`,
);
