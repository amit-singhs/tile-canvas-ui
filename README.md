# Tile Canvas

The web UI for the robot tile-canvas demo on a **mimik mimOE** mesh.

You draw a picture on a grid of coloured tiles, press **Send to robots**, and SO-101 robot
arms on the mesh build it out of real tiles. Up to four arms share the work, and arms can
join while a build is running. The same software drives simulated arms or real ones.

The demo is four repositories, kept side by side in one folder:

| Repo | What it is | Runs as |
|---|---|---|
| `tile-canvas-ui` (this one) | the web UI and the 3D view of the bench | a mim |
| `tile-board-state` | the one shared world: the design, which arm does which tile, the trays, room to move | a mim, exactly one on the mesh |
| `tile-arm-agent` | one per arm: takes work from board-state, drives its arm | a mim on each arm's machine |
| `so101-ros` | one per arm: ROS 2 (ros2_control, controllers, MoveIt) and the skill server | a Docker container on each arm's machine |

Click a heading to open it.

<details>
<summary><b>Architecture: what talks to what</b></summary>

<br>

**With simulated arms**, everything can run on one machine. Each arm is a full ROS 2 stack;
only the motors at the bottom are simulated.

```mermaid
flowchart LR
  user([You, in a browser]) --> ui[canvas-ui mim<br/>web UI + 3D view]
  ui <--> bs[(board-state mim<br/>the shared world)]
  bs <--> ag1[arm-agent mim<br/>arm A]
  bs <--> ag2[arm-agent mim<br/>arm B]
  ag1 --> ros1[so101-ros container<br/>skill server - MoveIt - ros2_control]
  ag2 --> ros2[so101-ros container<br/>skill server - MoveIt - ros2_control]
  ros1 --> sim1[[simulated motors]]
  ros2 --> sim2[[simulated motors]]
```

**With real arms**, exactly one box changes: the simulated motors become the real arm's
motor driver, on the USB cable. Everything above it is the same code.

```mermaid
flowchart LR
  user([You, in a browser]) --> ui[canvas-ui mim]
  ui <--> bs[(board-state mim)]
  bs <--> ag1[arm-agent mim]
  ag1 --> ros1[so101-ros container<br/>hardware:=real]
  ros1 -- USB --> arm1[[SO-101 arm]]
```

**Spread over a mesh** (several machines on one network): board-state and the UI on any one
node; every arm on its own node with its agent and its ROS container. The agents find
board-state through mimOE discovery.

```mermaid
flowchart TB
  subgraph n1 [Node 1 - any laptop or PC]
    ui[canvas-ui mim]
    bs[(board-state mim)]
  end
  subgraph n2 [Node 2 - AMD box or Mac]
    a2[arm-agent mim] --> r2[so101-ros container] --> m2[[arm A: real or simulated]]
  end
  subgraph n3 [Node 3 - AMD box or Mac]
    a3[arm-agent mim] --> r3[so101-ros container] --> m3[[arm B: real or simulated]]
  end
  ui <--> bs
  bs <-.->|Wi-Fi / LAN| a2
  bs <-.->|Wi-Fi / LAN| a3
```

| Piece | What it decides |
|---|---|
| canvas-ui | nothing; it shows the design, the build and the arms |
| board-state | where each arm stands, which arm does which tile, tray stock, and grants room to move so two arms never touch |
| arm-agent | asks for the next tile, asks for room, tells its arm to pick and place |
| skill server | turns "pick here, place there" into poses and gripper commands |
| MoveIt + ros2_control | the joint path, its timing, and how far the fingers close (they stop on the tile) |
| motors | simulated, or the real SO-101 |

</details>

<details>
<summary><b>1. Prerequisites</b></summary>

<br>

To run the whole demo on one Mac (or Linux PC):

- **The four repos** cloned into one folder, keeping their names: `so101-ros`,
  `tile-board-state`, `tile-arm-agent`, `tile-canvas-ui`.
- **Node.js 18 or newer** (`node -v`).
- **Python 3.10 or newer** (`python3 --version`).
- **Docker Desktop**, running, for the real ROS 2 stack. Check with `docker version`. If the
  command is not found, add it to your path:
  `export PATH="$PATH:/Applications/Docker.app/Contents/Resources/bin"`.
- About **6 GB of disk** for the ROS image, and 8 GB of RAM or more.
- In each Node repo, once: `npm install`.

No robot, no mimOE and no ROS installation on the Mac itself: ROS lives in the Docker image.

To deploy onto a mesh you also need **mimOE** on every node (see section 4).

</details>

<details>
<summary><b>2. Run it end to end on your machine</b></summary>

<br>

**Once:** build the ROS image (15 to 25 minutes the first time):

