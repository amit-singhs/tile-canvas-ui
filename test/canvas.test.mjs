/** Tests the mim the way mimOE calls it: one handler, one request at a time. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, invokeMim, loadMimHandler } from '../dev-server/mimoe-context.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = '/api/canvas-ui/v1';

if (!fs.existsSync(path.join(root, 'mim/src/ui.js'))) {
  throw new Error('mim/src/ui.js is missing. Run: npm run build:ui');
}

const handler = await loadMimHandler(pathToFileURL(path.join(root, 'mim/src/index.js')).href);

function fresh(env = {}) {
  const file = path.join(os.tmpdir(), `canvas-test-${Math.random().toString(36).slice(2)}.json`);
  return createContext({ env: { DEMO_ARMS: '2', DEMO_TILE_SECONDS: '0.02', ...env }, storageFile: file, httpPort: 0 });
}
const call = (ctx, method, p, body) =>
  invokeMim(handler, ctx, { method, url: BASE + p, body: body === undefined ? '' : JSON.stringify(body) });
const json = (r) => JSON.parse(r.body);

const HEART = ['........', '.11..11.', '1111111.', '1111111.', '.11111..', '..111...', '...1....', '........'];
const design = { size: 8, cells: HEART.flatMap((r) => [...r].map((c) => (c === '.' ? 0 : +c))) };
const tiles = design.cells.filter(Boolean).length;

test('serves the UI as one self-contained page', async () => {
  const r = await call(fresh(), 'GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.headers['Content-Type'], /text\/html/);
  assert.match(r.body, /Tile Canvas/);
  assert.doesNotMatch(r.body, /src="https?:/, 'the page must not load anything from the internet');
});

test('healthcheck and config report demo mode when BOARD_STATE_URL is unset', async () => {
  const ctx = fresh();
  assert.equal(json(await call(ctx, 'GET', '/healthcheck')).mode, 'demo');
  assert.equal(json(await call(ctx, 'GET', '/config')).mode, 'demo');
});

test('rejects malformed designs', async () => {
  const ctx = fresh();
  for (const [body, why] of [
    [{ size: 8, cells: Array(64).fill(0) }, 'empty design'],
    [{ size: 8, cells: [1, 2, 3] }, 'wrong cell count'],
    [{ size: 4, cells: Array(16).fill(99) }, 'palette id out of range'],
    [{ size: 99, cells: [] }, 'grid too large'],
  ]) {
    const r = await call(ctx, 'POST', '/job', body);
    assert.equal(r.status, 400, why);
    assert.ok(json(r).error);
  }
});

test('a build runs to completion and every tile is accounted for', async () => {
  const ctx = fresh();
  assert.equal((await call(ctx, 'POST', '/job', design)).status, 202);

  let job, arms, guard = 0;
  do {
    const s = json(await call(ctx, 'GET', '/snapshot'));
    job = s.job; arms = s.arms;
    assert.ok(job.placed <= job.total, 'placed never exceeds total');
    if (!job.done) await new Promise((r) => setTimeout(r, 15));
  } while (!job.done && ++guard < 400);

  assert.ok(job.done, 'build finished');
  assert.equal(job.total, tiles);
  assert.equal(job.placed, tiles);
  assert.equal(arms.reduce((n, a) => n + a.placed, 0), tiles, 'arm counts sum to the total');
  assert.equal(job.cells.filter((c) => c.colour && c.status !== 'placed').length, 0);
});

test('a cell held by a lost arm goes back into the pool', async () => {
  const ctx = fresh();
  await call(ctx, 'POST', '/job', design);
  await call(ctx, 'GET', '/snapshot');

  const before = json(await call(ctx, 'GET', '/snapshot'));
  const victim = before.arms.find((a) => a.status === 'working');
  assert.ok(victim, 'an arm is working');

  await call(ctx, 'POST', '/demo/arm', { arm: victim.id, action: 'drop' });
  const after = json(await call(ctx, 'GET', '/snapshot'));
  assert.equal(after.arms.find((a) => a.id === victim.id).status, 'down');

  // the survivor finishes the whole design on its own
  let job, guard = 0;
  do {
    job = json(await call(ctx, 'GET', '/snapshot')).job;
    if (!job.done) await new Promise((r) => setTimeout(r, 15));
  } while (!job.done && ++guard < 600);
  assert.ok(job.done, 'the remaining arm completed the build');
  assert.equal(job.placed, tiles);
});

test('stopping a build clears it', async () => {
  const ctx = fresh();
  await call(ctx, 'POST', '/job', design);
  assert.equal((await call(ctx, 'DELETE', '/job')).status, 200);
  assert.equal(json(await call(ctx, 'GET', '/snapshot')).job, null);
});

test('one arm also completes the design', async () => {
  const ctx = fresh({ DEMO_ARMS: '1' });
  await call(ctx, 'POST', '/job', design);
  let job, guard = 0;
  do {
    job = json(await call(ctx, 'GET', '/snapshot')).job;
    if (!job.done) await new Promise((r) => setTimeout(r, 15));
  } while (!job.done && ++guard < 800);
  assert.equal(job.placed, tiles);
});
