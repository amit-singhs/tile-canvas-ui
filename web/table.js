/* The Table view: the bench, drawn from live data.
 *
 * Everything here comes from the mesh — board-state says where the board, the
 * staging slots and the tiles are, and each arm agent reports where its joints
 * are right now. Nothing is simulated in the browser.
 *
 * Drawn with plain canvas and a fixed isometric projection rather than a 3D
 * library, because the whole system has to work with no internet and a WebGL
 * dependency would be a CDN away. An isometric view is enough to see which arm
 * is reaching where, which is the thing you actually watch. */
(function (global) {
  'use strict';

  // An isometric projection: table x goes right-and-down, table y goes
  // right-and-up, z straight up. The scale is not fixed — the camera is fitted
  // to the bench every frame, so the view works at any canvas size and for any
  // table layout.
  var ISO_X = [0.866, 0.5];
  var ISO_Y = [-0.866, 0.5];

  function project(x, y, z, cam) {
    return [
      cam.cx + (x * ISO_X[0] + y * ISO_Y[0]) * cam.scale,
      cam.cy + (x * ISO_X[1] + y * ISO_Y[1]) * cam.scale - z * cam.scale
    ];
  }

  /** The table extents, widened to hold whatever the arms and tiles occupy. */
  function bounds(snapshot) {
    var b = { x0: -0.26, x1: 0.26, y0: -0.07, y1: 0.33, z1: 0.20 };
    var grow = function (x, y, z) {
      b.x0 = Math.min(b.x0, x - 0.03); b.x1 = Math.max(b.x1, x + 0.03);
      b.y0 = Math.min(b.y0, y - 0.03); b.y1 = Math.max(b.y1, y + 0.03);
      if (z !== undefined) b.z1 = Math.max(b.z1, z + 0.02);
    };
    var staging = (snapshot && snapshot.staging) || {};
    Object.keys(staging).forEach(function (k) {
      staging[k].forEach(function (slot) { grow(slot.at[0], slot.at[1]); });
    });
    ((snapshot && snapshot.arms) || []).forEach(function (a) {
      var m = a.mount || { x: 0, y: 0 };
      grow(m.x, m.y, 0.22);
    });
    return b;
  }

  /** Fit the whole bench into the canvas, with a margin. */
  function fit(w, h, snapshot, zoom) {
    var b = bounds(snapshot);
    var unit = { cx: 0, cy: 0, scale: 1 };
    var xs = [], ys = [];
    [b.x0, b.x1].forEach(function (x) {
      [b.y0, b.y1].forEach(function (y) {
        [0, b.z1].forEach(function (z) {
          var p = project(x, y, z, unit);
          xs.push(p[0]); ys.push(p[1]);
        });
      });
    });
    var bw = Math.max(xs) - Math.min(xs);
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var scale = Math.min(w / (maxX - minX), h / (maxY - minY)) * 0.88 * (zoom || 1);
    return {
      scale: scale,
      cx: w / 2 - ((minX + maxX) / 2) * scale,
      cy: h / 2 - ((minY + maxY) / 2) * scale,
      table: b
    };
  }

  function shade(hex, amount) {
    var n = parseInt(String(hex).replace('#', ''), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var f = function (v) { return Math.max(0, Math.min(255, Math.round(v + amount))); };
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  /** A flat square lying on the table, drawn in projection. */
  function tileTop(ctx, cam, cx, cy, size, z) {
    var h = size / 2;
    var pts = [[-h, -h], [h, -h], [h, h], [-h, h]].map(function (d) {
      return project(cx + d[0], cy + d[1], z, cam);
    });
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    return pts;
  }

  function drawTile(ctx, cam, cx, cy, size, colour, height, alpha) {
    var depth = height * cam.scale;
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;

    // the four side faces, so a tile reads as having thickness
    var top = tileTop(ctx, cam, cx, cy, size, height);
    ctx.fillStyle = shade(colour, -45);
    for (var i = 0; i < 4; i++) {
      var a = top[i], b = top[(i + 1) % 4];
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      ctx.lineTo(b[0], b[1] + depth); ctx.lineTo(a[0], a[1] + depth);
      ctx.closePath(); ctx.fill();
    }
    tileTop(ctx, cam, cx, cy, size, height);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** One arm, from its link chain, in its own base frame rotated to the table. */
  function drawArm(ctx, cam, arm, theme) {
    var mount = arm.mount || { x: 0, y: 0, yaw_deg: 90 };
    var links = arm.links_mm;
    var colour = arm.colour || '#12A594';
    var down = arm.status === 'down';

    // base plinth, always drawn so a dead arm still shows where it stands
    ctx.globalAlpha = down ? 0.35 : 1;
    drawTile(ctx, cam, mount.x, mount.y, 0.055, shade(colour, -62), 0.014, 1);

    if (!links || links.length < 2) {
      ctx.globalAlpha = 1;
      return;
    }

    var yaw = (mount.yaw_deg === undefined ? 90 : mount.yaw_deg) * Math.PI / 180;
    var cos = Math.cos(yaw), sin = Math.sin(yaw);
    var pts = links.map(function (p) {
      var ax = p[0] / 1000, ay = p[1] / 1000, az = p[2] / 1000;
      // the arm's own frame, turned to face the way it is mounted
      return project(mount.x + ax * cos - ay * sin, mount.y + ax * sin + ay * cos, az, cam);
    });

    // segments, thick to thin from base to tool
    var unit = cam.scale / 1000;                     // screen pixels per millimetre
    var widths = [13, 11, 9, 7];
    for (var i = 0; i < pts.length - 1; i++) {
      ctx.strokeStyle = shade(colour, i === 0 ? -55 : -10 - i * 8);
      ctx.lineWidth = Math.max(2, (widths[i] || 7) * unit);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[i][0], pts[i][1]);
      ctx.lineTo(pts[i + 1][0], pts[i + 1][1]);
      ctx.stroke();
    }
    // joints
    for (i = 1; i < pts.length - 1; i++) {
      ctx.fillStyle = shade(colour, 25);
      ctx.beginPath();
      ctx.arc(pts[i][0], pts[i][1], Math.max(1.5, 5 * unit), 0, Math.PI * 2);
      ctx.fill();
    }
    // the gripper, open or closed on a tile
    var tip = pts[pts.length - 1];
    ctx.strokeStyle = arm.holding ? '#FFB224' : shade(colour, 40);
    ctx.lineWidth = Math.max(1.5, 3 * unit);
    var spread = (arm.holding ? 5 : 10) * unit;
    var finger = 14 * unit;
    ctx.beginPath();
    ctx.moveTo(tip[0] - spread, tip[1] - finger); ctx.lineTo(tip[0] - spread, tip[1] + finger * 0.3);
    ctx.moveTo(tip[0] + spread, tip[1] - finger); ctx.lineTo(tip[0] + spread, tip[1] + finger * 0.3);
    ctx.stroke();

    // name tag
    ctx.globalAlpha = down ? 0.5 : 1;
    ctx.fillStyle = theme.text;
    ctx.font = '500 11px ' + theme.font;
    ctx.textAlign = 'center';
    var base = project(mount.x, mount.y, 0, cam);
    ctx.fillText(arm.name || arm.id, base[0], base[1] + 30 * unit * 1.1 + 14);
    if (down) {
      ctx.fillStyle = theme.danger;
      ctx.fillText('offline', base[0], base[1] + 30 * unit * 1.1 + 27);
    }
    ctx.globalAlpha = 1;
  }

  function drawTable(ctx, cam, theme) {
    var b = cam.table;
    var corners = [
      project(b.x0, b.y0, 0, cam), project(b.x1, b.y0, 0, cam),
      project(b.x1, b.y1, 0, cam), project(b.x0, b.y1, 0, cam)
    ];
    ctx.beginPath();
    ctx.moveTo(corners[0][0], corners[0][1]);
    for (var i = 1; i < 4; i++) ctx.lineTo(corners[i][0], corners[i][1]);
    ctx.closePath();
    ctx.fillStyle = theme.table;
    ctx.fill();
    ctx.strokeStyle = theme.tableEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /**
   * Draw one frame.
   * @param snapshot the /snapshot payload: job, arms, staging, workcell
   */
  function render(canvas, snapshot, opts) {
    var ctx = canvas.getContext('2d');
    var dpr = global.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr; canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var theme = opts.theme;
    var cam = fit(w, h, snapshot, opts.zoom);

    drawTable(ctx, cam, theme);

    var wc = (snapshot && snapshot.workcell) || null;
    var jobForPlate = snapshot && snapshot.job;
    var board = wc ? wc.board : { origin: [0, 0.125], pitch_m: 0.025, tile_size_m: 0.021 };
    var job = snapshot && snapshot.job;
    var tileH = (wc && wc.tile_height_m) || 0.012;

    // A plate under the target area, so the picture being built is obvious
    // against the loose tiles lying either side of it.
    if (job) {
      var pr = job.rows || job.size, pc = job.cols || job.size;
      var halfW = (pc * board.pitch_m) / 2, halfH = (pr * board.pitch_m) / 2;
      var plate = [
        project(board.origin[0] - halfW, board.origin[1] - halfH, 0.001, cam),
        project(board.origin[0] + halfW, board.origin[1] - halfH, 0.001, cam),
        project(board.origin[0] + halfW, board.origin[1] + halfH, 0.001, cam),
        project(board.origin[0] - halfW, board.origin[1] + halfH, 0.001, cam)
      ];
      ctx.beginPath();
      ctx.moveTo(plate[0][0], plate[0][1]);
      for (var q = 1; q < 4; q++) ctx.lineTo(plate[q][0], plate[q][1]);
      ctx.closePath();
      ctx.fillStyle = theme.plate;
      ctx.fill();
      ctx.strokeStyle = theme.plateEdge;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // the board: a slot for every cell, filled in as tiles land
    if (job) {
      var rows = job.rows || job.size, cols = job.cols || job.size;
      for (var i = 0; i < job.cells.length; i++) {
        var c = job.cells[i];
        var r = Math.floor(i / cols), col = i % cols;
        var cx = board.origin[0] + (col - (cols - 1) / 2) * board.pitch_m;
        var cy = board.origin[1] + (r - (rows - 1) / 2) * board.pitch_m;

        if (!c.colour) continue;                       // nothing wanted here
        if (c.status === 'placed') {
          drawTile(ctx, cam, cx, cy, board.tile_size_m, opts.colourOf(c.colour), tileH, 1);
        } else {
          // an outline of what is still to come
          tileTop(ctx, cam, cx, cy, board.tile_size_m, 0.0005);
          ctx.strokeStyle = opts.colourOf(c.colour);
          ctx.globalAlpha = c.status === 'claimed' ? 0.95 : 0.5;
          ctx.lineWidth = c.status === 'claimed' ? 2.5 : 1.4;
          ctx.setLineDash(c.status === 'claimed' ? [] : [4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
    }

    // the loose tiles waiting in each arm's staging area
    var staging = (snapshot && snapshot.staging) || {};
    Object.keys(staging).forEach(function (armId) {
      staging[armId].forEach(function (slot) {
        if (slot.taken || !slot.colour) return;
        drawTile(ctx, cam, slot.at[0], slot.at[1], board.tile_size_m,
                 opts.colourOf(slot.colour), tileH, 0.95);
      });
    });

    // the arms, far ones first so nearer ones overlap correctly
    var arms = ((snapshot && snapshot.arms) || []).slice().sort(function (a, b) {
      var ay = (a.mount || {}).y || 0, by = (b.mount || {}).y || 0;
      return ay - by;
    });
    arms.forEach(function (a) { drawArm(ctx, cam, a, theme); });

    return { arms: arms.length, drew: !!job };
  }

  global.TableView = { render: render, project: project };
})(window);