```bash
cd so101-ros
docker build -t so101-ros -f docker/Dockerfile .
docker run --rm so101-ros test        # optional: checks ROS and MoveIt work
```

**Every time:** start the bench from this repo:

```bash
cd tile-canvas-ui
ROS=1 ./tools/run-bench.sh            # four arms, each a ROS 2 stack in Docker
```

Open <http://localhost:8097/>, draw something and press **Send to robots**. Ctrl+C stops
everything. Logs are in `.data/logs/`.

Variations:

```bash
ARMS=2 ROS=1 ./tools/run-bench.sh     # start with two arms
ARMS=1 ROS=1 ./tools/run-bench.sh     # start with one, add more while it builds:
ROS=1 ./tools/add-arm.sh              #   in a new terminal, once per extra arm (4 at most)
./tools/run-bench.sh                  # no Docker: a Python stand-in for the ROS stack
```

What to expect:

- **Grid sizes** are set by the arm's reach. Two arms finish any grid up to 6×6; a 7×7
  needs all four. Sizes the bench cannot build are greyed out.
- **Adding an arm** while it builds: it takes the next free place on the table, nobody else
  moves, and it starts sharing the work. Tiles no arm on the bench can reach yet are
  outlined, and the UI says to add an arm. Ctrl+C in an arm's terminal takes it away.
- The **Bench** card has the setup sheet: table size, where each arm and tray goes.

**Several Macs on one Wi-Fi** (simulated arms, without mimOE):

```bash
# Mac 1: board-state and the UI, no arms
ARMS=0 ./tools/run-bench.sh
# every other Mac, once per arm (ROS=1 for the ROS stack)
BOARD_HOST=<Mac 1's IP> ROS=1 ./tools/add-arm.sh
```

Open the UI on Mac 1. If macOS asks, allow incoming connections for `node` and Docker.

</details>

<details>
<summary><b>3. Swapping a simulated arm for a real SO-101</b></summary>

<br>

Only the bottom layer changes: the simulated motors become the arm's motor driver. The UI,
board-state, the arm agent, the skill server, MoveIt and the controllers stay exactly as
they are.

**What changes**

| | Simulated | Real |
|---|---|---|
| ROS launch argument | `hardware:=sim` (the default) | `hardware:=real port:=/dev/ttyACM0` |
| Docker | as is | add `--device /dev/ttyACM0` |
| Where the arm stands | board-state places it | you bolt it where the setup sheet says, and give that position: `mount_x:=… mount_y:=… mount_yaw:=…` |
| Tiles | simulated | real tiles in the arm's tray |

**Steps**

1. **Set up the table** from the setup sheet (UI → Bench card, or
   `curl http://<board-state>/api/board-state/v1/bench`): table size, where each arm is bolted
   and which way it faces, where its tray goes. Positions are from the centre of the board,
   in metres.
2. **Plug the arm in** to its AMD box over USB and find its port (`ls /dev/ttyACM*`).
3. **Start ROS with the real hardware** and the arm's measured position:

   ```bash
   docker run -d --restart unless-stopped --name so101 \
     --device /dev/ttyACM0 -p 8110:8110 so101-ros \
     hardware:=real port:=/dev/ttyACM0 arm_id:=arm-a \
     mount_x:=-0.080 mount_y:=-0.234 mount_yaw:=71
   ```

4. **Check it before it builds anything.** With the arm clear of everything:

   ```bash
   docker exec so101 bash -c 'source /opt/ros/jazzy/setup.bash && source /ws/so101-ros/ros2_ws/install/setup.bash && \
     cd /ws/so101-ros && SO101_BACKEND=moveit SO101_HARDWARE=real \
     python3 -m unittest discover -s test -p test_contract.py -v'
   ```

5. Start its arm agent (section 4). board-state sees an arm that states its own position,
   gives it the nearest place on the bench, and reports in `/state` how far it is from where
   the sheet wants it (`off_bench_mm`).

Real and simulated arms can share one bench.

**Before the first real run**

- **The motor driver.** The image does not include one yet. `hardware:=real` expects a
  ros2_control plugin for the SO-101's Feetech STS3215 servos; the default name is
  `feetech_ros2_driver/FeetechHardwareInterface`. Add your driver's source under
  `so101-ros/ros2_ws/src/`, add its name to the `colcon build` line in
  `docker/Dockerfile`, and rebuild. If its plugin has another name, pass
  `hardware_plugin:=<package>/<Class>`.
- **Calibrate the gripper.** `so101-ros/config/so101.kinematics.yaml` maps jaw angle to
  finger gap (15.8 mm at 0°, 1.29 mm per degree). Check it with a 16 mm tile: it decides
  whether a stopped jaw counts as holding one.
