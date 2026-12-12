import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { rook } from 'rooklang/bun';

await rm('dist', { recursive: true, force: true });
async function buildFrontend(directory = '') {
  const frontend = await Bun.build({
    entrypoints: [`src/client/${directory}index.html`],
    outdir: `dist/${directory}`,
    target: 'browser',
    publicPath: './',
    external: ['./snow-webgl.js'],
    plugins: [
      {
        name: 'rook-runtime-paths',
        setup(build) {
          // The Rook Bun plugin emits file URLs for its runtime helpers.
          build.onResolve({ filter: /^file:.*\/rooklang\/src\/runtime\// }, ({ path }) => ({ path: fileURLToPath(path) }));
        },
      },
      rook({ markup: true }),
    ],
    define: { 'process.env.PARTY_API': JSON.stringify(Bun.env.PARTY_API ?? '') },
  });
  if (!frontend.success) throw new AggregateError(frontend.logs, `Frontend build failed for /${directory}`);
  if (directory) {
    const endpoint = Bun.env.PARTY_API ? new URL(Bun.env.PARTY_API).origin : '';
    const policy = `default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; img-src 'self' blob:; connect-src 'self' ${endpoint}`;
    const path = `dist/${directory}index.html`;
    const content = await readFile(path, 'utf8');
    await writeFile(path, content.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${policy}">`));
  }
}
await Promise.all([buildFrontend(), buildFrontend('answers/'), buildFrontend('solutions/')]);

const snow = await Bun.build({
  entrypoints: ['design/snow-webgl.js'],
  outdir: 'dist',
  target: 'browser',
  naming: 'snow-webgl.js',
  minify: true,
});
if (!snow.success) throw new AggregateError(snow.logs, 'WebGL build failed');

const html = await readFile('dist/index.html', 'utf8');
await Promise.all([
  writeFile('dist/index.html', html.replace('</head>', '<link rel="modulepreload" href="./snow-webgl.js"></head>')),
  writeFile('dist/.nojekyll', ''),
  copyFile('src/client/assets/album.jpg', 'dist/album.jpg'),
]);
