#!/usr/bin/env node
/**
 * Build the static preview: a self-contained copy of the UI with no backend.
 *
 * Same page the mim serves, plus a shim that answers the API in the browser
 * using the same demo engine the mim runs. For sharing a link with someone who
 * wants to see and try the interface.
 *
 * It is NOT the product: there is no mesh and no board-state behind it, and the
 * header says "Preview" so nobody mistakes it for live robots.
 *
 *   npm run build:preview     then deploy preview/ to any static host
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHtml, buildAssets } from './build-ui.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'preview');

const { html: base, logo } = buildHtml();
const assets = buildAssets();

const engine = fs.readFileSync(path.join(root, 'shared', 'demo-engine.js'), 'utf8')
  .replace(/^export /gm, '');
const names = [...engine.matchAll(/^function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
const engineScript = 'var DEMO = (function () {\n' + engine
  + '\nreturn {' + names.map((n) => `${n}: ${n}`).join(', ') + '};\n})();';
const shim = fs.readFileSync(path.join(root, 'web', 'preview-shim.js'), 'utf8');

let html = base
  .replace('<script>', () => `<script>\n${engineScript}\n${shim}\n</script>\n<script>`)
  .replace('<title>Tile Canvas</title>', '<title>Tile Canvas — preview</title>');

// Clear the folder when we can. Some environments refuse deletes inside a
// synced folder; overwriting is enough, so do not fail the build over it.
try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* overwrite instead */ }
fs.mkdirSync(path.join(outDir, 'vendor'), { recursive: true });
fs.writeFileSync(path.join(outDir, 'index.html'), html);
fs.writeFileSync(path.join(outDir, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
// the ES modules sit beside the page, exactly as the mim serves them
for (const [rel, src] of Object.entries(assets)) {
  fs.writeFileSync(path.join(outDir, rel), src);
}

const total = Object.values(assets).reduce((n, s) => n + s.length, 0);
console.log(`preview/index.html  ${(html.length / 1024).toFixed(1)} kB`
  + (logo.from ? `  (logo: ${logo.from})` : '  (no brand logo)'));
console.log(`preview/*.js        ${(total / 1024).toFixed(1)} kB in ${Object.keys(assets).length} modules`);
console.log('Deploy the preview/ folder to any static host.');