- The real-hardware path has not yet been run against a real arm.

</details>

<details>
<summary><b>4. Build the images and deploy them on devices (e.g. an AMD box with an arm)</b></summary>

<br>

**On every node: install mimOE** (once):

```bash
curl -L https://raw.githubusercontent.com/mimik-mimOE/mimOE-SE/main/install-mimOE-ai.sh | bash
```

mimOE answers on `http://localhost:8083`. If it asks for an MCM API key (mimOE Studio →
Settings), save it once:

```bash
mkdir -p ~/.mimoe && echo 'MCM_API_KEY=<your key>' >> ~/.mimoe/mimoe-api-key.env
```

**Each mim** is built the same way, in its repo: webpack makes an ES5 bundle and
mimik's packager wraps it into an image in `mim/deploy/`.

```bash
npm install
npm run mim:build                       # -> mim/deploy/<name>-v1-1.0.0.tar
npm run mim:deploy                      # upload it to this node's mimOE and start it
npm run mim:deploy -- --redeploy        # replace a running one
```

**Which node gets what**

| Node | Install |
|---|---|
| Any one node (a laptop is fine) | `tile-board-state` mim (exactly one on the mesh) and `tile-canvas-ui` mim |
| Each arm's node (AMD box) | `so101-ros` Docker image and `tile-arm-agent` mim |

**On each AMD box with an arm**

