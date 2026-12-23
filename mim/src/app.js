/**
 * Request handling for the canvas-ui mim.
 *
 * mimOE invokes the mim once per HTTP request (serverless), so there is no
 * server to start: deploying the mim is starting it.
 *
 * Routes (relative to the mim base path, e.g. /api/canvas-ui/v1):
 *   GET    /             The Tile Canvas web app
 *   GET    /scene.js …    The page's ES modules and the vendored Three.js
 *   GET    /snapshot     Combined view for the UI: mode, current job, arms
 *   POST   /job          Send a design to the mesh   { size, cells[] }
 *   DELETE /job          Stop the current build
 *   POST   /demo/arm     Demo mode only: { arm, action: "drop" | "up" }
 *   GET    /connection   Where board-state is, and what else is available
 *   POST   /connection   Point at a board-state by hand: { url }
 *   DELETE /connection   Go back to automatic
 *   GET    /config       Palette, grid sizes, which board-state is in use
 *   GET    /healthcheck  Liveness
 */
import { UI_HTML } from './ui.js';
import { ASSETS } from './assets.js';
import { snapshot, startJob, stopJob, demoArm, isLive } from './board.js';
import { options as connectionOptions, setOverride, clearOverride, resolve as resolveConnection } from './connection.js';

var SERVICE = { name: 'canvas-ui', version: '1.0.0' };
var SIZES = [4, 8, 16];
var MAX_SIZE = 32;

/* ───────────────────────────── helpers ───────────────────────────── */

function send(res, status, body, contentType) {
  res.statusCode = status;
  if (res.setHeader) {
    res.setHeader('Content-Type', contentType || 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    // The page and its modules must never be served from the browser's cache.
    // They were, and it meant every rebuild looked like it had changed nothing:
    // a fix would land on disk, the server would have it, and the browser would
    // keep running the copy it fetched the first time.
    if (contentType && (contentType.indexOf('text/html') === 0
                     || contentType.indexOf('javascript') >= 0)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
  if (body === undefined || body === null) { res.end(''); return; }
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function routeOf(url) {
  var path = String(url || '/').split('?')[0];
  path = path.replace(/^.*\/canvas-ui\/v1/, '');
  if (path.length > 1 && path.charAt(path.length - 1) === '/') path = path.slice(0, -1);
  return path || '/';
}

function bodyJson(req) {
  var b = req.body;
  if (b === undefined || b === null || b === '') return null;
  if (typeof b !== 'string') return b;
  try { return JSON.parse(b); } catch (e) { return null; }
}

/** Reject anything that is not a well-formed design before it reaches the mesh. */
function validateDesign(d) {
  if (!d || typeof d !== 'object') throw new Error('Send a JSON body: { size, cells }.');
  var size = parseInt(d.size, 10);
  if (isNaN(size) || size < 2 || size > MAX_SIZE) throw new Error('size must be between 2 and ' + MAX_SIZE + '.');
  if (!Array.isArray(d.cells)) throw new Error('cells must be an array.');
  if (d.cells.length !== size * size) throw new Error('cells must hold exactly ' + (size * size) + ' entries for a ' + size + 'x' + size + ' grid.');
  var cells = [], used = 0;
  for (var i = 0; i < d.cells.length; i++) {
    var v = parseInt(d.cells[i], 10);
    if (isNaN(v) || v < 0 || v > 9) throw new Error('cell ' + i + ' is not a palette id between 0 and 9.');
    if (v) used++;
    cells.push(v);
  }
  if (!used) throw new Error('The design is empty. Paint at least one tile.');
  return { size: size, cells: cells };
}

/* ───────────────────────────── routes ───────────────────────────── */

export function handle(context, req, res) {
  var method = String(req.method || 'GET').toUpperCase();
  var route = routeOf(req.url);
  var env = (context && context.env) || {};
  var p;

  try {
    if (method === 'OPTIONS') { send(res, 204, null); return Promise.resolve(); }

    if (route === '/' && method === 'GET') {
      send(res, 200, UI_HTML, 'text/html; charset=utf-8');
      p = Promise.resolve();

    } else if (method === 'GET' && Object.prototype.hasOwnProperty.call(ASSETS, route.slice(1))) {
      // The page's ES modules, Three.js among them. Served from here rather
      // than a CDN: the mesh is expected to work with no internet.
      send(res, 200, ASSETS[route.slice(1)], 'application/javascript; charset=utf-8');
      p = Promise.resolve();

    } else if (route === '/snapshot' && method === 'GET') {
      p = snapshot(context).then(
        function (s) { send(res, 200, s); },
        function (e) { send(res, 200, { mode: 'offline', job: null, arms: [], error: e.message }); }
      );

    } else if (route === '/job' && method === 'POST') {
      var design;
      try { design = validateDesign(bodyJson(req)); }
      catch (e) { send(res, 400, { error: e.message }); return Promise.resolve(); }
      p = startJob(context, design).then(
        function () { send(res, 202, { ok: true, size: design.size }); },
        function (e) {
          if (e && e.refused) send(res, 422, { error: e.message });
          else send(res, 502, { error: 'board-state did not accept the design: ' + (e && e.message) });
        }
      );

    } else if (route === '/job' && method === 'DELETE') {
      p = stopJob(context).then(
        function () { send(res, 200, { ok: true }); },
        function (e) { send(res, 502, { error: e.message }); }
      );

    } else if (route === '/demo/arm' && method === 'POST') {
      var b = bodyJson(req) || {};
      p = demoArm(context, b.arm, b.action === 'up' ? 'up' : 'drop').then(
        function (r) { send(res, 200, r); },
        function (e) { send(res, 400, { error: e.message }); }
      );

    } else if (route === '/connection' && method === 'GET') {
      p = connectionOptions(context).then(
        function (r) { send(res, 200, r); },
        function (e) { send(res, 200, { current: { source: 'none', url: null, error: e.message }, candidates: [] }); }
      );

    } else if (route === '/connection' && method === 'POST') {
      var conn = bodyJson(req) || {};
      p = setOverride(context, conn.url).then(
        function (r) { send(res, 200, r); },
        function (e) { send(res, 400, { error: e.message }); }
      );

    } else if (route === '/connection' && method === 'DELETE') {
      p = clearOverride(context).then(
        function (r) { send(res, 200, r); },
        function (e) { send(res, 400, { error: e.message }); }
      );

    } else if (route === '/config' && method === 'GET') {
      p = resolveConnection(context).then(function (conn) {
        send(res, 200, {
          service: SERVICE.name,
          version: SERVICE.version,
          mode: conn && conn.url && !conn.error ? 'live' : 'demo',
          connection: conn,
          grid_sizes: SIZES,
          max_size: MAX_SIZE
        });
      });

    } else if (route === '/healthcheck') {
      p = resolveConnection(context).then(function (conn) {
        send(res, 200, {
          status: 'ok',
          service: SERVICE.name,
          version: SERVICE.version,
          mode: conn && conn.url && !conn.error ? 'live' : 'demo',
          connection: conn,
          info: (context && context.info) || null
        });
      }, function () {
        send(res, 200, { status: 'ok', service: SERVICE.name, version: SERVICE.version, mode: 'demo' });
      });

    } else {
      send(res, 404, { code: 404, message: 'Not Found: ' + method + ' ' + route });
      p = Promise.resolve();
    }
  } catch (e) {
    send(res, 500, { error: e && e.message ? e.message : String(e) });
    p = Promise.resolve();
  }

  return p.then(null, function (e) {
    try { send(res, 500, { error: e && e.message ? e.message : String(e) }); } catch (x) { /* already sent */ }
  });
}
