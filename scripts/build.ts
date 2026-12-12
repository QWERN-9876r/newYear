import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { rook } from 'rooklang/bun';

await rm('dist', { recursive: true, force: true });
const frontend = await Bun.build({
  entrypoints: ['src/client/index.html'],
  outdir: 'dist',
  target: 'browser',
  publicPath: './',
  external: ['./snow-webgl.js'],
  plugins: [rook()],
  define: { 'process.env.PARTY_API': JSON.stringify(Bun.env.PARTY_API ?? '') },
});
if (!frontend.success) throw new AggregateError(frontend.logs, 'Frontend build failed');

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
  copyFile('src/client/assets/sleigh.webp', 'dist/sleigh.webp'),
  copyFile('src/client/assets/album.jpg', 'dist/album.jpg'),
]);
