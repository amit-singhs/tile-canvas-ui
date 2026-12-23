/* A SO-101 built from the same numbers the robot uses.
 *
 * The arm is five revolute joints and a gripper: shoulder pan about the
 * vertical, three pitch joints in one plane, then a roll at the wrist. The
 * group hierarchy below mirrors that chain exactly, so setting five angles is
 * all it takes to pose the arm — no inverse kinematics in the browser, and no
 * chance of the drawing disagreeing with the real pose.
 *
 * The look follows the real thing: STS3215 serial servos in dark housings,
 * joined by 3D-printed brackets in a light PLA, with each arm's own accent
 * colour on the printed parts so two arms are easy to tell apart.
 *
 * Link lengths come from the workcell, which comes from board-state, which
 * comes from the URDF. Change the robot and this follows. */

import * as THREE from './vendor/three.module.js';

var MM = 0.001;

/** Rounded box: every printed part has a chamfer, and it reads as plastic. */
function roundedBox(w, h, d, r, seg) {
  var shape = new THREE.Shape();
  var x = -w / 2, y = -h / 2;
  r = Math.min(r, Math.min(w, h) / 2 - 1e-5);
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  var geo = new THREE.ExtrudeGeometry(shape, {
    depth: d, bevelEnabled: true, bevelThickness: Math.min(0.0012, d / 6),
    bevelSize: Math.min(0.0012, r / 2), bevelSegments: 2, curveSegments: seg || 6
  });
  geo.translate(0, 0, -d / 2);
  geo.computeVertexNormals();
  return geo;
}

function materials(accent) {
  return {
    // 3D-printed PLA: matte, a little rough, no metal
    pla: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.62, metalness: 0.0 }),
    plaAccent: new THREE.MeshStandardMaterial({ color: accent, roughness: 0.52, metalness: 0.0 }),
    // servo housings: dark engineering plastic with a slight sheen
    servo: new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.42, metalness: 0.05 }),
    servoCap: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.35, metalness: 0.1 }),
    // horns, screws, shafts
    metal: new THREE.MeshStandardMaterial({ color: 0xb9bec5, roughness: 0.28, metalness: 0.9 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.9, metalness: 0.0 })
  };
}

/** One STS3215-shaped servo, centred on its output shaft. */
function servo(mat, scale) {
  var g = new THREE.Group();
  var w = 40 * MM * (scale || 1), h = 20 * MM * (scale || 1), d = 35 * MM * (scale || 1);

  var body = new THREE.Mesh(roundedBox(w, d, h, 2.5 * MM), mat.servo);
  body.rotation.x = Math.PI / 2;
  body.position.z = -d * 0.18;
  body.castShadow = true; body.receiveShadow = true;
  g.add(body);

  var cap = new THREE.Mesh(roundedBox(w * 0.96, d * 0.3, h * 1.02, 2 * MM), mat.servoCap);
  cap.rotation.x = Math.PI / 2;
  cap.position.set(0, 0, -d * 0.18 + d * 0.33);
  g.add(cap);

  // output shaft and horn
  var horn = new THREE.Mesh(new THREE.CylinderGeometry(7 * MM, 7 * MM, 3.5 * MM, 20), mat.metal);
  horn.rotation.x = Math.PI / 2;
  horn.position.z = h / 2 + 1 * MM;
  horn.castShadow = true;
  g.add(horn);
  var hub = new THREE.Mesh(new THREE.CylinderGeometry(3 * MM, 3 * MM, 5 * MM, 12), mat.metal);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = h / 2 + 2 * MM;
  g.add(hub);
  return g;
}

/** A printed bracket: two side plates joined by a web, the SO-101's signature. */
function bracket(mat, length, width, accent) {
  var g = new THREE.Group();
  var t = 3.2 * MM;
  var w = width || 34 * MM;
  var face = accent ? mat.plaAccent : mat.pla;

  [-1, 1].forEach(function (side) {
    var plate = new THREE.Mesh(roundedBox(t, w * 0.78, length, 2 * MM), face);
    plate.position.set(side * (w / 2 - t / 2), 0, length / 2);
    plate.castShadow = true; plate.receiveShadow = true;
    g.add(plate);
  });
  var web = new THREE.Mesh(roundedBox(w - 2 * t, 5 * MM, length * 0.82, 1.5 * MM), face);
  web.position.set(0, -w * 0.3, length / 2);
  web.castShadow = true;
  g.add(web);
  return g;
}

