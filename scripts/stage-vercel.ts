import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rook } from 'rooklang/bun';

const staging = resolve(process.argv[2] ?? 'data/vercel-test');
await mkdir(staging, { recursive: true });

const build = await Bun.build({
  entrypoints: ['src/server/main.rk'],
  outdir: staging,
  naming: 'server.mjs',
  target: 'bun',
  packages: 'external',
  plugins: [
    {
      name: 'rook-runtime-paths',
      setup(build) {
        build.onResolve({ filter: /^file:.*\/rooklang\/src\/runtime\// }, ({ path }) => ({ path: fileURLToPath(path) }));
      },
    },
    rook(),
  ],
});
if (!build.success) throw new AggregateError(build.logs, 'Rook cloud build failed');

const { name, version, private: privatePackage, type, dependencies, devDependencies } = JSON.parse(await readFile('package.json', 'utf8'));
await Promise.all([
  writeFile(resolve(staging, 'package.json'), JSON.stringify({ name, version, private: privatePackage, type, dependencies, devDependencies }, null, 2) + '\n'),
  copyFile('bun.lock', resolve(staging, 'bun.lock')),
  cp('dist', resolve(staging, 'public'), { recursive: true }),
  writeFile(resolve(staging, 'vercel.json'), JSON.stringify({
    bunVersion: '1.4.x',
    framework: 'bun',
    functions: { 'server.mjs': { includeFiles: 'public/**' } },
    redirects: [
      { source: '/answers', destination: '/answers/', permanent: true },
      { source: '/solutions', destination: '/solutions/', permanent: true },
    ],
  }, null, 2) + '\n'),
  writeFile(resolve(staging, '.vercelignore'), '.env*\nnode_modules\ndata\n'),
]);
console.log(staging);