1. Install Docker, then build the ROS image there (it builds for the box's own CPU):

   ```bash
   cd so101-ros
   docker build -t so101-ros -f docker/Dockerfile .
   ```

2. Start ROS with the real hardware and the arm's position (section 3, step 3). With
   `--restart unless-stopped` it comes back after a reboot.
3. Deploy the arm agent, pointed at the local skill server and given a unique id:

   ```bash
   cd tile-arm-agent
   npm install && npm run mim:build
   ARM_ID=arm-a SKILL_SERVER_URL=http://127.0.0.1:8110 npm run mim:deploy
   ```

   It finds board-state by mimOE discovery. To pin it instead, add
   `BOARD_STATE_URL=http://<node>:8083/api/board-state/v1`.

**On the board-state node**

```bash
cd tile-board-state && npm install && npm run mim:build && npm run mim:deploy
cd ../tile-canvas-ui && npm install && npm run mim:build && npm run mim:deploy
```

Open `http://<that node's IP>:8083/api/canvas-ui/v1/` from any browser on the network.

**Checks**

```bash
curl -s http://<board-state node>:8083/api/board-state/v1/state    # arms listed, each with a bench slot
curl -s http://<arm node>:8110/healthcheck                         # the arm's ROS stack is up
```

mims need nothing started and survive reboots: mimOE runs them per request. The ROS container
is the one long-running process on an arm's node.

</details>

---

### Reference: the UI in more detail

<details>
<summary><b>What this is, and what it is not</b></summary>

<br>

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

</details>

<details>
<summary><b>Run it on your machine (2 minutes)</b></summary>

<br>

You need **Node.js 18 or newer**. Check with `node -v`; if that fails, install the LTS build
from <https://nodejs.org> and open a new terminal.

```bash
cd tile-canvas-ui
npm install        # first time only
npm start
```

Open **<http://localhost:8097>**. That is the whole thing — no mimOE needed yet.

If `board-state` is running too (`npm start` in that repo), this finds it by itself and
the header switches from **Demo mode** to **Mesh**. Nothing to configure either side.

Stop it with `Ctrl + C`. To start from a clean slate: `npm start -- --fresh`.

### The two views

**Design** is the grid editor. **Table** is the bench: both arms, the loose
tiles in each arm's staging area, and the board filling in square by square as
they place them. Sending a design switches you to Table automatically, because
that is the part worth watching.

Nothing in the Table view is simulated in the browser. board-state says where
the board, the slots and the tiles are; each arm agent reports where its joints
are right now, read from its ROS side. It is drawn with plain canvas rather
than a 3D library, because the mesh has to work with no internet and WebGL
would be a CDN away.

An arm that stops answering is drawn greyed with its base still in place and
**offline** under its name — so you can see which arm died and where it stands.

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

</details>

<details>
<summary><b>Run it on mimOE (the real setup)</b></summary>

<br>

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

</details>

<details>
<summary><b>Sharing a link (Vercel or any static host)</b></summary>

<br>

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

</details>

<details>
<summary><b>Connecting it to the mesh</b></summary>

<br>

Set one environment variable at deploy time:

**You normally set nothing.** The mim works out where `board-state` is, in this order,
probing each one before believing it:

| | Source | When |
|---|---|---|
| 1 | **Entered by hand** | Someone set it in the connection panel |
| 2 | **Pinned at deploy time** | `BOARD_STATE_URL` was set |
| 3 | **Found on the mesh** | mimOE link-local discovery saw a `board-state-v1` service |
| 4 | **Detected automatically** | A board-state answering on this machine (`:8096`, or mimOE on `:8083`) |
| 5 | *nothing* | Demo mode: the build is simulated in this mim |

So on a laptop, `npm start` in both repos is enough — no flags, no environment variables.
On mimOE, discovery takes over and there is still nothing to configure.

### The connection panel

Click the status pill in the header. It shows what you are connected to and how it was
found, lists every board-state available, and takes an address by hand — useful for
pointing at another machine during a demo. **Back to automatic** clears it.

A typed address is checked before it is saved, so a wrong one is refused with the reason
rather than silently breaking the UI.

| Variable | Default | Meaning |
|---|---|---|
| `BOARD_STATE_URL` | *(empty)* | Pin board-state to one URL, skipping discovery |
| `INSIGHT_API_KEY` | `1234` | Insight API key, from the mesh-foundation addon `.ini` |
| `DEMO_ARMS` | `2` | Demo mode only: how many arms to simulate. |
| `DEMO_TILE_SECONDS` | `1.4` | Demo mode only: seconds an arm takes per tile. |

### How it finds board-state

`mim/src/discovery.js` asks mimOE's **Insight API**, which ships pre-deployed with the
mesh-foundation addon:

```
GET http://localhost:8083/mimik-mesh/insight/v1/nodes?type=linkLocal
Authorization: Bearer <INSIGHT_API_KEY>
```

Each node returns its addresses and a `services[]` list whose `serviceType` is the mim
image name, so board-state is found by looking for `board-state-v1` — by what a node
runs, not by an address in a config file. Deploy it on any machine, move it later, and
nothing here changes.

Link-local discovery needs no JWT and no cloud, so this works offline. It covers one
subnet; spanning networks needs account-based discovery and a stored JWT.

`BOARD_STATE_URL` still wins when set, which is how you point at a board-state running
locally during development.

### The contract with board-state

The `board-state` repo implements these. Anything else implementing them works too:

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

</details>

<details>
<summary><b>Demo mode</b></summary>

<br>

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

</details>

<details>
<summary><b>The HTTP API</b></summary>

<br>

Relative to the mim base path (`/api/canvas-ui/v1` on mimOE, or `/` locally).

| Route | Does |
|---|---|
| `GET /` | The web app: one self-contained HTML page, no external requests |
| `GET /snapshot` | What the UI polls: `{ mode, job, arms }` |
| `POST /job` | Send a design: `{ size, cells[] }` → `202` |
| `DELETE /job` | Stop the current build |
| `POST /demo/arm` | Demo mode only: `{ arm, action: "drop" \| "up" }` |
| `GET /connection` | Where board-state is, how it was found, and what else is available |
| `POST /connection` | Point at one by hand: `{ url }` — checked before it is saved |
| `DELETE /connection` | Back to automatic |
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

</details>

<details>
<summary><b>What's in the box</b></summary>

<br>

```
tile-canvas-ui/
├── web/                 The web app, authored as normal files
│   ├── index.html       Markup and all the styling
│   ├── app.js           Grid editor, presets, polling, send
│   ├── table.js         The Table view: the bench, drawn from live mesh data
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

</details>

<details>
<summary><b>Troubleshooting</b></summary>

<br>

- **"Mesh unreachable" in the header.** The page cannot reach its own mim. Check the
  terminal is still running, and that the URL matches the port it printed.
- **Demo mode when you expected live.** Nothing answered. Open the connection panel: it
  lists what it found and lets you enter an address. Or `curl .../connection`.
- **Nothing found on mimOE.** The board-state mim is not deployed, or it is on another
  subnet. Check with
  `curl 'http://localhost:8083/mimik-mesh/insight/v1/nodes?type=linkLocal' -H 'Authorization: Bearer 1234'`.
- **`EADDRINUSE` on start.** Another process has the port: `npm start -- --port 8099`.
- **The UI loads on this machine but not from a phone.** Use the machine's IP rather than
  `localhost`, and check the firewall allows the port (8083 for mimOE, 8097 locally).
- **`npm run mim:deploy` says the MCM API is unreachable.** mimOE is not running, or
  `MCM_API_KEY` is not set. See step 1 above.
- **The logo doesn't appear.** The file must be at `web/assets/logo.svg` (or `.png`).
  `npm run build:ui` prints which logo it used, or says it found none.
- **Changes to `web/` don't show.** `ui.js` is generated. Run `npm run build:ui`, or just
  `npm start`, and hard-refresh the browser.

</details>

<details>
<summary><b>License</b></summary>

<br>

MIT

</details>
