# Architecture

How the code is organised. The page is built from data, drawn by a viewer, and edited by a plugin; a small server
keeps the data.

## The rule

The viewer knows nothing of the editor. `src/editor/` plugs into `viewer.events` and the block registry, and the page
runs without it (read only) when there is no server. Business rules and validation live in `src/shared/` and on the
server; the interface only shows state.

## Folders

| Path | What |
|-|-|
| `src/main.js` | the entry: loads the map from the server (or the office folder's), builds the viewer, installs the editor, agents and the other optional parts; the query flags (`?debug`, `?agents=1`, `?crowd=N`, `?ora=`) are read here. `?agents=1` draws the server's agents; invented ones need `?crowd=N` or `?debug&demo=1` |
| `offices/` | the office folders: `demo/` is the invented office with its map, roof, tour and people ([the fields](reference.md#the-office-folder)). `server/office.js` reads and checks one, `/api/map` sends it, `src/shared/office.js` hands it to every module |
| `src/shared/` | code used by both the page and the server: block kinds and their fields (`kinds-schema.js`), map operations (`map-ops.js`), the map file format, the furniture a block can name in `model` (`furniture.js`), the walk grid, the agents' schedule, look and gait |
| `src/data/` | the people models' sizes and the game's default texts |
| `src/scene/` | what a block looks like: materials, textures, patterns, one builder per kind (`kind-builders.js`), the block registry (`blocks.js`), the map builder (`map.js`), the Blender models (`organic.js`) |
| `src/viewer/` | the camera and the low-resolution pixel pipeline, lights and the map clock, the walk trail, the tour, view settings, the agents and characters on the map, the TV screen, the render loop (`viewer.js`) |
| `src/editor/` | the server API, the map store (save queue, undo, live merge), selection, pointer and touch, the catalogue, properties, comments |
| `src/ui/` | interface parts: sheets, bars, controls, toasts, icons, the display panel, and all visible text in `strings.js` |
| `src/ui-kit/` | the same components on one page without the map, fed with sample data |
| `src/admin/` | the admin page (React): accounts, requests, invites, backed by `src/admin/components/ui/` |
| `src/pages/`, `src/join/`, `src/loading/` | the small pages of the server (invite, request for access, sign-in, consent), the page that explains how to connect an agent, and the loading screen |
| `src/brand/` | the bit-4i mark and its dot wordmark |
| `server/` | `server.js` (map, history, comments, live events, built on Node's `http`). By topic: map and office (`office*.js`, `map-*.js`, `brand-files.js`), accounts and invites (`owner-auth.js`, `invite*.js`, `auth-store.js`, `mail-domains.js`), the MCP server for agents (`mcp-*.js`), the game (`game-*.js`, `agent-*.js`, `shrine.js`, `chess-match.js`, `buzz-ledger.js`), TV (`tv-*.js`), weather and diagnostics (`weather.js`, `perf.js`) |
| `scripts/` | `bit4i.mjs`, the agent's command line for comments and map operations; `start.mjs` for `npm start`; the checks and image tools |
| `deploy/` | the installer and backup for a server, see [deploy.md](deploy.md) |
| `tools/blender/` | scripts that generate the `.glb` models, see [making-models.md](making-models.md) |
| `test/` | `unit/` (`node --test`), `e2e/` (Playwright), see [the tests](reference.md#tests) |

## From data to pixels

1. `map.json` lists zones; each zone lists blocks (`id`, `kind`, `pos`, `rot`, fields of the kind).
2. `src/scene/map.js` builds the ground and asks `blocks.js` for one block per entry. The registry finds the builder
   of the kind (or a Blender model when a rule matches and the look is not `?organico=0`) and keeps blocks by id.
3. `src/viewer/viewer.js` owns the three.js scene and the frame loop. The camera rig renders the scene at low
   resolution and scales it up so each art pixel keeps its screen size. A shader lights outward folds using depth
   and normals.
4. The UI calls the viewer's setters (wall mode, light, zoom) and listens to `viewer.events`.

## Viewer

The viewer uses t3ssel8r-style pixel art; [the style guide](style-guide.md) has the rules.

## The server and the editor

`server/server.js` serves the build and an HTTP API; the editor's side of it is `src/editor/api.js`. How edits flow
and how they are saved is in `map-ops.md`.

## Where to look when

| You want to | Start in |
|-|-|
| add a block kind | `src/shared/kinds-schema.js`, then `src/scene/kind-builders.js` |
| add a Blender model | `making-models.md` |
| change light, time of day, palette | `src/viewer/lighting.js`, `clock-lighting.js`, `src/scene/time-palettes.js` |
| change the roof exteriors (zones, pool, clouds, facade) | `src/scene/roof-zones.js` (the plan, anchored to the building outline), `roof-props.js` (what stands in each zone), `src/viewer/roof.js` (drawing; default look only) |
| change how agents move | `src/shared/agent-*.js`, `src/viewer/agents.js` |
| add an interface text | `src/ui/strings.js` |
