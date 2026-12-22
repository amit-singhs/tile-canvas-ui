/* Static preview shim.
 *
 * Only present in the build that goes to a static host (Vercel and friends),
 * where there is no mim behind the page. It answers the four API calls the app
 * makes, in the browser, using the very same demo engine the mim runs
 * server-side, with localStorage standing in for mimOE storage.
 *
 * The app itself is untouched and cannot tell the difference. */
(function () {
  'use strict';
  var KEY = 'canvas-job-preview';

  // ?arms=3&pace=0.4 lets you tune a shared link without a rebuild.
  var q = {};
  String(location.search || '').replace(/^\?/, '').split('&').forEach(function (kv) {
    var i = kv.indexOf('='); if (i > 0) q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
  });
  var ENV = { DEMO_ARMS: q.arms || '2', DEMO_TILE_SECONDS: q.pace || '' };

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function save(j) {
    try { j ? localStorage.setItem(KEY, JSON.stringify(j)) : localStorage.removeItem(KEY); }
    catch (e) { /* private mode: the build still runs, it just will not survive a reload */ }
  }

  function reply(body, status) {
    return Promise.resolve({
      ok: (status || 200) < 400, status: status || 200,
      text: function () { return Promise.resolve(JSON.stringify(body)); }
    });
  }

  function snapshot() {
    var job = load();
    if (!job) return { mode: 'preview', job: null, arms: DEMO.makeDemoArms(DEMO.demoArmCount(ENV)) };
    DEMO.advance(job, DEMO.now(), DEMO.tileSeconds(ENV));
    save(job);
    return { mode: 'preview', job: DEMO.publicJob(job), arms: DEMO.publicArms(job) };
  }

  var real = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (url, opts) {
    var u = String(url), m = ((opts && opts.method) || 'GET').toUpperCase();
    var body = null;
    try { body = opts && opts.body ? JSON.parse(opts.body) : null; } catch (e) { /* ignore */ }

    if (u.indexOf('/snapshot') >= 0) return reply(snapshot());

    if (u.indexOf('/job') >= 0 && m === 'POST') {
      if (!body || !body.cells || !body.cells.filter(Boolean).length) {
        return reply({ error: 'The design is empty. Paint at least one tile.' }, 400);
      }
      save(DEMO.newDemoJob(ENV, body));
      return reply({ ok: true, size: body.size }, 202);
    }
    if (u.indexOf('/job') >= 0 && m === 'DELETE') { save(null); return reply({ ok: true }); }

    if (u.indexOf('/demo/arm') >= 0) {
      var job = load();
      if (job) {
        for (var i = 0; i < job.arms.length; i++) {
          if (job.arms[i].id === (body && body.arm)) {
            if (body.action === 'up') { job.arms[i].status = 'idle'; job.arms[i].busyUntil = DEMO.now(); }
            else {
              if (job.arms[i].cell !== null) job.cells[job.arms[i].cell].status = 'pending';
              job.arms[i].status = 'down'; job.arms[i].cell = null;
            }
            save(job);
          }
        }
      }
      return reply({ ok: true });
    }

    if (u.indexOf('/config') >= 0) return reply({ service: 'canvas-ui', mode: 'preview', grid_sizes: [4, 8, 16] });
    return real ? real(url, opts) : reply({ error: 'not found' }, 404);
  };
})();
