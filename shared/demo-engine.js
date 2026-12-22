/**
 * The demo build engine.
 *
 * Pure functions over a plain job object and a clock: no mimOE, no browser, no
 * I/O. The canvas-ui mim runs it server-side in demo mode, and the static
 * preview build runs the very same code in the browser, so the shared link
 * behaves exactly like a local run.
 *
 * It follows the rules the real system will follow: arms prefer cells on their
 * own side of the table, one arm holds a cell at a time, and a cell held by an
 * arm that drops out goes back into the pool.
 */

export function now() { return Date.now() / 1000; }

var DEMO_COLOURS = ['#12A594', '#8E4EC6', '#F76B15', '#0091FF', '#E93D82'];
var DEMO_SECONDS_PER_TILE = 1.4;   // overridable with DEMO_TILE_SECONDS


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

function liveBase(env) { return String(env.BOARD_STATE_URL).replace(/\/+$/, ''); }




export function tileSeconds(env) {
  var v = parseFloat(env.DEMO_TILE_SECONDS);
  return (isNaN(v) || v <= 0) ? DEMO_SECONDS_PER_TILE : v;
}

export function demoArmCount(env) {
  var n = parseInt(env.DEMO_ARMS, 10);
  if (isNaN(n) || n < 0) n = 2;
  return Math.min(n, DEMO_COLOURS.length);
}

export function makeDemoArms(count) {
  var arms = [];
  for (var i = 0; i < count; i++) {
    arms.push({
      id: 'demo-arm-' + (i + 1),
      name: 'Arm ' + String.fromCharCode(65 + i),
      colour: DEMO_COLOURS[i],
      status: 'idle',
      placed: 0,
      cell: null,
      busyUntil: 0
    });
  }
  return arms;
}

/**
 * Advance the simulated build to time t. Pure function of stored state and the
 * clock, so overlapping requests converge on the same result.
 */
export function advance(job, t, secondsPerTile) {
  if (!job || job.done) return job;
  var pace = secondsPerTile || DEMO_SECONDS_PER_TILE;
  var i, arm;

  for (i = 0; i < job.arms.length; i++) {
    arm = job.arms[i];
    if (arm.status === 'down') { arm.cell = null; continue; }

    // finish whatever was in flight
    if (arm.cell !== null && t >= arm.busyUntil) {
      job.cells[arm.cell].status = 'placed';
      job.cells[arm.cell].arm = arm.id;
      arm.placed++;
      arm.cell = null;
    }

    // claim the next open cell, nearest first from this arm's own side
    if (arm.cell === null) {
      var next = nextCellFor(job, i);
      if (next === -1) { arm.status = 'idle'; continue; }
      job.cells[next].status = 'claimed';
      job.cells[next].arm = arm.id;
      arm.cell = next;
      arm.status = 'working';
      arm.busyUntil = Math.max(t, arm.busyUntil) + pace * (0.75 + Math.random() * 0.5);
    }
  }

  recount(job);
  if (job.placed >= job.total) {
    job.done = true;
    job.finishedAt = t;
    for (i = 0; i < job.arms.length; i++) if (job.arms[i].status !== 'down') job.arms[i].status = 'idle';
  }
  return job;
}

/**
 * Which cell this arm takes next. Mirrors the real rule: prefer cells on your
 * own side of the table, nearest first; only cross the midline if nothing is
 * left on your side.
 */
export function nextCellFor(job, armIndex) {
  var n = job.size, live = 0, myRank = 0, i;
  for (i = 0; i < job.arms.length; i++) {
    if (job.arms[i].status === 'down') continue;
    if (i === armIndex) myRank = live;
    live++;
  }
  if (!live) return -1;

  var best = -1, bestScore = Infinity;
  for (i = 0; i < job.cells.length; i++) {
    if (job.cells[i].status !== 'pending') continue;
    var col = i % n;
    var band = Math.floor(col / (n / live));                 // which arm's side
    var mine = Math.min(band, live - 1) === myRank;
    var score = (mine ? 0 : 10000) + Math.floor(i / n) * n + col;
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}

export function recount(job) {
  var placed = 0, claimed = 0;
  for (var i = 0; i < job.cells.length; i++) {
    if (!job.cells[i].colour) continue;            // empty cells are not work
    if (job.cells[i].status === 'placed') placed++;
    else if (job.cells[i].status === 'claimed') claimed++;
  }
  job.placed = placed;
  job.claimed = claimed;
}

export function newDemoJob(env, design) {
  var cells = [];
  for (var i = 0; i < design.cells.length; i++) {
    var c = design.cells[i];
    // Cells with no tile need no work: they are 'empty', never 'pending'.
    cells.push(c ? { colour: c, status: 'pending', arm: null } : { colour: 0, status: 'empty', arm: null });
  }
  var total = 0;
  for (i = 0; i < design.cells.length; i++) if (design.cells[i]) total++;

  var job = {
    size: design.size,
    cells: cells,
    total: total,
    placed: 0,
    claimed: 0,
    done: total === 0,
    startedAt: now(),
    arms: makeDemoArms(demoArmCount(env))
  };
  recount(job);
  return job;
}

/** Public view of a job: what the UI needs, nothing more. */
export function publicJob(job) {
  if (!job) return null;
  return {
    size: job.size,
    cells: job.cells,
    total: job.total,
    placed: job.placed,
    claimed: job.claimed,
    done: !!job.done,
    startedAt: job.startedAt
  };
}

export function publicArms(job) {
  if (!job) return [];
  var out = [];
  for (var i = 0; i < job.arms.length; i++) {
    var a = job.arms[i];
    out.push({
      id: a.id,
      name: a.name,
      colour: a.colour,
      status: a.status,
      placed: a.placed,
      detail: a.status === 'down' ? 'offline'
        : a.cell !== null ? 'cell r' + (Math.floor(a.cell / job.size) + 1) + 'c' + (a.cell % job.size + 1)
        : 'idle'
    });
  }
  return out;
}
