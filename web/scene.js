/* The Table view: the bench in 3D.
 *
 * Everything shown comes from the mesh. board-state says where the board, the
 * staging slots and the tiles are; each arm agent reports its joint angles,
 * read from its ROS side. Nothing is simulated here.
 *
 * Motion is drawn exactly, not chased. Each arm's skill server publishes the
 * move it is making -- start, end, start time and the synchronised trapezoid it
 * follows -- and every frame this view evaluates that same profile, as
 * cobot-sim's viewer does. Polling positions and easing toward them lagged and
 * overshot, which is how two arms could be drawn through each other when they
 * never were. A carried tile rides between the fingers.
 */

import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { buildArm } from './so101-arm.js';

var MM = 0.001;
var DEG = Math.PI / 180;

export function createScene(canvas, opts) {
  var options = opts || {};

  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;

  var scene = new THREE.Scene();
  // a lab-studio setting, as in cobot-sim: one even grey backdrop, distant fog
  var STUDIO = 0xa3a9af;
  scene.background = new THREE.Color(STUDIO);
  scene.fog = new THREE.Fog(STUDIO, 2.6, 7.5);

  // Image-based lighting, generated in code: PBR materials need something to
  // reflect, and the mesh has no internet to fetch an HDR from.
  var pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
  scene.environmentIntensity = 0.8;

  var camera = new THREE.PerspectiveCamera(38, 1, 0.05, 20);
  // The whole system works in a Z-up table frame, as robots do. Three.js is
  // Y-up by default, so say otherwise once, here, rather than rotating
  // everything else into place.
  camera.up.set(0, 0, 1);

  var controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  // once the viewer drags, the camera is theirs until they press Reset
  var userMoved = false;
  controls.addEventListener('start', function () { userMoved = true; });
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.22;
  controls.maxDistance = 1.8;
  controls.maxPolarAngle = Math.PI * 0.49;          // never go under the table
  controls.update();

  /* ── lighting, after cobot-sim: warm key with soft 4K shadows, cool rim, fill ── */

  var hemi = new THREE.HemisphereLight(0xf3f6ff, 0x8a8478, 0.35);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);

  var key = new THREE.DirectionalLight(0xfff4e8, 2.7);
  key.position.set(-0.55, -0.8, 1.2);
  key.target.position.set(0, 0.12, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.near = 0.2;
  key.shadow.camera.far = 3.2;
  var ext = 0.7;
  key.shadow.camera.left = -ext; key.shadow.camera.right = ext;
  key.shadow.camera.top = ext; key.shadow.camera.bottom = -ext;
  key.shadow.bias = -0.00015;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 5;
  key.shadow.blurSamples = 16;
  scene.add(key, key.target);

  var rim = new THREE.DirectionalLight(0xdde8ff, 1.1);
  rim.position.set(0.6, 0.9, 0.8);
  scene.add(rim);

  var fill = new THREE.DirectionalLight(0xffffff, 0.35);
  fill.position.set(0.75, -0.6, 0.3);
  scene.add(fill);

  /* ── the bench ───────────────────────────────────────────────────── */

  var world = new THREE.Group();
  scene.add(world);

  function noise(size, base, amp, repeat) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d'), img = g.createImageData(size, size);
    for (var i = 0; i < size * size; i++) {
      var v = Math.max(0, Math.min(255, base + (Math.random() - 0.5) * amp));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    return t;
  }

  // light laminate bench, as cobot-sim's
  var tableTop = new THREE.Mesh(
    new THREE.BoxGeometry(0.90, 0.80, 0.022),
    new THREE.MeshPhysicalMaterial({
      color: 0xdedcd7, roughness: 0.42, roughnessMap: noise(256, 128, 30, 3),
      clearcoat: 0.25, clearcoatRoughness: 0.5
    })
  );
  tableTop.position.set(0, 0.14, -0.011);
  tableTop.receiveShadow = true;
  world.add(tableTop);

  // dark grey felt work mat
  var felt = noise(512, 127, 70, 6);
  var mat = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.42, 0.0015),
    new THREE.MeshPhysicalMaterial({
      color: 0x45494f, roughness: 0.95, roughnessMap: felt, bumpMap: felt, bumpScale: 0.6,
      sheen: 0.4, sheenRoughness: 0.9, sheenColor: 0x9aa0a6
    })
  );
  mat.position.set(0, 0.15, 0.0008);
  mat.receiveShadow = true;
  world.add(mat);

  var boardPlate = null, boardGrid = null;
  var tileGeo = null, tileSize = 0, tileH = 0.012;
  // what tiles rest on: the felt mat, and the board insert lying on it
  var MAT_TOP = 0.00155, BOARD_TOP = 0.0027;
  var boardRect = null;                      // [x0, y0, x1, y1] of the board insert
  var dropped = [];                          // tiles let go and falling, or landed
  var GRAVITY = 9.81;
  var tiles = new Map();                    // key -> { mesh, parentedTo }
  var arms = new Map();                     // id -> { model, target, current, gripper, label }
  var labelGroup = new THREE.Group();
  world.add(labelGroup);

  function disposeTree(obj) {
    obj.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) { m.dispose(); });
    });
  }

  /* ── the board ───────────────────────────────────────────────────── */

  function buildBoard(board, rows, cols) {
    if (boardPlate) { world.remove(boardPlate); disposeTree(boardPlate); }
    boardPlate = new THREE.Group();

    var w = cols * board.pitch_m + 0.012, h = rows * board.pitch_m + 0.012;
    var plate = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, BOARD_TOP - MAT_TOP),
      new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.7, metalness: 0.05 })
    );
    plate.position.set(board.origin[0], board.origin[1], (BOARD_TOP + MAT_TOP) / 2);
    boardRect = [board.origin[0] - w / 2, board.origin[1] - h / 2, board.origin[0] + w / 2, board.origin[1] + h / 2];
    plate.receiveShadow = true;
    boardPlate.add(plate);

    // engraved cell outlines, so empty slots are visible
    var pts = [];
    for (var i = 0; i <= cols; i++) {
      var x = board.origin[0] + (i - cols / 2) * board.pitch_m;
      pts.push(x, board.origin[1] - rows / 2 * board.pitch_m, BOARD_TOP + 0.0002,
               x, board.origin[1] + rows / 2 * board.pitch_m, 0.0042);
    }
    for (i = 0; i <= rows; i++) {
      var y = board.origin[1] + (i - rows / 2) * board.pitch_m;
      pts.push(board.origin[0] - cols / 2 * board.pitch_m, y, BOARD_TOP + 0.0002,
               board.origin[0] + cols / 2 * board.pitch_m, y, 0.0042);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    boardPlate.add(new THREE.LineSegments(geo,
      new THREE.LineBasicMaterial({ color: 0x3b434d, transparent: true, opacity: 0.9 })));

    world.add(boardPlate);
  }

  /* ── tiles ───────────────────────────────────────────────────────── */

  function tileMaterial(hex) {
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex), roughness: 0.38, metalness: 0.0,
      envMapIntensity: 0.9
    });
  }

  function ensureTileGeo(size, height) {
    height = height || 0.012;
    if (tileGeo && Math.abs(size - tileSize) < 1e-6 && Math.abs(height - tileH) < 1e-6) return;
    if (tileGeo) tileGeo.dispose();
    tileSize = size; tileH = height;
    // the workcell's own tile: 16 mm square, 12 mm tall, with a small chamfer
    // on top -- the same block the gripper's pads are closing on
    tileGeo = new THREE.BoxGeometry(size, size, height, 1, 1, 1);
    var pos = tileGeo.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var z = pos.getZ(i);
      if (z > 0) { pos.setX(i, pos.getX(i) * 0.94); pos.setY(i, pos.getY(i) * 0.94); }
    }
    tileGeo.computeVertexNormals();
  }

  function supportUnder(x, y) {
    if (boardRect && x > boardRect[0] && x < boardRect[2] && y > boardRect[1] && y < boardRect[3]) return BOARD_TOP;
    return MAT_TOP;
  }

  // tiles being dropped into a tray by the (unseen) operator: key -> start time
  var drops = new Map();
  var DROP_S = 0.45, DROP_H = 0.07;

  function setTile(key, x, y, colour, z, dropIn) {
    var t = tiles.get(key);
    if (!t) {
      var m = new THREE.Mesh(tileGeo, tileMaterial(colour));
      m.castShadow = true; m.receiveShadow = true;
      world.add(m);
      t = { mesh: m, carried: false };
      tiles.set(key, t);
      if (dropIn) drops.set(key, { t0: performance.now() / 1000, rest: 0 });   // a refill: it falls in, it does not pop up
    }
    t.seen = true;
    if (!t.carried) {
      var rest = (z === undefined ? MAT_TOP + tileH / 2 : z);
      var dr = drops.get(key);
      if (dr) dr.rest = rest;
      t.mesh.position.set(x, y, dr ? rest + DROP_H : rest);     // tick() lets it fall
    }
    if (t.mesh.material.color.getHex() !== new THREE.Color(colour).getHex()) {
      t.mesh.material.color.set(colour);
    }
    return t;
  }

  /* ── arms ────────────────────────────────────────────────────────── */

  function ensureArm(info, links) {
    var a = arms.get(info.id);
    if (a) return a;
    var model = buildArm(new THREE.Color(info.colour || '#12A594').getHex(), links);
    // until the arm says otherwise it is parked as the real one parks: folded,
    // turned away from the middle of the bench (so101-ros skills.REST_POSE)
    // (URDF degrees: REST_POSE [±90, -20, 70, 98, 0] in the solver's convention)
    var side = info.mount && info.mount.x < 0 ? -90 : 90;
    var rest = [side, -34.06, -3.48, 95.39, 0];
    var holder = new THREE.Group();
    holder.add(model.root);
    world.add(holder);
    a = {
      model: model, holder: holder,
      current: rest.slice(), target: rest.slice(),
      grip: 1, gripTarget: 1, down: false, carrying: null,
      motion: null, offset: null, holding: false, placed: false
    };
    arms.set(info.id, a);
    return a;
  }

  /* ── the frame loop ──────────────────────────────────────────────── */

  var latest = null;
  var running = true;
  var clock = new THREE.Clock();

  // the same synchronised trapezoid the arm itself follows
  // (so101-ros/so101_skills/kinematics.py: trap_s)
  function trapS(T, ta, t) {
    if (T <= 1e-9 || t >= T) return 1;
    if (t <= 0) return 0;
    ta = Math.min(ta, T / 2);
    if (ta < 1e-9) return t / T;
    var vn = 1 / (T - ta);
    if (t < ta) return 0.5 * vn / ta * t * t;
    if (t < T - ta) return 0.5 * vn * ta + vn * (t - ta);
    var r = T - t;
    return 1 - 0.5 * vn / ta * r * r;
  }

  var GRIP_OPEN = 60, GRIP_CLOSED = 4;          // so101.kinematics.yaml: gripper

  /**
   * Where the arm is right now, from the trajectory its controller is
   * executing: a JointTrajectory (URDF names, degrees, time from start, and
   * velocities), interpolated between points the way a joint_trajectory_
   * controller does -- cubic Hermite on position and velocity. The same
   * message comes from MoveIt on the real arm and from the simulator.
   */
  function evaluate(a) {
    var m = a.motion;
    if (!m) return false;
    var now = Date.now() / 1000 + a.offset;
    var tr = m.trajectory;
    if (tr && tr.points && tr.points.length) {
      var pts = tr.points, t = now - tr.t0, n = pts.length;
      if (t <= pts[0].t) a.current = pts[0].q.slice(0, 5);
      else if (t >= pts[n - 1].t) a.current = pts[n - 1].q.slice(0, 5);
      else {
        var i = 0;
        while (i < n - 2 && pts[i + 1].t < t) i++;
        var p0 = pts[i], p1 = pts[i + 1], h = p1.t - p0.t, u = (t - p0.t) / h;
        var h00 = 2 * u * u * u - 3 * u * u + 1, h10 = u * u * u - 2 * u * u + u;
        var h01 = -2 * u * u * u + 3 * u * u, h11 = u * u * u - u * u;
        for (var j = 0; j < 5; j++) {
          var v0 = p0.v ? p0.v[j] : 0, v1 = p1.v ? p1.v[j] : 0;
          a.current[j] = h00 * p0.q[j] + h10 * h * v0 + h01 * p1.q[j] + h11 * h * v1;
        }
      }
    }
    var g = m.gripper;
    if (g) {
      var k = g.T > 0 ? Math.min(1, Math.max(0, (now - g.t0) / g.T)) : 1;
      a.jawDeg = g.from + (g.to - g.from) * k;   // URDF degrees: exactly where the jaw is
    }
    return !!(tr && tr.points) || !!g;
  }

  var _tcp = new THREE.Vector3();

  function approach(current, target, maxStep) {
    var d = target - current;
    if (Math.abs(d) <= maxStep) return target;
    return current + Math.sign(d) * maxStep;
  }

  function tick() {
    if (!running) return;
    requestAnimationFrame(tick);

    var dt = Math.min(clock.getDelta(), 0.1);
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (w && h && (canvas.width !== w * renderer.getPixelRatio() || camera.aspect !== w / h)) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      if (!userMoved) frameAll();
      camera.updateProjectionMatrix();
    }

    arms.forEach(function (a) {
      if (!evaluate(a)) {
        // an arm that does not publish its moves: chase its samples, as before
        var rate = 120 * dt;
        for (var i = 0; i < 5; i++) a.current[i] = approach(a.current[i], a.target[i], rate);
        a.grip = approach(a.grip, a.gripTarget, 3.5 * dt);
      }
      a.model.setUrdf(a.current);               // URDF degrees, as /joint_states
      if (a.jawDeg !== undefined && a.jawDeg !== null) a.model.setJawUrdf(a.jawDeg);
      else a.model.setGripper(a.grip);
      // a carried tile is a child of the hand: it moves exactly as the hand does
    });

    // refilled tray tiles fall into place
    drops.forEach(function (dr, key) {
      var t = tiles.get(key);
      if (!t) { drops.delete(key); return; }
      var k = (performance.now() / 1000 - dr.t0) / DROP_S;
      if (k >= 1) { t.mesh.position.z = dr.rest; drops.delete(key); return; }
      t.mesh.position.z = dr.rest + DROP_H * (1 - k * k);
    });

    // tiles that have been let go fall, level out, and come to rest
    var tnow = Date.now() / 1000;
    for (var k = 0; k < dropped.length; k++) {
      var d = dropped[k];
      var u = d.fall > 0 ? Math.min(1, (tnow - d.t0) / d.fall) : 1;
      d.mesh.position.set(d.from.x, d.from.y, d.from.z - (d.from.z - d.toZ) * u * u);
      d.mesh.quaternion.copy(d.q0).slerp(d.qLevel, u);
    }

    controls.update();
    renderer.render(scene, camera);
  }


  /* ── grasping, as a parallel gripper does it (after cobot-sim) ────────── */

  var _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _p = new THREE.Vector3(),
      _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

  /** The tray tile this arm is on its way to, if the snapshot says which. */
  function promisedTile(armId) {
    var slots = (latest.staging || {})[armId] || [];
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].claimedFor !== undefined) return { key: 'stage-' + armId + '-' + i, slot: slots[i] };
    }
    return null;
  }

  /**
   * The pads have closed on a tile. It keeps the pose it had relative to the
   * hand at that moment -- centred between the pads, square to them, at the
   * height it was gripped -- and from then on is a child of the hand.
   */
  // Tray tiles that have been lifted, by slot, with the cell they were lifted
  // for. The cell stays "claimed" until the arm is home again, seconds after
  // the tile is down; without this the tray drew it back in the meantime.
  var lifted = {};

  function grasp(a, info) {
    var src = promisedTile(info.id);
    if (src) lifted[src.key] = src.slot.claimedFor;
    var t = src && tiles.get(src.key);
    var colour = src ? src.slot.colour : null;
    if (colour === null) {
      var cells = (latest.job && latest.job.cells) || [];
      for (var i = 0; i < cells.length; i++) if (cells[i].arm === info.id && cells[i].status === 'claimed') colour = cells[i].colour;
    }
    var held = new THREE.Mesh(tileGeo, tileMaterial(options.colourOf(colour || 1)));
    held.castShadow = true; held.receiveShadow = true;
    a.holder.updateMatrixWorld(true);
    var hand = a.model.tcp;
    if (t) {
      t.mesh.updateMatrixWorld(true);
      // where the tile actually is, relative to the grip point
      _inv.copy(hand.matrixWorld).invert();
      _m.multiplyMatrices(_inv, t.mesh.matrixWorld).decompose(_p, _q, _s);
      // parallel pads centre the part between them and square it to them
      _p.x = 0; _p.y = 0;
      _p.z = Math.max(-0.006, Math.min(0.006, _p.z));
      held.position.copy(_p);
      held.quaternion.identity();
      world.remove(t.mesh); t.mesh.material.dispose(); tiles.delete(src.key);
      a.fromSlot = src.key;
    } else {
      // no tray tile to measure against: use where the arm says it holds it
      held.position.set(0, 0, info.held ? info.held.offset_m : -0.002);
    }
    hand.add(held);
    a.carrying = held;
    a.carryingColour = colour;
  }

  /** The pads have opened: the tile falls from where it is, under gravity. */
  function letGo(a) {
    var m = a.carrying;
    a.carrying = null;
    m.updateMatrixWorld(true);
    m.matrixWorld.decompose(_p, _q, _s);
    m.parent.remove(m);
    world.add(m);
    m.position.copy(_p); m.quaternion.copy(_q);
    _e.setFromQuaternion(_q, 'ZYX');
    var level = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, _e.z, 'ZYX'));
    var toZ = supportUnder(_p.x, _p.y) + tileH / 2;
    var h = Math.max(0, _p.z - toZ);
    dropped.push({ mesh: m, from: _p.clone(), toZ: toZ, q0: _q.clone(), qLevel: level,
                   t0: Date.now() / 1000, fall: Math.sqrt(2 * h / GRAVITY), born: Date.now() / 1000 });
  }

  /** A landed tile hands over to the board's own record of it, without a flicker. */
  function adoptDropped(x, y) {
    for (var i = 0; i < dropped.length; i++) {
      var p = dropped[i].mesh.position;
      if (Math.hypot(p.x - x, p.y - y) < 0.008) {
        world.remove(dropped[i].mesh); dropped[i].mesh.material.dispose();
        dropped.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  function sweepDropped() {
    var tnow = Date.now() / 1000;
    for (var i = dropped.length - 1; i >= 0; i--) {
      if (tnow - dropped[i].born > 25) {                // a tile dropped off the board
        world.remove(dropped[i].mesh); dropped[i].mesh.material.dispose();
        dropped.splice(i, 1);
      }
    }
  }

  /* ── applying a snapshot ─────────────────────────────────────────── */

  var primed = false;          // after the first snapshot: new tray tiles are refills

  function update(snapshot) {
    latest = snapshot || {};
    var wc = latest.workcell || {};
    var board = wc.board || { origin: [0, 0.125], pitch_m: 0.020, tile_size_m: 0.016 };
    var job = latest.job;
    ensureTileGeo(board.tile_size_m || 0.016, wc.tile_height_m || 0.012);

    var rows = job ? (job.rows || job.size) : 4;
    var cols = job ? (job.cols || job.size) : 4;
    if (!boardPlate || boardPlate.userData.key !== rows + 'x' + cols + ':' + board.pitch_m) {
      buildBoard(board, rows, cols);
      boardPlate.userData.key = rows + 'x' + cols + ':' + board.pitch_m;
    }

    tiles.forEach(function (t) { t.seen = false; });
    sweepDropped();

    // placed tiles
    if (job) {
      for (var i = 0; i < job.cells.length; i++) {
        var c = job.cells[i];
        if (!c.colour || c.status !== 'placed') continue;
        var r = Math.floor(i / cols), col = i % cols;
        if (!tiles.has('cell-' + i)) {
          adoptDropped(board.origin[0] + (col - (cols - 1) / 2) * board.pitch_m,
                       board.origin[1] + (r - (rows - 1) / 2) * board.pitch_m);
        }
        setTile('cell-' + i,
          board.origin[0] + (col - (cols - 1) / 2) * board.pitch_m,
          board.origin[1] + (r - (rows - 1) / 2) * board.pitch_m,
          options.colourOf(c.colour), BOARD_TOP + tileH / 2);
      }
    }

    // the bench's own extent, so the camera can fill the frame with it
    var span = new THREE.Box3();
    var halfW = (cols - 1) / 2 * board.pitch_m + (board.tile_size_m || 0.016);
    var halfH = (rows - 1) / 2 * board.pitch_m + (board.tile_size_m || 0.016);
    span.expandByPoint(new THREE.Vector3(board.origin[0] - halfW, board.origin[1] - halfH, 0));
    span.expandByPoint(new THREE.Vector3(board.origin[0] + halfW, board.origin[1] + halfH, 0));

    // loose tiles in each arm's staging area
    var staging = latest.staging || {};
    Object.keys(staging).forEach(function (armId) {
      staging[armId].forEach(function (slot, idx) {
        span.expandByPoint(new THREE.Vector3(slot.at[0], slot.at[1], 0));
        var arm = arms.get(armId);
        var key = 'stage-' + armId + '-' + idx;
        if (lifted[key] !== undefined && lifted[key] !== slot.claimedFor) delete lifted[key];  // refilled since
        var stillThere = !slot.taken || (slot.claimedFor !== undefined && !(arm && arm.carrying)
                                         && lifted[key] !== slot.claimedFor);
        if (!stillThere || !slot.colour) return;
        // a tile that appears in a tray during a build is a refill: drop it in
        setTile(key, slot.at[0], slot.at[1], options.colourOf(slot.colour), undefined,
                !!(latest.job && primed));
      });
    });

    // tiles that vanished from the snapshot
    tiles.forEach(function (t, key) {
      if (t.seen || t.carried) return;
      world.remove(t.mesh);
      t.mesh.material.dispose();
      tiles.delete(key);
    });

    // arms
    var seenArms = {};
    (latest.arms || []).forEach(function (a) { if (a && a.id) seenArms[a.id] = true; });
    arms.forEach(function (a, id) {
      if (seenArms[id]) return;
      // an arm that has left the mesh must leave the bench too: leaving it
      // standing there is what made the view disagree with itself
      if (a.carrying) { letGo(a); }
      world.remove(a.model.root);
      disposeTree(a.model.root);
      arms.delete(id);
    });

    var links = wc.links || null;
    (latest.arms || []).forEach(function (info) {
      var a = ensureArm(info, links);
      var m = info.mount || { x: 0, y: 0, yaw_deg: 90 };
      a.holder.position.set(m.x, m.y, 0);
      a.holder.rotation.z = (m.yaw_deg === undefined ? 90 : m.yaw_deg) * DEG;

      if (info.joints_deg && info.joints_deg.length >= 5) {
        a.target = info.joints_deg.slice(0, 5);
      }
      a.holding = !!info.holding;
      a.gripTarget = info.holding ? 0 : 1;
      if (typeof info.gripper_deg === 'number' && !(info.motion && info.motion.gripper)) a.jawDeg = info.gripper_deg;
      if (info.motion && (info.motion.trajectory || info.motion.gripper)) {
        // The arm's clock and ours differ by a fixed amount plus the trip here.
        // The largest (server - client) seen is the best estimate of the fixed
        // part, because the trip can only make a sample look older.
        var est = info.motion.now - Date.now() / 1000;
        a.offset = a.offset === null ? est : Math.max(a.offset - 0.002, est);
        a.motion = info.motion;
      }
      a.down = info.status === 'down';
      a.model.setGhost(a.down);

      // a carried tile rides with the gripper
      if (info.holding && !a.carrying) grasp(a, info);
      else if (!info.holding && a.carrying) letGo(a);
      span.expandByPoint(new THREE.Vector3(m.x || 0, m.y || 0, 0));
    });

    // Frame the bench — the board, the trays, the arms' footprint — and give it
    // only the headroom a working arm uses. Fitting a fully extended arm would
    // shrink the thing the viewer actually came to watch, so an elbow is
    // allowed to reach past the top of the frame now and then.
    span.expandByPoint(new THREE.Vector3(span.min.x, span.min.y, WORKING_HEIGHT));
    setFocus(span);
    primed = true;
  }

  // What the view is actually about: the board, the staging trays and the arms.
  // Deliberately NOT the table slab — that is scenery, and letting it into the
  // fit is what pushed the bench into the middle distance.
  var focus = new THREE.Box3(
    new THREE.Vector3(-0.2, -0.05, 0), new THREE.Vector3(0.2, 0.3, 0.2));

  function setFocus(box) {
    if (!box || box.isEmpty()) return;
    focus.copy(box);
    fitScenery(box);
    if (!userMoved) frameAll();
  }

  // The bench and mat follow whatever the workcell turns out to be, so a 4x4
  // and a 10x10 both sit on furniture that looks made for them.
  function fitScenery(box) {
    var cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
    var w = box.max.x - box.min.x, d = box.max.y - box.min.y;
    var matW = w + 0.10, matD = d + 0.10;
    mat.geometry.dispose();
    mat.geometry = new THREE.BoxGeometry(matW, matD, 0.0015);
    mat.position.set(cx, cy, 0.0008);
    tableTop.geometry.dispose();
    tableTop.geometry = new THREE.BoxGeometry(matW + 0.18, matD + 0.16, 0.022);
    tableTop.position.set(cx, cy, -0.011);
  }

  // Look from this direction; how far back is worked out from the contents, so
  // a 4x4 bench and a 10x10 bench both fill the frame.
  var EYE = new THREE.Vector3(0.58, -0.80, 0.46).normalize();
  var MARGIN = 1.02;
  // a parked SO-101 stands about 30 cm tall; keep most of it in shot
  var WORKING_HEIGHT = 0.24;

  var _c = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();

  function frameAll() {
    var centre = focus.getCenter(_c);

    // camera basis for the fixed viewing direction
    var back = EYE.clone();                                  // centre -> camera
    var right = new THREE.Vector3(0, 0, 1).cross(back);
    if (right.lengthSq() < 1e-9) right.set(1, 0, 0);
    right.normalize();
    var up = back.clone().cross(right).normalize();

    var tanV = Math.tan(camera.fov * Math.PI / 360);
    var tanH = tanV * Math.max(0.2, camera.aspect);

    // Fit the eight corners of the bench, not a sphere around it: a bench is
    // wide and flat, and a sphere wastes most of the frame on empty air.
    var dist = 0.1, radius = 0.1;
    for (var i = 0; i < 8; i++) {
      _r.set(i & 1 ? focus.max.x : focus.min.x,
             i & 2 ? focus.max.y : focus.min.y,
             i & 4 ? focus.max.z : focus.min.z).sub(centre);
      radius = Math.max(radius, _r.length());
      var depth = _r.dot(back);                              // + = nearer the camera
      dist = Math.max(dist,
        Math.abs(_r.dot(right)) / tanH + depth,
        Math.abs(_r.dot(up)) / tanV + depth);
    }
    dist *= MARGIN;

    controls.target.copy(centre);
    camera.position.copy(centre).addScaledVector(back, dist);
    camera.near = Math.max(0.01, dist - radius * 2);
    camera.far = dist + radius * 4;
    camera.updateProjectionMatrix();
    userMoved = false;
    controls.update();
  }

  renderer.setSize(canvas.clientWidth || 600, canvas.clientHeight || 450, false);
  camera.aspect = (canvas.clientWidth || 600) / (canvas.clientHeight || 450);
  frameAll();
  tick();

  return {
    update: update,
    reset: frameAll,
    /** The live arms, so the drawing can be checked against the robot's FK. */
    arms: function () {
      var out = [];
      arms.forEach(function (a, id) { out.push({ id: id, model: a.model }); });
      return out;
    },
    setBackground: function (hex) { scene.background = hex ? new THREE.Color(hex) : null; },
    dispose: function () {
      running = false;
      controls.dispose();
      disposeTree(scene);
      renderer.dispose();
      pmrem.dispose();
    }
  };
}
