# Vendored libraries

Three.js and two of its example modules, committed here on purpose.

The mesh is expected to work with no internet, so nothing may come from a CDN.
The mim serves these files itself at `/vendor/<name>`, and the page imports them
from there.

| File | Version | From |
|---|---|---|
| `three.module.js` | 0.170.0 | `three/build/three.module.min.js` |
| `OrbitControls.js` | 0.170.0 | `three/examples/jsm/controls/OrbitControls.js` |
| `RoomEnvironment.js` | 0.170.0 | `three/examples/jsm/environments/RoomEnvironment.js` |

The two example modules import `three` by bare name; their import lines are
rewritten to `./three.module.js` so they resolve without a bundler.

To update: `npm i --no-save three@<version>`, copy the three files again, redo
that rewrite, and note the new version here.
