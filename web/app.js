/* Tile Canvas — browser app.
 * Talks to one endpoint only: the canvas-ui mim that served this page.
 * The mim fans out to board-state and the arm mims, so the browser needs
 * no discovery, no CORS and no knowledge of the mesh layout. */
(function () {
  'use strict';

  /* ── config ─────────────────────────────────────────────────────── */

  // The mim serves this page from its own base path, so relative URLs are correct.
  var API = '.';

  // The physical tile colours. A real cell has a finite set of tiles, so the
  // palette is deliberately small and fixed; index 0 means "no tile".
  var PALETTE = [
    { id: 1, name: 'Red',    hex: '#E5484D' },
    { id: 2, name: 'Orange', hex: '#F76B15' },
    { id: 3, name: 'Amber',  hex: '#FFB224' },
    { id: 4, name: 'Green',  hex: '#30A46C' },
    { id: 5, name: 'Teal',   hex: '#12A594' },
    { id: 6, name: 'Blue',   hex: '#0091FF' },
    { id: 7, name: 'Violet', hex: '#8E4EC6' },
    { id: 8, name: 'Pink',   hex: '#E93D82' },
    { id: 9, name: 'White',  hex: '#E8EAED' }
  ];
  // Grid sizes come from the bench: the SO-101's reach decides the largest
  // board a given number of arms can build (board-state's bench sheet). Until
  // a bench has answered, these are the two-arm bench's.
  var BENCH_FALLBACK = { arms: 4, max_size: 7, largest_any_bench: 7,
                         grids: [{ size: 3, arms: 2 }, { size: 4, arms: 2 }, { size: 5, arms: 2 },
                                 { size: 6, arms: 4 }, { size: 7, arms: 4 }] };

  var PRESETS = {
    Smiley:  ['......', '.3..3.', '.3..3.', '......', '3....3', '.3333.'],
    Heart:   ['.1..1.', '111111', '111111', '.1111.', '..11..', '......'],
    Invader: ['.5..5.', '..55..', '.5555.', '55..55', '555555', '5.55.5'],
    Check:   ['6.6.6.', '.6.6.6', '6.6.6.', '.6.6.6', '6.6.6.', '.6.6.6'],
    Arrow:   ['..44..', '.4444.', '444444', '..44..', '..44..', '..44..'],
    Bars:    ['111111', '222222', '333333', '444444', '555555', '666666']
  };

  /* ── state ──────────────────────────────────────────────────────── */

  var S = {
    size: 6,
    cells: [],            // design being edited: palette ids, 0 = empty
    tool: 'paint',
    colour: 5,
    undo: [], redo: [],
    job: null,            // live build from the mesh, null when idle
    dismissed: false,     // a finished build the user has moved on from
    arms: [],
    mode: 'unknown',      // 'live' | 'demo' | 'preview' | 'offline'
    view: 'design',       // 'design' | 'table'
    snapshot: null,       // the last payload, for the table view to draw
    conn: null,           // where board-state is, and where that came from
    connOpen: false,
    connBusy: false,
    painting: false,
    poll: null
  };

  var $ = function (id) { return document.getElementById(id); };
  // Busy means a build is actually running. A finished build leaves the result
  // on screen but must not block the next design.
  var busy = function () { return !!(S.job && !S.job.done); };
  function dismissFinished() {
    if (S.job && S.job.done) { S.job = null; S.dismissed = true; S._announced = false; render(); }
  }
  var hex = function (v) { var p = PALETTE.find(function (c) { return c.id === v; }); return p ? p.hex : null; };

  /* ── grid ───────────────────────────────────────────────────────── */

  function blank(n) { var a = []; for (var i = 0; i < n * n; i++) a.push(0); return a; }

  /**
   * Change the grid. The design always follows, so S.size and S.cells cannot
   * drift apart — a mismatch is rejected by board-state and reads to the user
   * as an inexplicable error about cell counts.
   */
  function resizeTo(n, keep) {
    var old = S.cells, oldN = S.size;
    S.size = n;
    S.cells = blank(n);
    if (keep && old && old.length === oldN * oldN) {   // keep the top-left overlap
      var m = Math.min(n, oldN);
      for (var r = 0; r < m; r++) for (var c = 0; c < m; c++) S.cells[r * n + c] = old[r * oldN + c];
    }
    buildBoard();
    renderSizes();
    return S.cells;
  }

  function setSize(n, keep) {
    resizeTo(n, keep);
    renderPresets();
    render();
  }

  function buildBoard() {
    var b = $('board');
    b.style.gridTemplateColumns = 'repeat(' + S.size + ',1fr)';
    b.innerHTML = '';
    for (var i = 0; i < S.size * S.size; i++) {
      var d = document.createElement('div');
      d.className = 'cell';
      d.dataset.i = i;
      b.appendChild(d);
    }
  }

  /* ── edits ──────────────────────────────────────────────────────── */

  function snapshot() {
    S.undo.push(S.cells.slice());
    if (S.undo.length > 60) S.undo.shift();
    S.redo.length = 0;
  }

  function paint(i, pushed) {
    if (busy()) return;
    dismissFinished();
    if (S.tool === 'pick') {
      if (S.cells[i]) { S.colour = S.cells[i]; S.tool = 'paint'; renderTools(); renderPalette(); }
      return;
    }
    var want = S.tool === 'fill' ? null : S.colour;
    if (S.tool === 'fill') { flood(i); return; }
    if (S.cells[i] === want) return;
    if (!pushed) snapshot();
    S.cells[i] = want;
    renderCell(i, true);
    renderActions();
  }

  function flood(start) {
    var target = S.cells[start];
    if (target === S.colour) return;
    snapshot();
    var n = S.size, q = [start], seen = {};
    while (q.length) {
      var i = q.pop();
      if (seen[i] || S.cells[i] !== target) continue;
      seen[i] = 1;
      S.cells[i] = S.colour;
      var r = Math.floor(i / n), c = i % n;
      if (c > 0) q.push(i - 1);
      if (c < n - 1) q.push(i + 1);
      if (r > 0) q.push(i - n);
      if (r < n - 1) q.push(i + n);
    }
    render();
  }

  function undo() { if (!S.undo.length) return; S.redo.push(S.cells.slice()); S.cells = S.undo.pop(); render(); }
  function redo() { if (!S.redo.length) return; S.undo.push(S.cells.slice()); S.cells = S.redo.pop(); render(); }

  function applyPreset(rows) {
    snapshot();
    S.cells = blank(S.size);
    var n = S.size, m = Math.min(n, rows.length);
    var off = Math.floor((n - m) / 2);
    for (var r = 0; r < m; r++) {
      var line = rows[r];
      for (var c = 0; c < Math.min(n, line.length); c++) {
        var ch = line.charAt(c);
        if (ch !== '.') S.cells[(r + off) * n + c + off] = parseInt(ch, 10);
      }
    }
    render();
  }

  function randomise() {
    snapshot();
    var n = S.size, pick = PALETTE.slice(0, 6);
    for (var r = 0; r < n; r++) {
      for (var c = 0; c <= Math.floor(n / 2); c++) {           // mirrored, so it reads as a design
        var v = Math.random() < 0.42 ? 0 : pick[Math.floor(Math.random() * pick.length)].id;
        S.cells[r * n + c] = v;
        S.cells[r * n + (n - 1 - c)] = v;
      }
    }
    render();
  }

  /* ── render ─────────────────────────────────────────────────────── */

  function renderCell(i, pop) {
    var el = $('board').children[i];
    if (!el) return;
    var live = S.job && S.job.cells ? S.job.cells[i] : null;
    var v = live ? live.colour : S.cells[i];
    var h = hex(v);
    el.style.background = h || '';
    el.style.color = h || '';
    el.className = 'cell'
      + (live && live.status === 'pending' ? ' pending' : '')
      + (live && live.waiting ? ' waiting' : '')
      + (live && live.status === 'claimed' ? ' claimed' : '')
      + (live && live.status === 'placed' ? ' placed' : '')
      + (pop && h ? ' pop' : '');
    el.setAttribute('aria-label', 'Row ' + (Math.floor(i / S.size) + 1) + ', column ' + (i % S.size + 1)
      + (v ? ', ' + (PALETTE.find(function (c) { return c.id === v; }) || {}).name : ', empty'));
  }

  function render() {
    for (var i = 0; i < S.size * S.size; i++) renderCell(i, false);
    $('board').classList.toggle('locked', busy());
    renderActions();
  }

  function bench() { return (S.snapshot && S.snapshot.bench) || BENCH_FALLBACK; }

  function renderSizes() {
    var b = bench();
    var key = b.arms + ':' + b.max_size + ':' + S.size;
    if (S._sizesKey === key) return;
    S._sizesKey = key;
    $('sizes').innerHTML = (b.grids || []).filter(function (g) { return g.size >= 3; }).map(function (g) {
      var n = g.size, can = n <= b.max_size;
      var why = can ? (g.arms ? ' title="Finishes with ' + g.arms + (g.arms === 1 ? ' arm' : ' arms') + '"' : '')
                    : ' disabled title="Beyond the reach of this bench"';
      return '<button data-n="' + n + '" aria-pressed="' + (n === S.size) + '"' + why + '>' + n + '×' + n + '</button>';
    }).join('');
  }

  function renderBench() {
    var b = bench(), el = $('benchCard');
    if (!el) return;
    var key = JSON.stringify([b.arms, b.arms_present, b.max_size, b.table_m, b.steps]);
    if (S._benchKey === key) return;
    S._benchKey = key;
    $('benchN').textContent = (b.arms_present !== undefined ? b.arms_present + ' of ' : '') + b.arms + ' arms';
    var t = b.table_m ? Math.round(b.table_m[0] * 1000) + ' × ' + Math.round(b.table_m[1] * 1000) + ' mm' : '—';
    $('benchSum').innerHTML = '<span>Largest grid <b>' + b.max_size + '×' + b.max_size + '</b></span>'
      + '<span>Table <b>' + t + '</b></span>'
      + (b.pitch_m ? '<span>Tile pitch <b>' + Math.round(b.pitch_m * 1000) + ' mm</b></span>' : '');
    $('benchSteps').innerHTML = (b.steps || []).map(function (st) {
      return '<li>' + st.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</li>';
    }).join('') || '<li>Connect to board-state to see where each arm and tray goes.</li>';
  }

  function renderPalette() {
    var html = PALETTE.map(function (c) {
      return '<button class="sw" data-c="' + c.id + '" style="background:' + c.hex + '" title="' + c.name
        + ' (' + c.id + ')" aria-label="' + c.name + '" aria-pressed="' + (S.colour === c.id && S.tool !== 'erase') + '"></button>';
    }).join('');
    html += '<button class="sw erase" data-c="0" title="Eraser (E)" aria-label="Eraser" aria-pressed="'
      + (S.colour === 0) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" '
      + 'stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16"/><path d="M14 4l6 6-8 8H7l-3-3z"/></svg></button>';
    $('swatches').innerHTML = html;
  }

  function renderPresets() {
    $('presets').innerHTML = Object.keys(PRESETS).map(function (name) {
      var rows = PRESETS[name];
      var mini = '<div class="mini" style="grid-template-columns:repeat(8,1fr)">';
      for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
        var ch = (rows[r] || '........').charAt(c) || '.';
        var h = ch === '.' ? '' : hex(parseInt(ch, 10));
        mini += '<i' + (h ? ' style="background:' + h + '"' : '') + '></i>';
      }
      return '<button class="preset" data-p="' + name + '">' + mini + '</div><span>' + name + '</span></button>';
    }).join('');
  }

  function renderTools() {
    [].forEach.call(document.querySelectorAll('[data-tool]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.tool === S.tool));
    });
    $('undo').disabled = !S.undo.length || busy();
    $('redo').disabled = !S.redo.length || busy();
    ['shuffle', 'clear'].forEach(function (id) { $(id).disabled = busy(); });
  }

  function renderArms() {
    var box = $('arms');
    $('armCount').textContent = S.arms.length ? S.arms.length : '0';
    if (!S.arms.length) {
      box.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        + 'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/>'
        + '<circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><path d="M8 16h.01"/><path d="M16 16h.01"/></svg>'
        + 'No robot arms on the mesh yet.<br>Start an arm mim and it appears here.</div>';
      return;
    }
    box.innerHTML = S.arms.map(function (a) {
      var ok = a.status !== 'down';
      return '<div class="arm' + (ok ? '' : ' down') + '">'
        + '<span class="arm-sw" style="background:' + (a.colour || '#12A594') + '"></span>'
        + '<span class="arm-i"><b>' + esc(a.name || a.id) + '</b><span>' + esc(a.detail || a.status || '') + '</span></span>'
        + '<span class="arm-n">' + (a.placed != null ? a.placed : '') + '</span></div>';
    }).join('');
  }

  function renderActions() {
    var used = S.cells.filter(Boolean).length;
    var btn = $('send'), txt = $('sendTxt'), hint = $('hint'), prog = $('prog');

    if (S.job && !S.job.done) {
      prog.hidden = false;
      var t = S.job.total || 1, p = S.job.placed || 0;
      var pct = Math.round(p / t * 100);
      $('pPct').textContent = pct + '%';
      $('pBar').style.width = pct + '%';
      $('sPlaced').textContent = p;
      $('sFlight').textContent = S.job.claimed || 0;
      $('sLeft').textContent = t - p;
      btn.className = 'send stop';
      txt.textContent = 'Stop build';
      btn.disabled = false;
      var up = S.arms.filter(function (a) { return a.status !== 'down' && !a.standby; }).length;
      var waiting = S.job.waiting || 0;
      var room = Math.max(0, (bench().layout ? bench().layout.length : 4) - S.arms.filter(function (a) { return !a.standby; }).length);
      hint.innerHTML = 'Building on ' + up + (up === 1 ? ' arm' : ' arms') + '. '
        + (waiting && room
            ? '<b>' + waiting + (waiting === 1 ? ' tile waits' : ' tiles wait') + '</b> for another arm \u2014 add one (room for '
              + room + ' more) and it joins in.'
            : waiting
              ? '<b>' + waiting + (waiting === 1 ? ' tile waits' : ' tiles wait') + '</b> for an arm that is down to come back.'
              : 'Close this page and the build carries on.');
    } else {
      prog.hidden = !(S.job && S.job.done);
      if (S.job && S.job.done) {
        $('pPct').textContent = '100%'; $('pBar').style.width = '100%';
        $('pLabel').textContent = 'complete';
        $('sPlaced').textContent = S.job.placed; $('sFlight').textContent = 0; $('sLeft').textContent = 0;
      }
      btn.className = 'send';
      txt.textContent = S.job && S.job.done ? 'Send a new design' : 'Send to robots';
      btn.disabled = used === 0 && !(S.job && S.job.done);
      hint.innerHTML = used === 0
        ? 'Draw a design, then send it to the mesh.'
        : used + ' tile' + (used === 1 ? '' : 's') + ' · <kbd>1</kbd>–<kbd>9</kbd> colours · <kbd>E</kbd> erase';
    }
    renderTools();
  }

  var SOURCE_LABEL = {
    manual: 'Entered by hand', env: 'Pinned at deploy time', discovery: 'Found on the mesh',
    local: 'Detected automatically', none: 'Nothing found'
  };

  function renderMesh() {
    var dot = $('meshDot'), txt = $('meshTxt');
    dot.className = 'dot ' + (S.mode === 'live' ? 'live' : S.mode === 'offline' ? 'off' : 'demo');
    txt.innerHTML = S.mode === 'live' ? 'Mesh · <b>' + S.arms.length + ' arm' + (S.arms.length === 1 ? '' : 's') + '</b>'
      : S.mode === 'preview' ? 'Preview · <b>simulated arms</b>'
      : S.mode === 'demo' ? 'Demo mode · <b>no robots</b>'
      : 'Mesh unreachable';
    $('mesh').title = S.mode === 'preview'
      ? 'A static preview with no mesh behind it. The arms are simulated in your browser.'
      : S.mode === 'live' && S.conn ? 'Connected to board-state (' + (SOURCE_LABEL[S.conn.source] || S.conn.source) + ')'
      : S.mode === 'demo' ? 'No board-state connected, so this mim is simulating the build. Click to connect one.'
      : 'Could not reach board-state.';
    if (S.connOpen) renderConn();
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  /* ── the table view ─────────────────────────────────────────────── */

  function setView(view) {
    S.view = view;
    document.querySelectorAll('#tabs button').forEach(function (b) {
      b.setAttribute('aria-selected', String(b.dataset.view === view));
    });
    $('designWrap').hidden = view !== 'design';
    $('tableWrap').hidden = view !== 'table';
    $('sizes').style.visibility = view === 'design' ? '' : 'hidden';
    // give the page over to the bench while it is being watched
    document.querySelector('.app').classList.toggle('watching', view === 'table');
    if (view === 'table') drawTable();
  }

  function themeOf() {
    var css = getComputedStyle(document.documentElement);
    var get = function (n, fallback) { return (css.getPropertyValue(n) || '').trim() || fallback; };
    return {
      table: get('--panel', '#111317'),
      tableEdge: get('--line', '#23272E'),
      plate: get('--panel-2', '#171A1F'),
      plateEdge: get('--line-strong', '#2E343C'),
      text: get('--tx-2', '#9BA3AE'),
      danger: get('--danger', '#E5484D'),
      font: get('--font', 'sans-serif')
    };
  }

  // The 3D view lives in its own module and registers itself here once Three.js
  // has loaded. Until then, and if WebGL is unavailable, the panel just says so.
  function drawTable() {
    if (S.view !== 'table') return;
    var arms = (S.snapshot && S.snapshot.arms) || [];
    $('tableEmpty').hidden = arms.length > 0 || !!S.view3dError;
    if (window.TableView3D && window.TableView3D.update) {
      try { window.TableView3D.update(S.snapshot || {}); } catch (e) { /* keep the UI alive */ }
    }
  }

  // the 3D module needs the palette, and tells us when it is ready or broken
  window.__tableBridge = {
    colourOf: function (id) { return hex(id) || '#888888'; },
    onReady: function () { S.view3dError = null; drawTable(); },
    onError: function (msg) {
      S.view3dError = msg;
      $('tableEmpty').hidden = false;
      $('tableEmpty').innerHTML = '<b>3D view unavailable</b><span>' + esc(msg) + '</span>';
    },
    current: function () { return S.snapshot; },
    isActive: function () { return S.view === 'table'; }
  };

  /* ── connection panel ───────────────────────────────────────────── */

  function openConn() {
    if (S.mode === 'preview') { toast('This is a static preview, with no mesh behind it.'); return; }
    S.connOpen = true;
    $('connPanel').hidden = false;
    $('mesh').setAttribute('aria-expanded', 'true');
    renderConn();
    loadConn();
    setTimeout(function () { $('connInput').focus(); }, 40);
  }

  function closeConn() {
    S.connOpen = false;
    $('connPanel').hidden = true;
    $('mesh').setAttribute('aria-expanded', 'false');
    $('connMsg').hidden = true;
    $('mesh').focus();
  }

  function loadConn() {
    api('/connection').then(function (r) {
      S.conn = r.current;
      S.candidates = r.candidates || [];
      renderConn();
    }).catch(function () { S.candidates = []; renderConn(); });
  }

  function renderConn() {
    var c = S.conn || { source: 'none', url: null };
    var live = !!(c.url && !c.error);
    $('connDot').className = 'dot ' + (live ? 'live' : c.error ? 'off' : 'demo');
    $('connName').textContent = live ? (c.name || 'board-state')
      : c.error ? 'Not reachable' : 'No board-state connected';
    $('connVia').textContent = c.error ? c.error : (SOURCE_LABEL[c.source] || 'Simulating the build here');
    $('connUrl').textContent = c.url || 'Builds are simulated in this mim until one is connected.';

    var list = $('connList');
    var cands = S.candidates || [];
    if (!cands.length) {
      list.innerHTML = '<div class="conn-none">Nothing found automatically. On mimOE a board-state appears here by itself; otherwise enter its address below.</div>';
    } else {
      list.innerHTML = cands.map(function (o) {
        var on = c.url === o.url;
        return '<button class="conn-opt' + (on ? ' on' : '') + '" data-url="' + esc(o.url) + '"' + (on ? ' disabled' : '') + '>'
          + '<span class="d"></span><span class="i"><b>' + esc(o.name) + '</b><span>' + esc(o.url) + '</span></span>'
          + (on ? '<span class="tag">Connected</span>' : '') + '</button>';
      }).join('');
    }
    $('connReset').disabled = S.connBusy || c.source !== 'manual';
    $('connGo').disabled = S.connBusy;
    $('connInput').disabled = S.connBusy;
  }

  function connMsg(text, kind) {
    var el = $('connMsg');
    if (!text) { el.hidden = true; return; }
    el.hidden = false; el.className = 'conn-msg ' + (kind || ''); el.textContent = text;
  }

  function connectTo(url) {
    if (!url) { connMsg('Enter the address of a board-state.', 'err'); return; }
    S.connBusy = true; connMsg('Checking…'); renderConn();
    api('/connection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url }) })
      .then(function () {
        S.connBusy = false; connMsg('Connected.', 'ok');
        $('connInput').value = '';
        poll(); loadConn();
        setTimeout(function () { if (S.connOpen) closeConn(); toast('Connected to board-state', 'ok'); }, 550);
      })
      .catch(function (e) { S.connBusy = false; connMsg(e.message, 'err'); renderConn(); });
  }

  function resetConn() {
    S.connBusy = true; connMsg('Looking again…'); renderConn();
    api('/connection', { method: 'DELETE' })
      .then(function () { S.connBusy = false; connMsg(null); poll(); loadConn(); toast('Back to automatic'); })
      .catch(function (e) { S.connBusy = false; connMsg(e.message, 'err'); renderConn(); });
  }

  /* ── toasts ─────────────────────────────────────────────────────── */

  function toast(msg, kind) {
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    var icon = kind === 'err'
      ? '<path d="M12 8v5"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="9"/>'
      : '<path d="M20 6L9 17l-5-5"/>';
    el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + icon + '</svg>' + esc(msg);
    $('toasts').appendChild(el);
    setTimeout(function () { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(function () { el.remove(); }, 260); }, 2800);
  }

  /* ── network ────────────────────────────────────────────────────── */

  function api(path, opts) {
    return fetch(API + path, opts).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { /* not json */ }
        if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
        return j;
      });
    });
  }

  function poll() {
    api('/snapshot').then(function (s) {
      S.mode = s.mode || 'live';
      S.conn = s.connection || S.conn;
      S.snapshot = s;
      S.arms = s.arms || [];
      var wasJob = !!S.job;
      var j = s.job && s.job.total ? s.job : null;
      if (j && !j.done) S.dismissed = false;
      if (j && j.done && S.dismissed) j = null;      // finished and moved on
      S.job = j;
      if (S.job && S.job.size && S.job.size !== S.size) {
        // Following a build onto a different grid: resize the design too, or
        // the editor ends up with a grid of one size and cells of another.
        resizeTo(S.job.size, true);
      }
      if (wasJob && S.job && S.job.done && !S._announced) { S._announced = true; toast('Design complete', 'ok'); }
      if (S.job && !S.job.done && S.job.waiting && S.job.claimed === 0
          && S.job.placed + S.job.waiting + (S.job.blocked || 0) >= S.job.total) {
        if (!S._waitSaid) {
          S._waitSaid = true;
          toast('The arms on the bench have done all they can reach. ' + S.job.waiting
                + (S.job.waiting === 1 ? ' tile needs' : ' tiles need') + ' another arm \u2014 add one to finish.', 'err');
        }
      } else S._waitSaid = false;
      if (!S.job) S._announced = false;
      // a bench with fewer arms can no longer build the grid being drawn
      var b = bench();
      if (!S.job && S.size > b.max_size) { resizeTo(b.max_size, true); S._sizesKey = null; }
      renderSizes(); renderBench();
      renderMesh(); renderArms(); render(); drawTable();
    }).catch(function () {
      S.mode = 'offline'; S.arms = []; renderMesh(); renderArms();
    });
  }

  function send() {
    if (S.job && !S.job.done) {
      api('/job', { method: 'DELETE' }).then(function () { S.job = null; toast('Build stopped'); poll(); })
        .catch(function (e) { toast(e.message, 'err'); });
      return;
    }
    if (S.job && S.job.done) { dismissFinished(); return; }
    if (S.cells.length !== S.size * S.size) {
      // Should be impossible now, but a wrong payload here is baffling to a
      // user, so repair it rather than letting the server reject it.
      resizeTo(S.size, false);
      render();
      toast('The grid got out of step, so it was reset. Draw again.', 'err');
      return;
    }
    var body = JSON.stringify({ size: S.size, cells: S.cells });
    $('send').disabled = true;
    api('/job', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body })
      .then(function () {
        S.dismissed = false;
        toast('Sent to the mesh', 'ok');
        // Always show the bench: the build is the thing the viewer just asked
        // for. This used to be conditional on already knowing about an arm,
        // so a slow or degraded mesh left the design on screen and the click
        // looking like it had done nothing.
        setView('table');
        poll();
      })
      .catch(function (e) { toast(e.message, 'err'); $('send').disabled = false; });
  }

  /* ── events ─────────────────────────────────────────────────────── */

  function wire() {
    var board = $('board');
    board.addEventListener('pointerdown', function (e) {
      var c = e.target.closest('.cell'); if (!c || busy()) return;
      e.preventDefault();
      S.painting = true;
      if (S.tool === 'paint') snapshot();
      paint(+c.dataset.i, S.tool === 'paint');
      try { board.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
    });
    board.addEventListener('pointermove', function (e) {
      if (!S.painting || S.tool !== 'paint') return;
      var el = document.elementFromPoint(e.clientX, e.clientY);
      var c = el && el.closest ? el.closest('.cell') : null;
      if (c) paint(+c.dataset.i, true);
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      board.addEventListener(ev, function () { S.painting = false; });
    });
    board.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    $('sizes').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled || busy()) return;
      dismissFinished(); snapshot(); setSize(+b.dataset.n, true); S._sizesKey = null; renderSizes();
    });

    $('swatches').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      S.colour = +b.dataset.c; S.tool = 'paint'; renderPalette(); renderTools();
    });

    $('presets').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || busy()) return;
      dismissFinished(); applyPreset(PRESETS[b.dataset.p]);
    });

    document.querySelectorAll('[data-tool]').forEach(function (b) {
      b.addEventListener('click', function () { S.tool = b.dataset.tool; renderTools(); renderPalette(); });
    });

    $('undo').addEventListener('click', undo);
    $('redo').addEventListener('click', redo);
    $('shuffle').addEventListener('click', function () { dismissFinished(); randomise(); });
    $('clear').addEventListener('click', function () { dismissFinished(); snapshot(); S.cells = blank(S.size); render(); });
    $('send').addEventListener('click', send);

    $('viewReset').addEventListener('click', function () {
      if (window.TableView3D && window.TableView3D.reset) window.TableView3D.reset();
    });
    $('tableCanvas').addEventListener('pointerdown', function () {
      $('viewHint').classList.add('gone');
    });

    $('tabs').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) setView(b.dataset.view);
    });
    window.addEventListener('resize', function () { if (S.view === 'table') drawTable(); });

    $('mesh').addEventListener('click', function (e) {
      e.stopPropagation();
      S.connOpen ? closeConn() : openConn();
    });
    $('connClose').addEventListener('click', closeConn);
    $('connPanel').addEventListener('click', function (e) {
      e.stopPropagation();
      var opt = e.target.closest('.conn-opt');
      if (opt && !opt.disabled) connectTo(opt.dataset.url);
    });
    $('connGo').addEventListener('click', function () { connectTo($('connInput').value.trim()); });
    $('connInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); connectTo($('connInput').value.trim()); }
      connMsg(null);
    });
    $('connReset').addEventListener('click', resetConn);
    document.addEventListener('click', function () { if (S.connOpen) closeConn(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.connOpen) closeConn(); });

    $('theme').addEventListener('click', function () {
      var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('tc-theme', next); } catch (e) { /* private mode */ }
    });

    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || S.connOpen) return;
      var k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (e.metaKey || e.ctrlKey || busy()) return;
      dismissFinished();
      if (k >= '1' && k <= '9') { S.colour = +k; S.tool = 'paint'; renderPalette(); renderTools(); }
      else if (k === 'e') { S.colour = 0; S.tool = 'paint'; renderPalette(); renderTools(); }
      else if (k === 'b' || k === 'g' || k === 'i') { S.tool = { b: 'paint', g: 'fill', i: 'pick' }[k]; renderTools(); }
      else if (k === 'r') randomise();
    });
  }

  /* ── boot ───────────────────────────────────────────────────────── */

  try {
    var t = localStorage.getItem('tc-theme');
    if (t) document.documentElement.dataset.theme = t;
  } catch (e) { /* private mode */ }

  S.cells = blank(S.size);
  buildBoard(); renderSizes(); renderBench(); renderPalette(); renderPresets(); renderTools(); renderArms(); renderMesh(); render();
  wire();
  poll();
  // A build moves fast: an arm travels to a tile in under a second, so polling
  // once every 900 ms showed a frozen arm beside a progress bar that kept
  // climbing. Watch closely while something is happening, idle back when not.
  var FAST = 220, SLOW = 1100;
  S.pollEvery = SLOW;
  function schedulePoll() {
    var want = (S.view === 'table' && S.job && !S.job.done) ? FAST : SLOW;
    if (want !== S.pollEvery || !S.poll) {
      S.pollEvery = want;
      if (S.poll) clearInterval(S.poll);
      S.poll = setInterval(function () { poll(); schedulePoll(); }, want);
    }
  }
  schedulePoll();
})();
