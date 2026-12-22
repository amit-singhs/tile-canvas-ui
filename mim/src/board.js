/**
 * Board access for the canvas-ui mim.
 *
 * Two modes, chosen by the BOARD_STATE_URL environment variable:
 *
 *   live  BOARD_STATE_URL is set -> every call is forwarded to the board-state
 *         mim on the mesh, which is the single source of truth for the board,
 *         the tile inventory and the leases. This mim keeps no board state.
 *
 *   demo  BOARD_STATE_URL is not set -> the build is simulated inside this mim
 *         so the UI can be used, shown and developed before board-state and the
 *         arm mims exist. The simulation is time-based and stored in mimOE
 *         storage, so it needs no background loop (mims are invoked per request).
 *
 * The UI is identical in both modes; it only shows a different badge.
 */

import {
  now, tileSeconds, demoArmCount, makeDemoArms, advance, newDemoJob, publicJob, publicArms
} from '../../shared/demo-engine.js';

var JOB_KEY = 'canvas-job';

function loadJob(context) {
  return Promise.resolve(context.storage.getItem(JOB_KEY)).then(function (raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  });
}

function saveJob(context, job) {
  if (job === null) return Promise.resolve(context.storage.removeItem(JOB_KEY));
  return Promise.resolve(context.storage.setItem(JOB_KEY, JSON.stringify(job)));
}

/* ───────────────────────────── public API ───────────────────────────── */

export function isLive(env) { return !!(env && env.BOARD_STATE_URL); }

/** Combined view for the UI: mode, current job, arms on the mesh. */
export function snapshot(context) {
  var env = context.env || {};
  if (isLive(env)) {
    return httpJson(context, 'GET', liveBase(env) + '/state').then(function (s) {
      return { mode: 'live', job: (s && s.job) || null, arms: (s && s.arms) || [] };
    });
  }
  return loadJob(context).then(function (job) {
    if (!job) return { mode: 'demo', job: null, arms: makeDemoArms(demoArmCount(env)) };
    var before = JSON.stringify(job);
    advance(job, now(), tileSeconds(env));
    var out = { mode: 'demo', job: publicJob(job), arms: publicArms(job) };
    if (JSON.stringify(job) !== before) return saveJob(context, job).then(function () { return out; });
    return out;
  });
}

/** Send a design to the mesh. design = { size, cells[] }. */
export function startJob(context, design) {
  var env = context.env || {};
  if (isLive(env)) return httpJson(context, 'POST', liveBase(env) + '/jobs', design);
  return saveJob(context, newDemoJob(env, design)).then(function () { return { ok: true }; });
}

/** Cancel the current build. */
export function stopJob(context) {
  var env = context.env || {};
  if (isLive(env)) return httpJson(context, 'DELETE', liveBase(env) + '/jobs/current');
  return saveJob(context, null).then(function () { return { ok: true }; });
}

/** Demo only: take an arm offline or bring one back, to rehearse failover. */
export function demoArm(context, armId, action) {
  if (isLive(context.env || {})) return Promise.reject(new Error('Not available in live mode.'));
  return loadJob(context).then(function (job) {
    if (!job) throw new Error('No build is running.');
    for (var i = 0; i < job.arms.length; i++) {
      if (job.arms[i].id === armId) {
        if (action === 'drop') {
          if (job.arms[i].cell !== null) job.cells[job.arms[i].cell].status = 'pending';
          job.arms[i].status = 'down';
          job.arms[i].cell = null;
        } else {
          job.arms[i].status = 'idle';
          job.arms[i].busyUntil = now();
        }
        return saveJob(context, job).then(function () { return { ok: true }; });
      }
    }
    throw new Error('Unknown arm: ' + armId);
  });
}
