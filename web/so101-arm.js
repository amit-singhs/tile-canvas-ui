/* The SO-101, drawn from its official URDF.
 *
 * Every link's meshes and every joint's origin and axis come from
 * so101-geometry.js, which is generated from TheRobotStudio's URDF and STL
 * files. Nothing here is an artist's impression: it is the robot your team has
 * on the bench -- white printed parts, black STS3215 servos -- plus the wrist
 * camera fitted to theirs.
 *
 * The simulator plans in its own joint convention (0 = straight up, see
 * so101-ros/so101_skills/kinematics.py); the URDF's zeros and directions
 * differ. MAP converts, and was fitted numerically: across random poses the
 * fingertips drawn here land within about a millimetre of where the solver
 * puts them (a test checks it).
 */
import * as THREE from './vendor/three.module.js';
import { toCreasedNormals } from './vendor/BufferGeometryUtils.js';
import { SO101 } from './so101-geometry.js';

var DEG = Math.PI / 180;
var MM = 0.001;

// urdf = sign * (ours - offset), per joint, in degrees
export var MAP = {
  shoulder_pan:  [-1, 0],
  shoulder_lift: [1, 14.06],
  elbow_flex:    [1, 73.48],
  wrist_flex:    [1, 2.61],
  wrist_roll:    [1, 0]
};
var ORDER = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll'];
// the URDF's base_link origin sits 38.8 mm behind the turntable axis; the bench
// places arms by that axis
var PAN_AXIS_X = 0.0388;
// jaw angles measured from the meshes: 0 deg leaves a 15.8 mm gap (a tile in
// hand), -10 deg is shut, 28 deg is wide open for the approach
var JAW_SHUT = -8, JAW_HOLD = 0.15, JAW_OPEN = 28;
// The simulator's gripper scale (so101.kinematics.yaml: closed 4, open 60)
// spans the URDF jaw's -8..28 degrees.
var SIM_CLOSED = 4, SIM_OPEN = 60;
// The grip point: midway between the finger pads, on the wrist-roll axis,
// 98.3 mm down the hand. The URDF's gripper_frame sits on the fixed finger's
// inner face instead, 7.9 mm to one side, and a tile hung there dangled off
// one finger.
var GRIP_Z = -0.0983;

var geoCache = {};
function decode(b64, Type) {
  var s = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  var bytes = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Type(bytes.buffer);
}
function geometryOf(name) {
  if (geoCache[name]) return geoCache[name];
  var m = SO101.meshes[name];
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(decode(m.pos, Float32Array), 3));
  g.setIndex(new THREE.BufferAttribute(decode(m.idx, m.wide ? Uint32Array : Uint16Array), 1));
  // printed parts have hard edges and soft curves: crease at 35 degrees
  var creased = toCreasedNormals(g, 35 * DEG);
  g.dispose();
  creased.computeBoundingSphere();
  geoCache[name] = creased;
  return creased;
}

function noiseMap(size, base, amp) {
  if (typeof document === 'undefined') return null;      // tests run without a page
  var c = document.createElement('canvas');
  c.width = c.height = size;
  var g = c.getContext('2d');
  var img = g.createImageData(size, size);
  for (var i = 0; i < size * size; i++) {
    var v = Math.max(0, Math.min(255, base + (Math.random() - 0.5) * amp));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  var t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  return t;
}

var shared = null;
function materials() {
  if (shared) return shared;
  var grain = noiseMap(256, 150, 46);
  shared = {
    // matte white PLA: a little sheen, the faint grain of printed layers
    shell: new THREE.MeshPhysicalMaterial({
      color: 0xf1f1ec, roughness: 0.62, roughnessMap: grain, metalness: 0,
      clearcoat: 0.08, clearcoatRoughness: 0.6, sheen: 0.25, sheenRoughness: 0.7, sheenColor: 0xffffff
    }),
    // STS3215 housings: black, slightly glossy moulded plastic
    servo: new THREE.MeshPhysicalMaterial({
      color: 0x18191c, roughness: 0.42, metalness: 0.05, clearcoat: 0.35, clearcoatRoughness: 0.35
    }),
    camera: new THREE.MeshPhysicalMaterial({ color: 0x121315, roughness: 0.5, clearcoat: 0.3 }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.05, metalness: 0.2, clearcoat: 1 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.75 })
  };
  return shared;
}

function eulerOf(rpy) { return new THREE.Euler(rpy[0], rpy[1], rpy[2], 'ZYX'); }

/**
 * @param accent  the arm's colour, used only for a slim band at its base and a
 *                tag on the shoulder -- the real arms are all white, and two of
 *                them still need telling apart on screen
 */