function screw(mat, x, y, z) {
  var s = new THREE.Mesh(new THREE.CylinderGeometry(1.6 * MM, 1.6 * MM, 2 * MM, 8), mat.metal);
  s.rotation.x = Math.PI / 2;
  s.position.set(x, y, z);
  return s;
}

/**
 * Build one arm.
 * @param links  { base_height, shoulder_to_elbow, elbow_to_wrist, wrist_to_roll, roll_to_tcp }
 * @returns { root, joints, setAngles, setGripper, tcp }
 */
export function buildArm(accent, links) {
  var L = links || {};
  // Defaults are the real SO-101, measured from the official URDF; they must
  // match so101-ros/config/so101.kinematics.yaml (a test checks), or the arm
  // drawn here stops agreeing with the arm the solver moves.
  var baseH = L.base_height || 0.1166;          // table to the shoulder-lift axis
  var offset = L.shoulder_offset !== undefined ? L.shoulder_offset : 0.0304;
  var l1 = L.shoulder_to_elbow || 0.1160;
  var l2 = L.elbow_to_wrist || 0.1350;
  var l3 = L.wrist_to_roll || 0.0620;
  var l4 = L.roll_to_tcp || 0.0985;
  // the turntable sits low; the shoulder rides above it on a yoke, set forward
  var turnH = Math.min(0.0624, baseH - 0.020);
  var mat = materials(accent || 0x12a594);

  var root = new THREE.Group();

  // ── base: a printed plate with rubber feet, and the pan servo on top
  var plate = new THREE.Mesh(roundedBox(78 * MM, 78 * MM, 7 * MM, 6 * MM), mat.pla);
  plate.position.z = 3.5 * MM;
  plate.receiveShadow = true; plate.castShadow = true;
  root.add(plate);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) {
    var foot = new THREE.Mesh(new THREE.CylinderGeometry(5 * MM, 5.5 * MM, 2.5 * MM, 12), mat.rubber);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(c[0] * 30 * MM, c[1] * 30 * MM, 1.2 * MM);
    root.add(foot);
  });

  // the pan joint turns about the vertical, so its shaft points up. It sits on
  // the plate, inside a printed collar that carries the load to the base —
  // without that column the shoulder appears to float above the plate.
  var panServo = servo(mat, 1);
  panServo.position.z = 7 * MM;
  root.add(panServo);

  var collarH = Math.max(0.004, turnH - 7 * MM);
  var collar = new THREE.Mesh(
    new THREE.CylinderGeometry(27 * MM, 31 * MM, collarH, 28, 1, true), mat.pla);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = 7 * MM + collarH / 2;
  collar.castShadow = true; collar.receiveShadow = true;
  collar.material = collar.material.clone();
  collar.material.side = THREE.DoubleSide;
  root.add(collar);

  var collarLip = new THREE.Mesh(
    new THREE.CylinderGeometry(29 * MM, 29 * MM, 3 * MM, 28), mat.plaAccent);
  collarLip.rotation.x = Math.PI / 2;
  collarLip.position.z = turnH - 1.5 * MM;
  collarLip.castShadow = true;
  root.add(collarLip);

  // ── J1 shoulder pan, about the vertical
  var pan = new THREE.Group();
  pan.position.z = turnH;
  root.add(pan);
  var rise = baseH - turnH;                      // turntable to shoulder axis

  // the turntable the whole arm stands on
  var turntable = new THREE.Mesh(
    new THREE.CylinderGeometry(26 * MM, 26 * MM, 5 * MM, 28), mat.pla);
  turntable.rotation.x = Math.PI / 2;
  turntable.position.z = 2 * MM;
  turntable.castShadow = true;
  pan.add(turntable);

  // the shoulder yoke: two cheeks either side of the lift servo, rising from the
  // turntable to the shoulder axis and leaning forward to it
  [-1, 1].forEach(function (side) {
    var cheekH = rise + 16 * MM;
    var up = new THREE.Mesh(roundedBox(40 * MM, 5 * MM, cheekH, 3 * MM), mat.plaAccent);
    up.position.set(offset / 2, side * 24 * MM, cheekH / 2 - 2 * MM);
    up.castShadow = true;
    pan.add(up);
  });
  var yokeFoot = new THREE.Mesh(roundedBox(46 * MM, 52 * MM, 6 * MM, 3 * MM), mat.pla);
  yokeFoot.position.set(offset / 2, 0, 4 * MM);
  yokeFoot.castShadow = true;
  pan.add(yokeFoot);

  // ── J2 shoulder lift, above the turntable and set forward of it
  var lift = new THREE.Group();
  lift.position.set(offset, 0, rise);
  pan.add(lift);
  // the three pitch joints turn about Y, so their shafts point sideways
  var liftServo = servo(mat, 1);
  liftServo.rotation.x = -Math.PI / 2;
  lift.add(liftServo);
  var upper = bracket(mat, l1, 36 * MM, true);
  lift.add(upper);
  lift.add(screw(mat, 14 * MM, 14 * MM, 6 * MM));
  lift.add(screw(mat, -14 * MM, 14 * MM, 6 * MM));

  // ── J3 elbow
  var elbow = new THREE.Group();
  elbow.position.z = l1;
  lift.add(elbow);
  var elbowServo = servo(mat, 0.92);
  elbowServo.rotation.x = -Math.PI / 2;
  elbow.add(elbowServo);
  elbow.add(bracket(mat, l2, 32 * MM, false));

  // ── J4 wrist flex
  var wrist = new THREE.Group();
  wrist.position.z = l2;
  elbow.add(wrist);
  var wristServo = servo(mat, 0.8);
  wristServo.rotation.x = -Math.PI / 2;
  wrist.add(wristServo);
  wrist.add(bracket(mat, l3, 26 * MM, true));

  // ── J5 wrist roll, about the forearm axis
  var roll = new THREE.Group();
  roll.position.z = l3;
  wrist.add(roll);
  var rollServo = servo(mat, 0.7);
  roll.add(rollServo);

  // ── the gripper: a fixed jaw and a driven one
  var hand = new THREE.Group();
  hand.position.z = 16 * MM;
  roll.add(hand);

  var palm = new THREE.Mesh(roundedBox(30 * MM, 22 * MM, 14 * MM, 2.5 * MM), mat.pla);
  palm.position.z = 7 * MM;
  palm.castShadow = true;
  hand.add(palm);

  var jawLen = Math.max(0.018, l4 - 16 * MM);
  function jaw(sign) {
    var g = new THREE.Group();
    var blade = new THREE.Mesh(roundedBox(5 * MM, 16 * MM, jawLen, 1.5 * MM), mat.plaAccent);
    blade.position.z = jawLen / 2;
    blade.castShadow = true;
    g.add(blade);
    var pad = new THREE.Mesh(roundedBox(1.6 * MM, 13 * MM, jawLen * 0.7, 0.6 * MM), mat.rubber);
    pad.position.set(-sign * 3 * MM, 0, jawLen * 0.55);
    g.add(pad);
    g.position.z = 14 * MM;
    return g;
  }
  var jawA = jaw(1), jawB = jaw(-1);
  hand.add(jawA); hand.add(jawB);

  // where the fingertips meet: every pose goal refers to this point
  var tcp = new THREE.Object3D();
  tcp.position.z = jawLen;
  hand.add(tcp);

  var DEG = Math.PI / 180;

  return {
    root: root,
    tcp: tcp,
    /** Pose the arm from the five joint angles the robot reports, in degrees. */
    setAngles: function (a) {
      if (!a || a.length < 5) return;
      pan.rotation.z = a[0] * DEG;
      lift.rotation.y = a[1] * DEG;
      elbow.rotation.y = a[2] * DEG;
      wrist.rotation.y = a[3] * DEG;
      roll.rotation.z = a[4] * DEG;
    },
    /** 0 = closed on a tile, 1 = fully open. */
    setGripper: function (open) {
      var spread = 3 * MM + open * 12 * MM;
      jawA.position.x = spread;
      jawB.position.x = -spread;
    },
    /** Where the fingertips are, in the table frame — for checking against FK. */
    tcpWorld: function () {
      root.updateMatrixWorld(true);
      return tcp.getWorldPosition(new THREE.Vector3());
    },
    setGhost: function (on) {
      root.traverse(function (o) {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        o.material.transparent = on;
        o.material.opacity = on ? 0.28 : 1;
      });
    }
  };
}
