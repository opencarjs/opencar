// Installs the packed library into an empty project, the way a user would, then type-checks and runs it there.
// Run `bun run build` first.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = Bun.fileURLToPath(new URL('..', import.meta.url));
const { name, devDependencies } = (await Bun.file(join(root, 'package.json')).json()) as {
  name: string;
  devDependencies: Record<string, string>;
};
const project = mkdtempSync(join(tmpdir(), 'opencar-consumer-'));
try {
  await Bun.$`bun pm pack --filename ${join(project, 'package.tgz')} --ignore-scripts --quiet`.cwd(root);
  await Bun.write(
    join(project, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { [name]: 'file:./package.tgz', three: devDependencies['three'] },
      devDependencies: { '@types/three': devDependencies['@types/three'], typescript: devDependencies['typescript'] },
    }),
  );
  await Bun.write(
    join(project, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        lib: ['ES2023', 'DOM'],
        types: [],
        strict: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
      },
      files: ['index.ts'],
    }),
  );
  await Bun.write(
    join(project, 'index.ts'),
    `import { Group, Mesh, PlaneGeometry } from 'three';
import { Car, MeshWorld, parseCarConfig, presets } from '${name}';
import schema from '${name}/schema.json' with { type: 'json' };

const ground = new Group().add(new Mesh(new PlaneGeometry(500, 500).rotateX(-Math.PI / 2)));
const car = new Car([presets.rally, { audio: { engine: { overrides: { exhaust: [{ length: 1.2 }] } } } }], { world: new MeshWorld(ground) });
car.input.throttle = 1;
for (let i = 0; i < 180; i++) car.update(1 / 60);
if (!(car.speed > 10)) throw new Error(\`The car only reached \${car.speed} m/s\`);
if (parseCarConfig({}).name !== schema.properties.name.default) throw new Error('The JSON Schema is out of date');
`,
  );
  await Bun.$`bun install --silent`.cwd(project);
  await Bun.$`bunx --no-install tsc`.cwd(project);
  await Bun.$`bun index.ts`.cwd(project);
  await Bun.$`node --input-type=module -e ${`await import('${name}')`}`.cwd(project);
  console.log('The package installs, type-checks and runs.');
} finally {
  rmSync(project, { recursive: true, force: true });
}
