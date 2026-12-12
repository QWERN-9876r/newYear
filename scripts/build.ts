import { copyFile, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { rook } from 'rooklang/bun';

await rm('dist', { recursive: true, force: true });
async function buildFrontend(directory = '') {
  const frontend = await Bun.build({
    entrypoints: [`src/client/${directory}index.html`],
    outdir: `dist/${directory}`,
    target: 'browser',
    publicPath: './',
    external: ['./snow-webgl.js', '../snow-webgl.js'],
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
  const path = `dist/${directory}index.html`;
  const assetBase = directory ? '../' : './';
  const headLinks = [
    `<link rel="icon" type="image/png" sizes="32x32" href="${assetBase}icons/favicon-32.png">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${assetBase}icons/apple-touch-icon.png">`,
    `<link rel="manifest" href="${assetBase}icons/manifest.webmanifest">`,
    `<link rel="modulepreload" href="${assetBase}snow-webgl.js">`,
  ].join('\n');
  let content = (await readFile(path, 'utf8')).replace('</head>', `${headLinks}\n</head>`);
  if (directory) {
    const endpoint = Bun.env.PARTY_API ? new URL(Bun.env.PARTY_API).origin : '';
    const policy = `default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; img-src 'self' blob:; connect-src 'self' ${endpoint}`;
    content = content.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${policy}">`);
  }
  await writeFile(path, content);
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

await Promise.all([
  writeFile('dist/.nojekyll', ''),
  copyFile('src/client/assets/album.jpg', 'dist/album.jpg'),
  cp('src/client/assets/icons', 'dist/icons', { recursive: true }),
]);
