# Tile Canvas

The web UI for the robot tile-canvas demo on a **mimik mimOE** mesh.

You draw a picture on a grid of coloured tiles, press **Send to robots**, and the robot
arms on the mesh build that picture out of real tiles. This repository is the UI half:
a single **mim** (a mimOE microservice) that serves the page and passes designs to the mesh.

---

## 1. What this is, and what it is not

**It is** the front door of the system. One mim, deployed on any machine running mimOE.
Anyone on the network opens it in a browser, draws a design and sends it.

**It is not** the robots, and not the board. Those are separate deliverables:

| Piece | Repository | Does |
|---|---|---|
| **canvas-ui** | this one | Draw a design, send it, watch the build |
| **board-state** | separate | Owns the board, the tiles and the leases: the single source of truth |
| **arm agent** | separate | One per robot. Claims cells, tells ROS what to pick and place |
| **simulator** | separate | Replaces the real arm under ROS, so the same code runs with or without hardware |

So this repo has **no robot code and no board state of its own**. It talks to `board-state`
over HTTP, and `board-state` talks to the arms. If `board-state` is not running yet, the UI
falls back to a built-in simulation so you can still use and demo it (see
[Demo mode](#6-demo-mode)).

---

## 2. Run it on your machine (2 minutes)

You need **Node.js 18 or newer**. Check with `node -v`; if that fails, install the LTS build
from <https://nodejs.org> and open a new terminal.

```bash
cd tile-canvas-ui
npm install        # first time only
npm start
```

Open **<http://localhost:8097>**. That is the whole thing — no mimOE needed yet.

Stop it with `Ctrl + C`. To start from a clean slate: `npm start -- --fresh`.

### Using it

1. **Pick a colour** from the Tiles panel, or press <kbd>1</kbd>–<kbd>9</kbd>.
2. **Draw** on the grid. Click, or hold and drag to paint several tiles.
3. **Or start from a preset** — Smiley, Heart, Invader and so on — then edit it.
4. **Press Send to robots.** The grid locks and fills in as the arms place tiles.

Other controls: **Fill** pours colour into a connected area, **Pick** copies a colour
off the grid, **Random** makes a mirrored pattern, and the grid can be **4×4, 8×8 or 16×16**.
<kbd>Cmd/Ctrl</kbd>+<kbd>Z</kbd> undoes, <kbd>E</kbd> is the eraser.

Once a design is sent, **the UI is out of the loop**. Close the browser or shut the
UI machine down and the arms carry on building.

### The mimik logo

The header has a slot for it, but this repository does not ship the logo: it is a
trademarked brand asset. Save the official file as **`web/assets/logo.svg`** (a `.png`
works too) and `npm run build:ui` inlines it automatically — nothing is fetched at
runtime. With no file there the header simply starts with the Tile Canvas mark.
See `web/assets/README.md`, which also covers the dark-mode case.

---

## 3. Run it on mimOE (the real setup)

On mimOE this runs as a **mim**, and its URL is `http://<device>:8083/api/canvas-ui/v1/`.

1. **Install and start mimOE** (once):

   ```bash
   curl -L https://raw.githubusercontent.com/mimik-mimOE/mimOE-SE/main/install-mimOE-ai.sh | bash
   ```

   mimOE then answers on `http://localhost:8083`. If yours asks for an MCM API key
   (mimOE Studio → Settings), save it once:

   ```bash
   mkdir -p ~/.mimoe && echo 'MCM_API_KEY=<your key>' >> ~/.mimoe/mimoe-api-key.env
   ```

2. **Build the mim image** (webpack → ES5 bundle → mimOE image):

   ```bash
   npm run mim:build          # creates mim/deploy/canvas-ui-v1-1.0.0.tar
   ```

3. **Deploy it:**

   ```bash
   npm run mim:deploy
   # pointing at a real board-state on the mesh:
   BOARD_STATE_URL=http://<device>:8083/api/board-state/v1 npm run mim:deploy -- --redeploy
   ```

4. **Open it** at `http://localhost:8083/api/canvas-ui/v1/` — or from a phone or another
   laptop, swap `localhost` for that machine's IP.

> **There is nothing to start.** mims are serverless: mimOE runs the code per request.
> Once the deploy succeeds the URL answers. Nothing is left running, and nothing needs
> restarting after a reboot.

---

## 4. Sharing a link (Vercel or any static host)

To put the UI in front of someone who just wants to look at it, build the **static
preview**. It is one self-contained HTML file with no backend: the same demo engine the
mim runs, running in their browser instead.

```bash
npm run preview          # build it and serve it on http://localhost:8100
npm run build:preview    # build only -> preview/index.html
```

**Vercel.** `vercel.json` is already set up, so from the repository root:

```bash
npx vercel          # preview URL
npx vercel --prod   # production URL
```

Vercel runs `npm run build:preview` and serves `preview/`. Netlify, GitHub Pages,
Cloudflare Pages and S3 all work the same way: publish the `preview/` folder.

Tune a shared link with query parameters, no rebuild needed:

| Parameter | Example | Does |
|---|---|---|
| `arms` | `?arms=3` | How many arms to simulate |
| `pace` | `?pace=0.4` | Seconds per tile; lower is faster |

**Be clear about what it is.** The header badge reads **Preview · simulated arms**, and
the page is set to `noindex`. There is no mesh and no board-state behind it — it shows
the interface and the interaction, not robots. Use it to get an opinion on the UI; use a
mimOE deployment to show the system.

---

## 5. Connecting it to the mesh

Set one environment variable at deploy time:

| Variable | Default | Meaning |
|---|---|---|
| `BOARD_STATE_URL` | *(empty)* | Base URL of the `board-state` mim. Empty means demo mode. |
| `DEMO_ARMS` | `2` | Demo mode only: how many arms to simulate. |
| `DEMO_TILE_SECONDS` | `1.4` | Demo mode only: seconds an arm takes per tile. |

### The contract with board-state

`canvas-ui` expects exactly three endpoints. Anything implementing these works:

```http
POST   {BOARD_STATE_URL}/jobs            ← { size, cells[] }     start a build
DELETE {BOARD_STATE_URL}/jobs/current                            stop the build
GET    {BOARD_STATE_URL}/state           → { job, arms }         current state
```

`GET /state` returns:

```jsonc
{
  "job": {
    "size": 8,
    "total": 27,            // tiles this design needs
    "placed": 11,           // placed and verified
    "claimed": 2,           // in flight right now
    "done": false,
    "cells": [              // one per grid square, row-major
      { "colour": 1, "status": "pending", "arm": null },
      { "colour": 0, "status": "empty",   "arm": null },
      { "colour": 5, "status": "placed",  "arm": "arm-a" }
    ]
  },
  "arms": [
    { "id": "arm-a", "name": "Arm A", "colour": "#12A594",
      "status": "working", "placed": 6, "detail": "cell r3c5" }
  ]
}
```

A cell's `status` is `empty` (no tile wanted), `pending` (waiting), `claimed`
(an arm holds a lease on it) or `placed` (done). An arm's `status` is `idle`,
`working` or `down`.

**Design ids:** colours are palette ids `1`–`9`, and `0` means no tile. The palette is in
`web/app.js`; keep it in step with the physical tiles on the table.

---

## 6. Demo mode

With no `BOARD_STATE_URL`, this mim simulates the build itself so the UI can be
developed and demonstrated before the rest of the system exists. The badge in the
header reads **Demo mode**, so nobody mistakes it for real robots.

The simulation follows the same rules the real system will: arms prefer cells on their
own side of the table, each cell is held by one arm at a time, and a cell held by an arm
that drops out goes back into the pool for someone else.

Take an arm down and bring it back, to rehearse the failover moment:

```bash
curl -X POST localhost:8097/demo/arm -H 'content-type: application/json' \
  -d '{"arm":"demo-arm-1","action":"drop"}'
curl -X POST localhost:8097/demo/arm -H 'content-type: application/json' \
  -d '{"arm":"demo-arm-1","action":"up"}'
```

Watch the other arm pick up the abandoned cell and finish the picture.

---

## 7. The HTTP API

Relative to the mim base path (`/api/canvas-ui/v1` on mimOE, or `/` locally).

| Route | Does |
|---|---|
| `GET /` | The web app: one self-contained HTML page, no external requests |
| `GET /snapshot` | What the UI polls: `{ mode, job, arms }` |
| `POST /job` | Send a design: `{ size, cells[] }` → `202` |
| `DELETE /job` | Stop the current build |
| `POST /demo/arm` | Demo mode only: `{ arm, action: "drop" \| "up" }` |
| `GET /config` | Palette sizes, mode, which board-state is in use |
| `GET /healthcheck` | Liveness |

```bash
curl -s localhost:8097/config
curl -s -X POST localhost:8097/job -H 'content-type: application/json' \
  -d '{"size":4,"cells":[0,1,1,0, 1,0,0,1, 1,0,0,1, 0,1,1,0]}'
curl -s localhost:8097/snapshot
```

Designs are validated before they reach the mesh: the grid size, the cell count and every
palette id are checked, and an empty design is refused.

---

## 8. What's in the box

```
tile-canvas-ui/
├── web/                 The web app, authored as normal files
│   ├── index.html       Markup and all the styling
│   ├── app.js           Grid editor, presets, polling, send
│   ├── preview-shim.js  Answers the API in-browser for the static preview
│   └── assets/          Drop the mimik logo here (see that folder's README)
├── shared/demo-engine.js  The demo build: leases, sides, failover. Pure functions,
│                          run by the mim server-side and by the preview in-browser
├── mim/                 The mimik mim
│   ├── src/app.js       Routes
│   ├── src/board.js     board-state client + the demo simulation
│   ├── src/ui.js        Generated: web/ inlined as one string (not in git)
│   ├── config/          mimOE packaging and start settings
│   └── scripts/         deploy.sh (MCM API: upload image, start mim)
├── dev-server/          Local runtime with a mimOE-compatible context
├── tools/
│   ├── build-ui.js      Folds web/ (and the logo) into mim/src/ui.js
│   └── build-preview.js Builds the static preview/index.html
└── test/                Runs the mim the way mimOE does
```

**A mim is a single JavaScript bundle**, so the page has to travel inside it as a string.
`tools/build-ui.js` inlines `web/index.html` and `web/app.js` into `mim/src/ui.js`, and
refuses anything loaded from the internet — the mesh is expected to work offline, so there
are no CDNs, web fonts or external icons anywhere in the page.

### Changing the UI

Edit `web/index.html` or `web/app.js`, then:

```bash
npm start        # rebuilds ui.js and serves it
npm run build:ui # rebuild only
npm test         # 7 tests, ~2 s
```

`npm start` rebuilds every time, so the normal loop is edit, restart, refresh.

---

## 9. Troubleshooting

- **"Mesh unreachable" in the header.** The page cannot reach its own mim. Check the
  terminal is still running, and that the URL matches the port it printed.
- **Demo mode when you expected live.** `BOARD_STATE_URL` was not set at deploy time.
  Check with `curl .../config` and redeploy with the variable set.
- **`EADDRINUSE` on start.** Another process has the port: `npm start -- --port 8099`.
- **The UI loads on this machine but not from a phone.** Use the machine's IP rather than
  `localhost`, and check the firewall allows the port (8083 for mimOE, 8097 locally).
- **`npm run mim:deploy` says the MCM API is unreachable.** mimOE is not running, or
  `MCM_API_KEY` is not set. See step 1 above.
- **The logo doesn't appear.** The file must be at `web/assets/logo.svg` (or `.png`).
  `npm run build:ui` prints which logo it used, or says it found none.
- **Changes to `web/` don't show.** `ui.js` is generated. Run `npm run build:ui`, or just
  `npm start`, and hard-refresh the browser.

## License

MIT
