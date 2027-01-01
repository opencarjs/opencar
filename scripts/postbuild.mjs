// Adds the files that tsc does not make: the standalone worklet and the JSON Schema.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { carConfigJsonSchema } from '../dist/config/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
execFileSync(process.execPath, [`${root}scripts/build-worklet.mjs`, '--dist'], { stdio: 'inherit' });
writeFileSync(`${root}dist/schema.json`, `${JSON.stringify(carConfigJsonSchema(), null, 2)}\n`);
