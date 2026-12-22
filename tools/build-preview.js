#!/usr/bin/env node
/**
 * Build the static preview: preview/index.html.
 *
 * One self-contained file with no backend, for sharing a link with someone who
 * just wants to see and try the UI. It runs the same demo engine the mim runs,
 * in the browser, so it behaves like a local run.
 *
 * It is NOT the product: there is no mesh and no board-state behind it. The
 * header says "Preview" so nobody mistakes it for live robots.
 *
 *   npm run build:preview     then deploy preview/ to any static host
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHtml } from './build-ui.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'preview');

const { html: base, logo } = buildHtml();

// The engine, as plain browser script: strip ES module syntax, expose one global.
const engine = fs.readFileSync(path.join(root, 'shared', 'demo-engine.js'), 'utf8')
  .replace(/^export /gm, '');
const names = [...engine.matchAll(/^function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
const engineScript =
  'var DEMO = (function () {\n' + engine
  + '\nreturn {' + names.map((n) => `${n}: ${n}`).join(', ') + '};\n})();';

const shim = fs.readFileSync(path.join(root, 'web', 'preview-shim.js'), 'utf8');

let html = base
  .replace('<script>', () => `<script>\n${engineScript}\n${shim}\n</script>\n<script>`)
  .replace('<title>Tile Canvas</title>', '<title>Tile Canvas — preview</title>');

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'index.html'), html);
fs.writeFileSync(path.join(outDir, 'robots.txt'), 'User-agent: *\nDisallow: /\n');

console.log(`preview/index.html  ${(html.length / 1024).toFixed(1)} kB`
  + (logo.from ? `  (logo: ${logo.from})` : '  (no brand logo)')
  + '\nDeploy the preview/ folder to any static host. No backend, no build step.');
