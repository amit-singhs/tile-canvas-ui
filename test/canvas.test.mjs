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

test('the grid and the design can never disagree', async () => {
  // Regression: the poller used to follow a job onto a different grid size
  // without resizing the design, so the next send posted a cell count that
  // could not match and board-state rejected it.
  const ctx = fresh();
  for (const size of [4, 8, 16]) {
    const cells = Array(size * size).fill(0);
    cells[0] = 1;
    const r = await call(ctx, 'POST', '/job', { size, cells });
    assert.equal(r.status, 202, `${size}x${size} accepted`);
    await call(ctx, 'DELETE', '/job');
  }
  // and a mismatched payload is still refused, loudly
  const bad = await call(ctx, 'POST', '/job', { size: 4, cells: Array(64).fill(1) });
  assert.equal(bad.status, 400);
  assert.match(JSON.parse(bad.body).error, /exactly 16 entries/);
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

// A board-state that answered a probe and then vanished used to leave the UI
// claiming there were no arms on the mesh while arms were still drawn, and the
// send button did nothing at all. The cached address survived restarts, so the
// UI stayed broken until the file was deleted by hand.
function poisoned() {
  const file = path.join(os.tmpdir(), `canvas-stale-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    'canvas-connection-cache': JSON.stringify({
      at: Date.now() / 1000,
      conn: { source: 'local', url: 'http://127.0.0.1:8096/api/board-state/v1', name: 'On this machine' },
    }),
  }));
  return createContext({ env: { DEMO_ARMS: '2', DEMO_TILE_SECONDS: '0.02' }, storageFile: file, httpPort: 0 });
}

test('falls back to a working demo bench when a cached board-state has gone away', async () => {
  const ctx = poisoned();
  const snap = json(await call(ctx, 'GET', '/snapshot'));
  assert.equal(snap.mode, 'demo');
  assert.ok(snap.arms.length > 0, 'the demo bench must still have arms');
  assert.ok(snap.connection.error, 'and the UI must be told the mesh address failed');
});

test('still accepts a design when the cached board-state has gone away', async () => {
  const ctx = poisoned();
  const res = await call(ctx, 'POST', '/job', design);
  assert.ok(res.status < 400, `send must answer, got ${res.status}`);

  let placed = 0;
  for (let i = 0; i < 400 && placed < tiles; i++) {
    await new Promise((r) => setTimeout(r, 10));
    placed = (json(await call(ctx, 'GET', '/snapshot')).job || {}).placed || 0;
  }
  assert.equal(placed, tiles, 'the build must actually run');
});


// The 3D arm is drawn from the same lengths the solver plans with -- the real
// SO-101's, from its URDF. If they ever disagree the arm on screen reaches for
// a different place than the arm in the world. Reference poses and fingertip
// positions below come from so101-ros/so101_skills/kinematics.py.
const FK_REFERENCE = [{"joints": [90, -20.0, 70.0, 98.0, 0.0], "tcp_mm": [0.0, 178.61, 177.2]}, {"joints": [0, 0, 0, 0, 0], "tcp_mm": [30.4, 0.0, 527.0]}, {"joints": [30, -40, 70, 60, 35], "tcp_mm": [158.25, 91.37, 322.37]}, {"joints": [14.0362, 26.4274, 86.7245, 66.8481, -20], "tcp_mm": [200.0, 50.0, 8.0]}, {"joints": [-32.0054, 12.788, 88.0234, 79.1887, 30], "tcp_mm": [160.0, -100.0, 45.0]}, {"joints": [0.0, 48.4278, 51.8874, 79.6849, 0.0], "tcp_mm": [250.0, 0.0, 10.0]}];

test('the 3D arm puts its fingertips exactly where the solver does', async () => {
  // the real SO-101, built from its URDF; the solver's planar model of it
  // agrees to about a millimetre
  const { buildArm } = await import('../web/so101-arm.js');
  for (const { joints, tcp_mm } of FK_REFERENCE) {
    const arm = buildArm(0x12a594);
    arm.setAngles(joints);
    arm.root.updateMatrixWorld(true);
    const p = arm.tcpWorld();
    const off = Math.hypot(p.x * 1000 - tcp_mm[0], p.y * 1000 - tcp_mm[1], p.z * 1000 - tcp_mm[2]);
    assert.ok(off < 1.0, `pose ${joints.join(',')}: drawn ${off.toFixed(1)} mm from where the solver puts it`);
  }
});

test('the arm drawn from URDF joint states is the arm the solver means', async () => {
  // /joint_states (real arm or simulator) carries URDF angles; the viewer
  // draws them unconverted, and they must land on the same fingertip.
  const { buildArm, MAP } = await import('../web/so101-arm.js');
  const names = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll'];
  for (const { joints, tcp_mm } of FK_REFERENCE) {
    const urdf = {};
    names.forEach((n, i) => { urdf[n] = MAP[n][0] * (joints[i] - MAP[n][1]); });
    const arm = buildArm(0x12a594);
    arm.setUrdf(urdf);
    arm.root.updateMatrixWorld(true);
    const p = arm.tcpWorld();
    const off = Math.hypot(p.x * 1000 - tcp_mm[0], p.y * 1000 - tcp_mm[1], p.z * 1000 - tcp_mm[2]);
    assert.ok(off < 1.0, `URDF pose for ${joints.join(',')}: ${off.toFixed(1)} mm off`);
  }
});

test('the empty-state card really disappears when hidden', () => {
  const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  // .table-empty sets display:flex, which beats the browser's own [hidden] rule
  // unless this guard is present -- the card sat over working arms for days.
  assert.match(html, /\[hidden\]\{display:none!important\}/);
});
