/**
 * Local runtime for the canvas-ui mim.
 *
 * Runs the exact code that ships to mimOE, inside a mimOE-compatible context,
 * so you can develop and demo without installing mimOE.
 *
 *   node dev-server/server.js [--port 8097] [--board-state <url>] [--demo-arms 2] [--fresh]
 */
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, invokeMim, loadMimHandler } from './mimoe-context.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PREFIX = '/api/canvas-ui/v1';

function parseArgs(argv) {
  const o = { port: 8097, fresh: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') o.port = parseInt(argv[++i], 10);
    else if (a === '--board-state') o.boardState = argv[++i];
    else if (a === '--demo-arms') o.demoArms = argv[++i];
    else if (a === '--fresh') o.fresh = true;
  }
  return o;
}

const opts = parseArgs(process.argv.slice(2));
const dataDir = path.join(root, '.data');
const storageFile = path.join(dataDir, `canvas-${opts.port}.json`);
if (opts.fresh) { try { fs.unlinkSync(storageFile); } catch {
    // where a file cannot be deleted, empty it instead
    try { if (fs.existsSync(storageFile)) fs.writeFileSync(storageFile, '{}'); } catch { /* nothing to clear */ }
  } }

const uiFile = path.join(root, 'mim', 'src', 'ui.js');
if (!fs.existsSync(uiFile)) {
  console.error('mim/src/ui.js is missing. Run:  npm run build:ui');
  process.exit(1);
}

const context = createContext({
  env: {
    BOARD_STATE_URL: opts.boardState || process.env.BOARD_STATE_URL || '',
    DEMO_ARMS: opts.demoArms || process.env.DEMO_ARMS || '2',
  },
  storageFile,
  httpPort: opts.port,
});

const handler = await loadMimHandler(pathToFileURL(path.join(root, 'mim', 'src', 'index.js')).href);

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');

  // Accept both the mimOE path and a bare path, so http://localhost:PORT/ works.
  let url = req.url;
  if (!url.startsWith(API_PREFIX)) url = API_PREFIX + (url === '/' ? '' : url);

  // An exception here used to reject this handler's promise and leave the
  // request hanging, so a failure inside the mim looked like a dead button.
  try {
    const out = await invokeMim(handler, context, { method: req.method, url, headers: req.headers, body });
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  } catch (err) {
    console.error(`\n  ${req.method} ${req.url} failed:\n${(err && err.stack) || err}\n`);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: (err && err.message) || 'the mim threw' }));
  }
});

server.listen(opts.port, () => {
  const base = `http://localhost:${opts.port}`;
  console.log('');
  console.log('  Tile Canvas');
  console.log(`  UI            : ${base}/`);
  console.log(`  API           : ${base}${API_PREFIX}`);
  console.log(`  Board state   : ${context.env.BOARD_STATE_URL || 'demo mode (simulated in this mim)'}`);
  console.log('');
  console.log('  Ctrl+C to stop.');
  console.log('');
});

process.on('SIGINT', () => { context.storage.flush?.(); process.exit(0); });
