/**
 * Working out where board-state is.
 *
 * Resolution order, first hit wins:
 *
 *   1. manual    someone set it in the UI; stored in this mim
 *   2. env       BOARD_STATE_URL was pinned at deploy time
 *   3. discovery mimOE link-local discovery found a board-state-v1 service
 *   4. local     a board-state answering on this machine (development)
 *   5. none      demo mode: the build is simulated in this mim
 *
 * Every candidate is probed before it is believed, so the UI can say what it is
 * connected to and where that came from, rather than showing a URL that may be
 * dead. The answer is cached briefly, because the UI polls about once a second
 * and probing every time would be wasteful.
 */
import { findBoardState, findService } from './discovery.js';

var OVERRIDE_KEY = 'canvas-connection';
var CACHE_KEY = 'canvas-connection-cache';
var CACHE_SECONDS = 12;        // re-check this often while things are healthy
var RETRY_SECONDS = 4;         // but give up on a dead connection sooner

/** Ports a board-state is likely to answer on during development. */
var LOCAL_CANDIDATES = [
  'http://127.0.0.1:8096/api/board-state/v1',   // its dev server
  'http://127.0.0.1:8083/api/board-state/v1'    // mimOE on this machine
];

function now() { return Date.now() / 1000; }

function clean(url) { return String(url || '').trim().replace(/\/+$/, ''); }

/** "http://192.168.1.42:8083/api/..." -> "192.168.1.42:8083", for a readable label. */
function hostOf(url) {
  var m = /^https?:\/\/([^/]+)/i.exec(String(url || ''));
  return m ? m[1] : 'board-state';
}

function getItem(context, key) {
  return Promise.resolve(context.storage.getItem(key)).then(function (raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  });
}

function setItem(context, key, value) {
  if (value === null) return Promise.resolve(context.storage.removeItem(key));
  return Promise.resolve(context.storage.setItem(key, JSON.stringify(value)));
}

/**
 * Is a board-state really answering there? Checks the service name too, so a
 * URL that happens to return JSON is not mistaken for the real thing.
 */
export function probe(context, url) {
  var target = clean(url);
  if (!target) return Promise.resolve({ ok: false, reason: 'No address given.' });
  return new Promise(function (resolve) {
    var settled = false;
    var done = function (v) { if (!settled) { settled = true; resolve(v); } };
    context.http.request({
      url: target + '/healthcheck',
      type: 'GET',
      // a probe is the one call that must always come back: it is what decides
      // whether anything else is worth trying
      timeout: 2000,
      headers: { Accept: 'application/json' },
      success: function (r) {
        var body = null;
        try { body = JSON.parse(r && r.data); } catch (e) { /* not json */ }
        if (!body || body.service !== 'board-state') {
          done({ ok: false, reason: 'Something answered there, but it is not a board-state.' });
          return;
        }
        done({ ok: true, url: target, version: body.version || null, arms: body.arms || 0, job: body.job || null });
      },
      error: function (e) {
        done({ ok: false, reason: 'Nothing answered: ' + ((e && (e.message || e.content)) || 'no response') });
      }
    });
  });
}

function firstThatAnswers(context, urls) {
  var i = 0;
  function next() {
    if (i >= urls.length) return Promise.resolve(null);
    var url = urls[i++];
    return probe(context, url).then(function (r) { return r.ok ? r : next(); });
  }
  return next();
}

/* ───────────────────────────── the override ───────────────────────────── */

export function getOverride(context) {
  return getItem(context, OVERRIDE_KEY).then(function (v) { return v && v.url ? clean(v.url) : null; });
}

/** Set by hand in the UI. Probed first, so a bad address is refused up front. */
export function setOverride(context, url) {
  var target = clean(url);
  if (!target) return Promise.reject(new Error('Enter the address of a board-state.'));
  if (!/^https?:\/\//i.test(target)) return Promise.reject(new Error('The address must start with http:// or https://'));
  return probe(context, target).then(function (r) {
    if (!r.ok) throw new Error(r.reason);
    return setItem(context, OVERRIDE_KEY, { url: target, at: now() })
      .then(function () { return setItem(context, CACHE_KEY, null); })
      .then(function () { return { ok: true, url: target, version: r.version }; });
  });
}

export function clearOverride(context) {
  return setItem(context, OVERRIDE_KEY, null)
    .then(function () { return setItem(context, CACHE_KEY, null); })
    .then(function () { return { ok: true }; });
}

/* ───────────────────────────── resolution ───────────────────────────── */

function describe(source, url, extra) {
  var out = { source: source, url: url || null };
  if (extra) { var k = Object.keys(extra); for (var i = 0; i < k.length; i++) out[k[i]] = extra[k[i]]; }
  return out;
}

function resolveFresh(context) {
  var env = context.env || {};

  return getOverride(context).then(function (manual) {
    if (manual) {
      return probe(context, manual).then(function (r) {
        return r.ok
          ? describe('manual', manual, { name: hostOf(manual) })
          : describe('manual', manual, { name: hostOf(manual), error: r.reason });
      });
    }

    if (env.BOARD_STATE_URL) {
      var pinned = clean(env.BOARD_STATE_URL);
      return probe(context, pinned).then(function (r) {
        return r.ok
          ? describe('env', pinned, { name: hostOf(pinned) })
          : describe('env', pinned, { name: hostOf(pinned), error: r.reason });
      });
    }

    // the mesh, then this machine
    return findBoardState(context).then(function (hit) { return hit; }, function () { return null; })
      .then(function (hit) {
        if (hit && hit.baseUrl) {
          return probe(context, hit.baseUrl).then(function (r) {
            if (r.ok) return describe('discovery', hit.baseUrl, { name: hit.nodeName || 'Discovered on the mesh' });
            return null;
          });
        }
        return null;
      })
      .then(function (found) {
        if (found) return found;
        return firstThatAnswers(context, LOCAL_CANDIDATES).then(function (r) {
          return r ? describe('local', r.url, { name: 'On this machine' }) : describe('none', null, {});
        });
      });
  });
}

/**
 * The current connection, cached. A healthy one is re-checked every few
 * seconds; a broken one is retried sooner, so recovery feels immediate.
 */
export function resolve(context) {
  return getItem(context, CACHE_KEY).then(function (cached) {
    var t = now();
    if (cached && cached.at) {
      var age = t - cached.at;
      var ttl = (cached.conn && cached.conn.url && !cached.conn.error) ? CACHE_SECONDS : RETRY_SECONDS;
      if (age < ttl) return cached.conn;
    }
    return resolveFresh(context).then(function (conn) {
      return setItem(context, CACHE_KEY, { at: t, conn: conn }).then(function () { return conn; });
    });
  });
}

/** Force the next resolve to look again. */
export function forget(context) { return setItem(context, CACHE_KEY, null); }

/**
 * Everything the connection panel needs: where we are connected, where that
 * came from, and what else is available to switch to.
 */
export function options(context) {
  return resolve(context).then(function (current) {
    return Promise.all([
      findService(context, 'board-state-v1', '/board-state/v1').then(null, function () { return []; }),
      firstThatAnswers(context, LOCAL_CANDIDATES)
    ]).then(function (r) {
      var found = [];
      var mesh = r[0], local = r[1];
      for (var i = 0; i < mesh.length; i++) {
        found.push({ url: mesh[i].baseUrl, name: mesh[i].nodeName || 'Mesh node', via: 'discovery' });
      }
      if (local && !found.some(function (f) { return f.url === local.url; })) {
        found.push({ url: local.url, name: 'On this machine', via: 'local' });
      }
      return { current: current, candidates: found };
    });
  });
}