export function buildArm(accent) {
  var mat = materials();
  var accentMat = new THREE.MeshPhysicalMaterial({
    color: accent || 0x12a594, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.2
  });

  var root = new THREE.Group();
  var base = new THREE.Group();
  base.position.x = -PAN_AXIS_X;
  root.add(base);

  var joints = {};
  var linkFrames = {};
  var meshes = [];

  function addLink(name, parent) {
    linkFrames[name] = parent;
    (SO101.links[name] || []).forEach(function (part) {
      var m = new THREE.Mesh(geometryOf(part.mesh), part.kind === 'servo' ? mat.servo : mat.shell);
      m.position.set(part.xyz[0], part.xyz[1], part.xyz[2]);
      m.rotation.copy(eulerOf(part.rpy));
      m.castShadow = true; m.receiveShadow = true;
      parent.add(m); meshes.push(m);
    });
    SO101.joints.forEach(function (j) {
      if (j.parent !== name) return;
      var origin = new THREE.Group();
      origin.position.set(j.xyz[0], j.xyz[1], j.xyz[2]);
      origin.rotation.copy(eulerOf(j.rpy));
      parent.add(origin);
      var motion = new THREE.Group();
      origin.add(motion);
      joints[j.name] = { motion: motion, axis: new THREE.Vector3(j.axis[0], j.axis[1], j.axis[2]).normalize() };
      addLink(j.child, motion);
    });
  }
  addLink(SO101.base, base);

  // a slim coloured band round the turntable, and a tag on the shoulder
  var band = new THREE.Mesh(new THREE.TorusGeometry(46 * MM, 2.2 * MM, 10, 64), accentMat);
  band.position.set(PAN_AXIS_X, 0, 3 * MM);
  base.add(band);
  var tag = new THREE.Mesh(new THREE.BoxGeometry(18 * MM, 1.2 * MM, 8 * MM), accentMat);
  tag.position.set(-20 * MM, 27.5 * MM, -20 * MM);
  if (linkFrames.shoulder_link) linkFrames.shoulder_link.add(tag);

  // the wrist camera fitted to the team's arm, looking down past the fingers
  var grip = linkFrames.gripper_link;
  if (grip) {
    var cam = new THREE.Group();
    cam.position.set(43 * MM, 0, -30 * MM);
    var body = new THREE.Mesh(new THREE.BoxGeometry(14 * MM, 26 * MM, 26 * MM), mat.camera);
    var lens = new THREE.Mesh(new THREE.CylinderGeometry(5 * MM, 5.5 * MM, 6 * MM, 24), mat.lens);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, -15 * MM);
    var bracket = new THREE.Mesh(new THREE.BoxGeometry(14 * MM, 18 * MM, 3 * MM), mat.shell);
    bracket.position.set(-10 * MM, 0, 8 * MM);
    var cable = new THREE.Mesh(new THREE.TorusGeometry(16 * MM, 1.6 * MM, 8, 24, Math.PI * 0.9), mat.cable);
    cable.position.set(2 * MM, 0, 22 * MM);
    cable.rotation.y = Math.PI / 2;
    [body, lens, bracket, cable].forEach(function (p) { p.castShadow = true; cam.add(p); });
    grip.add(cam);
  }

  var tcp = new THREE.Object3D();
  tcp.position.set(0, 0, GRIP_Z);
  (linkFrames.gripper_link || root).add(tcp);
  var jaw = joints.gripper;

  function setJoint(name, deg) {
    var j = joints[name];
    if (j) j.motion.quaternion.setFromAxisAngle(j.axis, deg * DEG);
  }

  var api = {
    root: root,
    tcp: tcp,
    /** Pose from the simulator's five joint angles, in its own convention (degrees). */
    setAngles: function (a) {
      if (!a || a.length < 5) return;
      for (var i = 0; i < ORDER.length; i++) {
        var map = MAP[ORDER[i]];
        setJoint(ORDER[i], map[0] * (a[i] - map[1]));
      }
    },
    /** URDF joint angles in degrees, exactly as /joint_states carries them:
     *  a {name: deg} object or an array in URDF order. No conversion: the
     *  model here is the URDF. */
    setUrdf: function (q) {
      if (!q) return;
      for (var i = 0; i < ORDER.length; i++) {
        var v = Array.isArray(q) ? q[i] : q[ORDER[i]];
        if (typeof v === 'number') setJoint(ORDER[i], v);
      }
    },
    /** The jaw at its URDF angle (the gripper joint), as the controller reports it. */
    setJawUrdf: function (deg) {
      if (jaw) jaw.motion.quaternion.setFromAxisAngle(jaw.axis, deg * DEG);
    },
    /** The jaw at the simulator's own gripper angle: exactly where it stopped. */
    setGripperDeg: function (deg) {
      var q = JAW_SHUT + (deg - SIM_CLOSED) * (JAW_OPEN - JAW_SHUT) / (SIM_OPEN - SIM_CLOSED);
      if (jaw) jaw.motion.quaternion.setFromAxisAngle(jaw.axis, q * DEG);
    },
    /** 0 = closed on a tile, 1 = wide open; below 0 shuts on nothing. */
    setGripper: function (open) {
      var q = open < 0 ? JAW_SHUT : JAW_HOLD + Math.min(1, open) * (JAW_OPEN - JAW_HOLD);
      if (jaw) jaw.motion.quaternion.setFromAxisAngle(jaw.axis, q * DEG);
    },
    tcpWorld: function () {
      root.updateMatrixWorld(true);
      return tcp.getWorldPosition(new THREE.Vector3());
    },
    setGhost: function (on) {
      root.traverse(function (o) {
        if (!o.isMesh) return;
        if (!o.userData.own) { o.material = o.material.clone(); o.userData.own = true; }
        o.material.transparent = on;
        o.material.opacity = on ? 0.28 : 1;
        o.material.depthWrite = !on;
      });
    }
  };
  return api;
}
