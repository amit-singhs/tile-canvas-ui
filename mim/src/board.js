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
import { findArmAgents } from './discovery.js';

var JOB_KEY = 'canvas-job';

/* ───────────────────────────── live mode ───────────────────────────── */

/** mimOE's HTTP client is callback-based; wrap one call in a promise. */
function httpJson(context, method, url, body) {
  return new Promise(function (resolve, reject) {
    context.http.request({
      url: url,
      type: method,
      // A board-state that has gone away must not hang the UI. Without this a
      // single unreachable host wedges every poll and every button.
      timeout: 3000,
      headers: { 'Content-Type': 'application/json' },
      data: body === undefined ? undefined : JSON.stringify(body),
      success: function (r) {
        var text = r && r.data;
        if (!text) { resolve(null); return; }
        try { resolve(JSON.parse(text)); } catch (e) { resolve(null); }
      },
      error: function (e) {
        // Keep the status and board-state's own words: a 4xx is board-state
        // refusing something, which must reach the person, not be mistaken for
        // a dead link and quietly turned into a demo build.
        var text = (e && (e.message || e.content)) || 'request failed';
        var said = null;
        try { said = JSON.parse(text).error || null; } catch (x) { /* not json */ }
        var err = new Error(said || text);
        err.status = e && e.statusCode;
        err.refused = !!(err.status >= 400 && err.status < 500);
        reject(err);
      }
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

/**
 * Ask each arm agent where its joints are right now.
 *
 * board-state owns the world but not the arms: each agent reads its own joint
 * angles from its ROS side. One round of calls per snapshot, in parallel, and a
 * silent arm simply has no pose rather than breaking the view.
 */
function withPoses(context, out) {
  var agents = (out.arms || []).filter(function (a) { return a.agent; });
  if (!agents.length) {
    // No agent URLs in the roster: ask discovery instead.
    return findArmAgents(context).then(function (hits) {
      return gatherPoses(context, out, hits.map(function (h) {
        return { id: null, url: h.baseUrl };
      }));
    }, function () { return out; });
  }
  return gatherPoses(context, out, agents.map(function (a) { return { id: a.id, url: a.agent }; }));
}

function gatherPoses(context, out, targets) {
  if (!targets.length) return Promise.resolve(out);
  var calls = targets.map(function (t) {
    return httpJson(context, 'GET', t.url + '/pose')
      .then(function (p) { return p; }, function () { return null; });
  });
  return Promise.all(calls).then(function (poses) {
    var byId = {};
    for (var i = 0; i < poses.length; i++) {
      if (poses[i] && poses[i].arm) byId[poses[i].arm] = poses[i];
    }
    out.arms = (out.arms || []).map(function (a) {
      var p = byId[a.id];
      if (!p) return a;
      return Object.assign({}, a, {
        links_mm: p.links_mm || null,
        joints_deg: p.joints_deg || null,
        tcp_mm: p.tcp_mm || null,
        holding: !!p.holding,
        held: p.held || null,
        gripper_deg: typeof p.gripper_deg === 'number' ? p.gripper_deg : null,
        motion: p.motion || null,
        mount: a.mount || p.mount
      });
    });
    return out;
  }, function () { return out; });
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
        var out = { mode: 'live', connection: conn, job: (s && s.job) || null,
                    arms: (s && s.arms) || [], stock: (s && s.stock) || null,
                    staging: (s && s.staging) || null,
                    workcell: (s && s.workcell) || null,
                    // the bench these arms make: largest grid, and how to set it up
                    bench: (s && s.bench) || null };
        // The arms themselves know where their joints are; board-state does not.
        // Gather the live poses so the table view can draw them.
        return withPoses(context, out);
      }, function (e) {
        // It answered the probe but not now. Drop the cache so recovery is
        // quick, then hand back a real demo bench — labelling the result
        // 'demo' while returning no arms and no job is what made the view say
        // there was nothing on the mesh while arms were still on screen.
        var broken = { source: conn.source, url: conn.url, name: conn.name, error: e.message };
        return forget(context).then(function () {
          return demoSnapshot(context, env, broken);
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
  function demo(why) {
    return saveJob(context, newDemoJob(env, design)).then(function () {
      return why ? { ok: true, demo: true, degraded: why } : { ok: true, demo: true };
    });
  }
  return resolveConnection(context).then(function (conn) {
    if (!(conn && conn.url && !conn.error)) return demo(null);
    return httpJson(context, 'POST', conn.url + '/jobs', design).then(function (r) {
      return r || { ok: true };
    }, function (e) {
      // Refused on purpose (it cannot be built on this bench): say so.
      if (e.refused) throw e;
      // The mesh took the design nowhere: build it here rather than leaving the
      // button looking broken.
      return forget(context).then(function () { return demo(e.message); });
    });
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
