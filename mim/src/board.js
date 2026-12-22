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
import { resolve as resolveConnection, forget } from './connection.js';

var JOB_KEY = 'canvas-job';

/* ───────────────────────────── live mode ───────────────────────────── */

/** mimOE's HTTP client is callback-based; wrap one call in a promise. */
function httpJson(context, method, url, body) {
  return new Promise(function (resolve, reject) {
    context.http.request({
      url: url,
      type: method,
      headers: { 'Content-Type': 'application/json' },
      data: body === undefined ? undefined : JSON.stringify(body),
      success: function (r) {
        var text = r && r.data;
        if (!text) { resolve(null); return; }
        try { resolve(JSON.parse(text)); } catch (e) { resolve(null); }
      },
      error: function (e) { reject(new Error((e && (e.message || e.content)) || 'request failed')); }
    });
  });
}

/**
 * Where board-state is. connection.js works that out: something set by hand in
 * the UI, a URL pinned at deploy time, mimOE link-local discovery, or a
 * board-state answering on this machine. Nothing has to be configured for the
 * ordinary cases.
 */
function liveBase(context) {
  return resolveConnection(context).then(function (conn) {
    if (!conn || !conn.url) throw new Error('No board-state connected.');
    return conn.url;
  });
}

/* ───────────────────────────── demo mode ───────────────────────────── */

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

/** Kept for callers that only have env; the real answer comes from connection.js. */
export function isLive(env) { return !!(env && env.BOARD_STATE_URL); }

/** Combined view for the UI: mode, current job, arms on the mesh. */
export function snapshot(context) {
  var env = context.env || {};
  return resolveConnection(context).then(function (conn) {
    if (conn && conn.url && !conn.error) {
      return httpJson(context, 'GET', conn.url + '/state').then(function (s) {
        return { mode: 'live', connection: conn, job: (s && s.job) || null, arms: (s && s.arms) || [] };
      }, function (e) {
        // it answered the probe but not now: drop the cache so recovery is quick
        return forget(context).then(function () {
          return { mode: 'demo', connection: { source: conn.source, url: conn.url, name: conn.name, error: e.message }, job: null, arms: [] };
        });
      });
    }
    return demoSnapshot(context, env, conn);
  });
}

function demoSnapshot(context, env, conn) {
  return loadJob(context).then(function (job) {
    if (!job) return { mode: 'demo', connection: conn || null, job: null, arms: makeDemoArms(demoArmCount(env)) };
    var before = JSON.stringify(job);
    advance(job, now(), tileSeconds(env));
    var out = { mode: 'demo', connection: conn || null, job: publicJob(job), arms: publicArms(job) };
    if (JSON.stringify(job) !== before) return saveJob(context, job).then(function () { return out; });
    return out;
  });
}

/** Send a design to the mesh. design = { size, cells[] }. */
export function startJob(context, design) {
  var env = context.env || {};
  return resolveConnection(context).then(function (conn) {
    if (conn && conn.url && !conn.error) return httpJson(context, 'POST', conn.url + '/jobs', design);
    return saveJob(context, newDemoJob(env, design)).then(function () { return { ok: true, demo: true }; });
  });
}

/** Cancel the current build. */
export function stopJob(context) {
  return resolveConnection(context).then(function (conn) {
    if (conn && conn.url && !conn.error) return httpJson(context, 'DELETE', conn.url + '/jobs/current');
    return saveJob(context, null).then(function () { return { ok: true }; });
  });
}

/** Demo only: take an arm offline or bring one back, to rehearse failover. */
export function demoArm(context, armId, action) {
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
