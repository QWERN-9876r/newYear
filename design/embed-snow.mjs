import { readFile, writeFile } from 'node:fs/promises';

const source = await readFile(new URL('snow-webgl.js', import.meta.url), 'utf8');
const renderer = source.replace(/^export /m, '').trimEnd();
const start = '<!-- BEGIN EMBEDDED WEBGL SNOW -->';
const end = '<!-- END EMBEDDED WEBGL SNOW -->';
const block = `${start}\n<script>\n${renderer}\n</script>\n${end}`;

for (const name of ['new-year-round.html', 'new-year-games.html']) {
  const file = new URL(name, import.meta.url);
  const html = await readFile(file, 'utf8');
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Missing WebGL snow markers in ${name}`);
  const updated = html.slice(0, from) + block + html.slice(to + end.length);
  if (process.argv.includes('--check')) {
    if (updated !== html) throw new Error(`Run node design/embed-snow.mjs to update ${name}`);
  } else if (updated !== html) {
    await writeFile(file, updated);
  }
}
