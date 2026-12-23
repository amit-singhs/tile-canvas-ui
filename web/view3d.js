/* Starts the 3D table view.
 *
 * Kept apart from app.js because it is an ES module — it imports Three.js,
 * which the mim serves from /vendor. app.js stays a plain script so the rest of
 * the UI works even if this never loads: a machine with no WebGL still gets the
 * design editor, and is told why the table is empty.
 */
import { createScene } from './scene.js';

var bridge = window.__tableBridge || {};

function fail(msg) {
  if (bridge.onError) bridge.onError(msg);
}

try {
  var canvas = document.getElementById('tableCanvas');
  if (!canvas) throw new Error('no canvas on the page');

  var probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) {
    throw new Error('This browser has no WebGL, so the bench cannot be drawn.');
  }

  var view = createScene(canvas, {
    colourOf: function (id) { return bridge.colourOf ? bridge.colourOf(id) : '#888888'; }
  });

  window.TableView3D = view;
  if (bridge.onReady) bridge.onReady();
  if (bridge.current && bridge.current()) view.update(bridge.current());
} catch (err) {
  fail(err && err.message ? err.message : String(err));
}
