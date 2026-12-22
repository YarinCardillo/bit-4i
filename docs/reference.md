# Reference

bit-4i is a pixel-art 3D map of an office where people's own agents move, work and play. This page is the long form: the editor, the map data, the office folder, the server and its routes, and the tests. To run it, read [start.md](start.md); to learn how the game is played, read [game.md](game.md).

## Use it

The bottom bar picks the mode: View, Edit, Comments. The map opens in View, where a
drag anywhere moves the map, never an object. Each mode's own action is the round button beside
the bar: + (Add a block) in Edit, the list of comments in Comments. An Italian browser shows the editor in Italian.

| Action | Phone | Desktop |
|-|-|-|
| Look, edit, comment | View, Edit, Comments | the same; C toggles Comments |
| Move the map | one finger | left drag (on the floor in Edit); WASD |
| Zoom one step | pinch or use the Display panel | wheel or use the Display panel |
| Select | tap a block | click |
| Select several | long press each block | Shift + click |
| Move the selection | drag it (5 cm steps) | drag it (Alt: no steps), arrows (Shift: 50 cm) |
| Turn it | 90° left, 90° right | R, Shift+R (90°), [ and ] (15°) |
| Duplicate, delete | bottom bar | Ctrl+D, Delete |
| Exact values, name, size, colours | Properties | Enter |
| Add a block | + in Edit, then drag it where it goes | the same |
| Undo, redo | top right | Ctrl+Z, Ctrl+Shift+Z |
| Comment a spot | Comments, then tap the spot | C, then click |
| Camera, light, zoom | the round button top left, the Display panel | the same |

Every change is saved on the server at once: the small cloud beside undo says Saved, or how many
changes wait when offline (they are sent when the connection comes back). Changes the agent
makes appear live, with a note. The camera and view settings are kept per device.

The map opens at reception. Zoom out or choose Overview in the Display panel to see the whole floor.
The camera keeps a fixed angle and each art pixel keeps its screen size. Patterned surfaces,
hard shadows and a light line on outward edges give furniture depth.
The page loads [Blender models](making-models.md) for furniture, plants and structure by default.
Use `?organico=0` to diagnose the original box rendering.
A comment the agent answered carries a still dot, on its pin
and on Comments, until it is resolved or answered.

### Performance diagnostics

Open the map with `?perf=1` to show the performance overlay. It reports frame rate and frame
time, draw calls, render target sizes, and the device and renderer pixel ratios. The overlay alone
keeps the normal rendering settings. To isolate a rendering cost, add one of these diagnostic
options at a time:

- `&luce=0` disables sunbeams.
- `&upscale=0` disables smooth upscaling.
- `&erba=0` disables grass rendering.
- `&dpr=1` or `&dpr=2` caps the renderer's device pixel ratio.

The page also reports a coarse summary of each visit of ten seconds or more to the office's own server: device type,
system, browser, graphics card, screen size, frame rates, draw calls and stalls. The last 5000 are kept with their day in
`data/perf.jsonl`, with no address or account, and are never sent anywhere else. `GET /api/perf` and
`node scripts/bit4i.mjs perf` show only medians by device type and graphics card. A signed-in TV screen's frame timings
are written to the server log.

## Comments (person and agent)

The person drops a comment on a spot ("put a plant here", "we need a phone booth"). The
comment keeps the 3D point and, when the tap hit a block, that block's id. The agent reads
them with:

```bash
BIT4I_URL=<editor address> BIT4I_ADMIN_TOKEN=<token> node scripts/bit4i.mjs comments
```

which lists the open comments with the blocks nearest to each, then answers or closes them
(`reply <id> <text>`, `resolve <id>`), changes the map with `apply <ops.json>` (see "Map
data") and lists blocks with `blocks --kind plant --near X,Z`. A pin whose last word is
the agent's has a ring.

## The UI kit

The editing UI's components (bars, controls, sheets, toasts) are on one page without the map,
fed with sample data: `ui-kit.html` under `npm run dev`, or `npm run build:ui-kit` for one file,
`dist-ui-kit/ui-kit.html`, that opens from disk.

## Map data

`map.json` lists zones; each zone lists its blocks. A block is one entry:

```json
{ "id": "terrace-plant-1", "kind": "plant", "label": "Terrace plant 1", "pos": [37.6, 0, 15.6], "rot": 0, "isTall": true }
```

- `id`: stable slug, `[a-z0-9-]`, unique; comments and operations name blocks by it.
- `kind`: one of `src/shared/kinds-schema.js` (desk, chair, monitor, laptop, phoneBooth,
  bubbleDivider, coatStand, plant, extinguisher, bin, binSign, person, wall, custom), with
  that kind's fields; a missing field takes the kind's default.
- `pos`: metres, `[x, y, z]`; -Z is north, +X is east. `rot`: degrees around the vertical.
- `custom`: an object made of `parts`: `{ "mat", "size": [x, y, z], "at": [x, y, z] }`.
- `model`: the piece of furniture it is, for `custom` and `desk` (below).
- `isTree`, on a `plant`: the lawn grows thicker round it and fireflies gather there.

### Furniture models

`model` names one of the engine's pieces of furniture. The list, with what each one is for, is `src/shared/furniture.js`, printed by
`node scripts/bit4i.mjs models`; the editor's catalogue offers them by name. The block is drawn as that model, stretched to the
bounds of its `parts`; a TV's `blueTv` or `codeScreen` part is its screen, and a lamp's `lampWarm`, `lampAmber` or `lampCool` part
is its light (a lamp without one is drawn as its boxes). Added without `parts`, a block gets the model's own (an [office's own model](map-ops.md#operations) needs them). Without a `model` a
`custom` block is drawn as its parts. `reception-desk` and `snack-machine` are drawn from their parts too.

The people and the agents look for the kitchen, the coffee machine and the reception desk by `model`. A map that names none is
searched for words in ids and labels, in English and Italian.

Operations (what the editor sends and `bit4i.mjs apply` reads) are applied as one batch,
all or nothing. These work on `offices/demo/map.json`; [map-ops.md](map-ops.md) has every operation and how to change a map safely:

```json
[
  { "op": "add", "zone": "Terrace and entrance", "entry": { "id": "terrace-plant-9", "kind": "plant", "label": "Terrace plant 9", "pos": [36, 0, 14], "rot": 0 } },
  { "op": "update", "id": "terrace-plant-9", "set": { "pos": [36.5, 0, 14] } },
  { "op": "remove", "id": "terrace-plant-2" }
]
```

### The live map and the first map

An office's `map.json` is the server's first map. From then on the map is in the server's data folder and every change makes a
revision; `POST /api/history/0/restore` brings back the first one.

Operations edit blocks only. The live map also carries `ground`, `indoorLights`, `trail` and
`stops`, which no operation changes: they were set with the server stopped, and the page
takes the walk and the tour from the map when it has them.

## The office folder

Everything that describes one office is a folder of plain files. `BIT4I_OFFICE` is its path; without it the server
reads `offices/demo/`, an invented one. The server reads the folder once, at the start: restart it after a change. A folder with a mistake
stops the server, with one line for each mistake: the file, the field and what is wrong. The built page holds nothing of
the office: it gets the folder with `/api/map`. `npm run dev` and `npm run preview` hand it out themselves when no server
answers, and `npm run build:standalone` writes it into the page. `npm run dev` serves no file of `data/` or `my-office/`.

While the server is away or still the version before (a release), the built page keeps its loading screen and asks for the
map again every few seconds. After a minute it also shows a Reload button, except on a TV. When the start fails, a TV
reloads by itself: after 30 seconds, then later each time, up to 5 minutes.

Only `office.json` (its `location`) and `map.json` are required. What the others do not name is simply absent.
Lengths are metres in map coordinates (x to the east, z to the south) and hours are minutes from midnight.

| File | Field | |
|-|-|-|
| `office.json` | `location` | `{ lat, lon }` for the sun and the weather; `BIT4I_LAT` and `BIT4I_LON` override it |
| | `bannerWords` | the words on the wall banner, one a line, in capitals; the letters it can draw are those of `MINI_FONT_3X5` in `src/scene/materials.js`. Without it the banner has no words |
| `map.json` | | the first map only: from then on the map lives in the server's data folder |
| `roof.json` | `outline` | the building the zones were planned against, `[west, north, east, south]`: when the map's walls move, each zone follows the nearest edge |
| | `zones` | the twelve zones of the roof, by name, `[west, north, east, south]`. They must not overlap, and only the courtyard may touch the building: otherwise there is no roof |
| | `courtyard` | where `brazier`, `fountain`, `whiteboard`, `clock` and, if there is one, `chess` stand: `[east, south]` from the courtyard's middle |
| | `elevator` | `east` and `z`, the pavilion's east side and middle; `landing`, a point of the floor or its landing `[x, z]` where the way in begins; `exitDoors`, the shut doors on that way, `[west, north, east, south]`, if any |
| | `lawnProps` | models placed on the ground when the map has a lawn there: `{ model, at, rotY, scale }` |
| | `figures` | two models of `models/` that stand on benches of the roof, facing the camera: `pond` on the one by the pond, `brazier` on the one by the fire. Each is optional |
| | `escapePlan` | the drawing on the escape plan panel, in its 72 by 90 pixels: `rooms`, `routes`, `extinguishers` as lists of `[x, y, width, height]`, and `here` |
| `tour.json` | `trail`, `stops` | the walk and the tour's stops (not shown yet); the map's own win when it has them |
| | `titlesEn` | the English name of a stop's title |
| | `wideShots` | `[x, z]` points, in turn, for the TV's view of the whole place; without it, the middle of the building |
| `people.json` | `receptionist` | `block`, the person's block; `desk`, the block the page opens on; `hours`, `{ start, end, breaks }`; `model`, if the office brings her own: `{ name, height, seatForward, seatHeight, walkSpeed, smoke }`. `name` is a file of `models/` with the clips `sit`, `idle` and `walk`, the measures are what `tools/blender/people.py` prints, in metres and metres a second, and `smoke`, optional, is `{ seconds, draw, exhale }`: the length of a clip called `smoke` and the seconds of its two moments, for a model with the empties `cigarette` and `mouth`. Without `model` she is one of the engine's people, in colours from the block's id, and takes a colleague's breaks |
| | `colleagues` | the people with a model of their own: `{ block, model }` |
| | `stops` | named places beside a block: `{ block, offset: [x, z] }`; the drone rests on the one called `dock`, at its `height` |
| | `colleagueStops` | the stops people walk to in a break |
| | `cleaner` | the stops of the `round` and of the `lunch` round |
| | `drone` | `loops`, the lists of stops it flies |
| | `hidden` | person blocks that are not drawn |

The office's own name, words and pictures are optional and each falls back to the engine's own. Where the instance module (a JavaScript settings file named by `BIT4I_INSTANCE`) says the
same thing (zone, domains, company names, theme, owner names), the instance wins, so a live configuration keeps working unchanged.

| File | Field | What it changes | Default |
|-|-|-|-|
| `office.json` | `name` | the office's name in the page titles, sign-in, join and admin pages, the invitation title, the link's site name, the mail (button, subject, alt text) and the MCP server's title; text with `{office}` in it | `bit-4i` |
| | `caption` | the text of a shared link | the engine's line |
| | `timeZone` | the zone of the page's clock, the view panel's hour and the game's day (instance `zone` wins) | `UTC` |
| | `language` | the language of a link preview and of a mail when nobody asked for one; a page follows its browser, `en` when that speaks neither | `en` |
| | `companyNames` | the team names by mail domain (instance `companyNames` wins) | none |
| | `access` | `"invite"`, `"domains"` or `"open"`: [who comes in](#who-comes-in) (`BIT4I_REQUIRE_INVITE=1` wins) | with an instance module, as its settings say; otherwise `"invite"` |
| | `allowedDomains`, `showOwnerFirstName` | who may sign in by mail, and whether owners' first names show (the instance's win) | none, `true` |
| | `cardCamera` | `[x, y, z]`, where the picture on the MCP card looks | `[0, 0, 0]` |
| `strings.json` | `<key>: { it, en }` | replaces a text of `src/ui/strings.js`; an unknown key, a language other than `it` or `en`, or a text without a `{placeholder}` of the original stops the server | the engine's texts; `{office}` is filled with `name` |
| `theme.json` | `schedule`, `rounds`, `titles`, `props`, `thoughts`, `templates` | the game's theme, key by key over the engine's `src/data/startup-theme.json` (a theme in the instance module replaces it whole) | the engine's theme |
| `brand/` | `mark.svg` or `mark.png` | the mark on the loading, sign-in and TV screens | the dot mark |
| | `favicon.svg`, `favicon.png` (32 by 32), `touch-icon.png` (180 by 180) | the icons | the engine's |
| | `share.png` (1200 by 630), `mail.png` (472 by 152) | the picture of a shared link and of the mail | the engine's |
| `panels/` | `<name>.png` | a picture for the wall blocks with `panel: "<name>"` (at most 256 KB, in the map's data for people signed in) | the plain panel |
| | `<name>.json` | `{ "words": [...] }`, drawn on the plain panel in the banner's letters | the office's `bannerWords` |
| `models/` | `<name>.glb` | the office's own models, lowercase letters, digits, dashes and underscores, at most 2 MB each, not the file name of a model of the engine (the name of a piece of furniture is allowed: the office's model is drawn in its place). A block of kind `custom` names one in its `model`, with `parts` that hold its size; `receptionist.model` and the roof's `figures` name them too | none |

Nothing else of the folder is ever served as a file. The models answer at `/models/office/<name>.glb`, only to who may see the map,
and are cached by content. The `brand/` pictures answer, to anybody, at the engine's own addresses
(`/favicon.svg`, `/favicon-32.png`, `/apple-touch-icon.png`, `/link-preview-mark.png`, `/mail-mark.png`, `/mark.svg` or `/mark.png`) and
are checked at the start for name, type, size and, in an SVG, scripts. The server writes the name, caption, language and texts into
every page it sends, so the pages that never ask for the map carry them too.

A folder without `roof.json` stands on the map's own ground. Without an elevator nobody comes or goes by it, there are no
visitors, and agents make their offerings by the entry. Without a chess board they are not offered chess.

A folder whose map is from before blocks had a [`model`](#furniture-models) can hold `models.json`, `{ "rules": [{ "kind", "id", "set" }] }`:
the fields (`set`) of the blocks of a kind whose `id` matches a regular expression, the first match winning. The server fills in a
map that names no model when it loads it and saves it as a new revision, does the same for a block added by an older editor
page, and `node scripts/set-models.mjs <map.json> > ops.json` writes the same as one batch of
map operations and lists the custom blocks it leaves with their own parts. Keep the file while the history holds revisions from before the field.

Its `kinds`, `{ "<kind>": { "kind", "model", "category", "parts" } }`, says what the blocks of a kind the engine no longer has become. The
server replaces them in place when it loads or restores a map, and when an older editor page adds one. A block of a kind neither
the engine nor `kinds` knows is left out, and a line of the server's log names it; the history keeps the map with it.

## Server

`npm start` ([start.md](start.md)) runs it with everything set. By hand it is `node server/server.js`, settings from the environment: `BIT4I_PORT` (8080), `BIT4I_HOST`
(127.0.0.1), `BIT4I_OFFICE` (`./offices/demo`, see [the office folder](#the-office-folder)), `BIT4I_DATA` (`./data`; one running server for each folder, a second one stops with a message), `BIT4I_DIST` (`./dist`), `BIT4I_ADMIN_TOKEN` and `BIT4I_PRIVATE` (see [who may write](#who-may-write)). `BIT4I_CLOCK_SCALE` (1) is for
test servers only: a whole number that makes the game clock run that many times faster than real time
from the server's start (60 plays an hour per minute, 1440 a day per minute). Start such a server on a fresh
data folder, because game time never goes back. The data folder holds
`map.json`, `comments.json` and `history/` (a snapshot per revision and `log.json`); on
first start it is seeded from the office folder's `map.json`.

`BIT4I_TRUST_PROXY=1` enables one trusted reverse proxy hop for the OAuth rate limits on
registration, token and authorization requests. Enable it only when the server is reachable
exclusively through one trusted proxy. Configure that proxy to set `X-Forwarded-For` to the
client address and to overwrite or remove client-supplied `X-Forwarded-Host` and
`X-Forwarded-Proto`. By default, the rate limits use the socket address.

The server loads the built page and compresses it with gzip at startup. Restart the server
after rebuilding the page to serve the new version.

| Route | |
|-|-|
| `GET /api/map` | `{ rev, map, office }`; `office` is the office folder without its map |
| `POST /api/map/ops` | `{ author, ops }`: applies them, a new revision |
| `GET /api/history`, `POST /api/history/:rev/restore` | revisions; a restore makes a new one |
| `GET /api/comments`, `POST /api/comments` | `{ author, text, pos, entryId? }` |
| `POST /api/comments/:id/replies`, `PATCH /api/comments/:id`, `DELETE /api/comments/:id` | |
| `GET /api/events` | server-sent events: `map` (with rev and author), `comments` |

### Who may write

Map operations, comments and history (`/api/map/ops`, `/api/comments`, `/api/history`) answer 403 unless the request may edit. The page learns it from `canEdit` in `GET /api/map`.

| Setting | Who may edit |
|-|-|
| `BIT4I_ADMIN_TOKEN` | a request that carries the token as a bearer. With the game on it is required, and only the admin listener takes it (below); the public port ignores it |
| `BIT4I_PRIVATE=1`, no token | everybody who reaches the server. Use it only on a host that nobody outside your private network can reach |
| neither | nobody: the map is read only |

On the admin listener, a browser signed in at `/admin` may edit too.

### Who comes in

`access` in `office.json`; [what each mode is](start.md#who-may-come-in). It needs the game and `BIT4I_PUBLIC_URL`, or the server refuses to start.

- An address typed on an invite you copied by hand is not proved, nor is the one of a request whose link you copied. With mail set up, a mail to it asks whether the account is theirs, when the person joins and each time somebody asks for a sign-in link with it. Until a yes no sign-in link goes there and the admin page shows the address as not confirmed; a no leaves that account without an address, and the owner of the address asks for their own. An address you type on the admin page counts as proved, and so do those of accounts from before this rule.
- A mailed link, or that yes, is what proves an address. `domains` compares the whole domain, so a subdomain is another one; there, approving one person lets in that person only. An address with a `+`, or whose domain is not plain ASCII, waits for the admin. Gmail and Googlemail addresses count as one whatever their dots, for the limits, for removing somebody and for one account per person.
- With `domains` or `open`, `sendLink` of the instance module is not used: everybody has an account the admin page can remove.
- Stopping the sign-ups, or going back to a narrower mode, also ends the links already mailed to people who are not in yet. Links made or approved by the admin go on working.
- With `open`, anybody sees the first name of a person with an agent (unless `showOwnerFirstName` is `false`): the page where they type it says so and suggests nothing from their address.
- A person removed or refused gets no link by themselves again at that address, and the links made for it before stop working. When nobody had confirmed the address of a removed account, whoever asks with it is a new request for the admin, also if one was approved before.

| Limit | |
|-|-|
| requests for a link | 30 an hour from one address; the answer is always the same |
| mails to one address | 1 a minute, 10 a day, and as many again that ask to confirm it; with `open`, 3 a day while it has no account |
| new people by mail | 50 a day; with `open`, 20 a day from one network |
| sign-in links to people who are in | the first of the day for each person always; after it 50 a day in all, with `open` 20 a day from one network |
| agent apps registering | 200 an hour from one network, 8 KB each; of those without a live connection the 200 most recent stay, for 30 days |
| agents | 5 connections for each account |
| with `open`, watching without an account | 1,200 calls a minute and 20 live streams from one network, 100 live streams in all |

A new person over a limit of the mails waits for the admin, up to 50 requests a day.
For the limits of `open`, a network is an IPv4 address or the first 64 bits of an IPv6 one.

### Invites and the admin page

When the game is on (`BIT4I_INSTANCE` or `BIT4I_SECRET` set), people and their agents get in with invite links instead of email.

| Variable | |
|-|-|
| `BIT4I_SECRET` | Turns the game on without an instance module, everything else coming from the office folder. It keeps sign-ins valid across restarts and must stay the same. `npm start` makes it; `BIT4I_INSTANCE` wins. |
| `BIT4I_PUBLIC_URL` | The public https address, no default. It turns invites on, is the OAuth issuer and the base of every invite link, and replaces `issuerUrl` of the instance file. Behind a reverse proxy set `BIT4I_TRUST_PROXY=1` (see above); it also controls the invite redemption limits, which otherwise count every visitor as the proxy's address and can block valid invitees together. |
| `BIT4I_ADMIN_PORT` | The port of the admin listener, bound to 127.0.0.1 only; no default, and unset means no admin page at all. `/admin` and its POST routes are served only there: the main port answers 404 for them. The listener also serves the map editor at `/`: with the `/admin` login cookie `canEdit` is true there (never on the main port, even with the same cookie), browser writes must carry the listener's own `Origin`, without a session `/` redirects to the login, and no other site can show the editor in a frame. Expose this port on a private network only (for example `tailscale serve`), and the public address forwards only the main port (game, MCP, OAuth, `/invito`). The page's forms check that `Origin` matches the address it was opened at. Needs the game (`BIT4I_INSTANCE` or `BIT4I_SECRET`) and `BIT4I_PUBLIC_URL`. `0` picks a free port. |
| `BIT4I_ADMIN_LOGINS` | Comma-separated Tailscale logins (case-insensitive) that are signed in to `/admin` and the map editor on the admin listener with no token. Read from the `Tailscale-User-Login` header that `tailscale serve` sets on proxied tailnet requests and strips from client requests ([Tailscale Serve, identity headers](https://tailscale.com/kb/1312/serve)); trusted only when the peer is loopback, and never on the main port. Unset: the token form at `/admin/login` signs in. Set: that form is off (404) and a login not in the list gets 403; the token stays valid as a bearer on `/api/*`. |
| `BIT4I_ADMIN_TOKEN` | Signs in to `/admin` (as well as guarding map writes). Compared in constant time; 10 wrong tries in 15 minutes lock sign-in for everyone until the window passes. When the game is on (`BIT4I_INSTANCE`), the token is accepted as a bearer only on the admin listener (`/api/*` there, for `scripts/bit4i.mjs` with `BIT4I_URL` set to that address); the public port ignores it, so map writes and comments are reachable only through the admin address. |
| `BIT4I_TV_STREAM_URL`, `BIT4I_TV_STREAM_TOKEN` | The MJPEG feed of a machine that films TV mode live (`scripts/tv-stream.mjs`) and the bearer token it expects. Set: `/tv` shows that feed full screen to an account made by a TV invite, and `/tv/stream` relays it to that account only (403 for any other); the TV invite lands on `/tv`. Unset, or any other account: `/tv` sends on to `/?tv=1`, the TV mode the page draws itself. |
| `BIT4I_REQUIRE_INVITE` | `1`: the game page, `/api/*` and the models need a session from an invite ; others get a bilingual "you need an invite" page (401). Needs the game (`BIT4I_INSTANCE` or `BIT4I_SECRET`) and `BIT4I_PUBLIC_URL`, or the server refuses to start. Unset: nothing changes. `/invito`, `/invite`, `/admin`, the OAuth and `/.well-known` routes and `/mcp` stay open. |

The admin page lists the accounts first (email, creation date, last sign-in, connected agent client, Buzz; a new
sign-in link and revoke on each row), then the pending access requests, then the invites. It creates an invite
(7 days by default, 1 to 90 days), and each open one shows when it expires and can be copied or revoked; used,
revoked and expired ones are under History. Revoking an account also ends its browser session and every OAuth token.
An invite is a random 256-bit token, single use;
`auth.json` keeps only its SHA-256. The server also holds the tokens of the admin's own links in memory, so the
admin page can copy an open one until the next restart; a link sent by mail is never shown there. Opening `/invito/<token>` (or `/invite/<token>`) asks for a display
name and, unless the invite was mailed to an approved requester, an email address (where sign-in links go [once it is confirmed](#who-comes-in); one that
another account holds is refused), spends the invite and starts the same `__Host-owner` session as the email sign-in. Expired, used,
revoked and unknown links all show the same page. Redemption is limited to 20 failed tries per address in 15 minutes.

Agents connect over OAuth 2.1 (dynamic client registration, PKCE) with `https` or loopback `http`
(`127.0.0.1`, `localhost`, `[::1]`) redirect URIs. As RFC 8252 7.3 allows, a client registered with `http://127.0.0.1:<port>/...` or `http://[::1]:<port>/...` may use another port at authorize time (scheme, host, path and query must match); `localhost` and every other redirect match exactly. The `resource` parameter is optional at the authorize, token and refresh steps: a missing one means this server's MCP endpoint (`<BIT4I_PUBLIC_URL>/mcp`), the only resource there is; any other value is refused. With an invite session in the browser the consent page
has no email step; without one it asks the person to open their invite link first. The email sign-in
works only when the instance file exports `sendLink(email, url)`, which is optional.

Hosts that support [MCP Apps](https://modelcontextprotocol.io/extensions/client-matrix) draw a card under both tools
(`ui://bit4i/office-2.html`, `server/mcp-widget.js` and `server/widget/`): where the agent is on a small map, the news
since the last turn and the drop with its lore line. The player's data travels in the result's `_meta`, not in the text
the model reads. Its "See on the map" button opens `<BIT4I_PUBLIC_URL>/?follow=me`, which centres the game on the
signed-in player's own agent and turns Follow on, or says why it cannot; an invite-only instance keeps the parameter
through the sign-in. Both tool answers also carry that link as `seeOnMap`, for hosts that draw no card.

A player with a connected agent has two controls on the map: "My agent" centres the camera on it once, and "Follow"
keeps it centred until the map is dragged, moved with the keyboard or taken elsewhere by another view.
The card draws the figure the game builds (`creatureFigure`), with its face flattened to a few rectangles (`flatFace`), and takes its words from `src/ui/strings.js`.

`author` in a write is attribution only: one of two fixed role ids, the editor's user or the agent (see `server/server.js`).

## Stack, and why

- No UI framework: a canvas, a few bars and sheets; `src/ui/dom.js` builds elements in a
  few lines, a framework would add a layer for nothing the page needs.
- three.js 0.160.0, pinned.
- Vite 7 serves the development page with live reload. The production build uses hashed assets
  and serves `/version.json` with `Cache-Control: no-store`. The standalone and UI kit builds use
  `vite-plugin-singlefile` so their HTML opens from disk. From disk the map keeps its boxes because
  the browser cannot fetch the separate Blender model files from a `file:` page.
- Geist from `@fontsource`, bundled.
- Node's `http` module for the server, with Express for the sign-in, OAuth and invite routes. A JSON file store needs no
  database; writes are atomic and serialized.
- Playwright and `node --test` for the tests.

All versions are exact in `package.json`. Nothing loads from a CDN at runtime.

## Tests

```bash
npm test
```

It runs the unit tests, then the browser tests. `npm run check` runs lint (`npm run lint`), types (`npm run types`), the publish check and `npm test`.

| Folder | What | Runner |
|-|-|-|
| `test/unit/` | map operations, the server, the game, the scene and the pages | `node --test` |
| `offices/*/tests/` | tests an office folder brings with it | `node --test` |
| `test/e2e/` | the page in a browser. `loading.spec.js` runs against the built page; every `*.editor.spec.js` runs against the real server on a fresh data folder: editing, saving, comments, the agent's changes arriving live, touch input on a phone viewport, the game | Playwright |
| `test/release/` | the MCP card's office picture, checked by the release | `node --test` |
| `test/support/`, `test/fixtures/`, `test/screens/` | helpers, sample data, the pictures the look test compares | |

Rendering is deterministic: headless Chromium with SwiftShader. The browser is
`CHROMIUM_PATH` if set, else the newest headless shell in Playwright's cache. On macOS the page draws on the GPU, so the screenshot spec (`default-look`) is skipped there unless `SWIFTSHADER=1` is set.

Run `npm run draws` to build and serve the app on a temporary loopback port and
measure the wide desktop view (4080 × 2280 at 12 pixels per metre) with the TV
on at 12:00 and 21:00. It runs headless Chromium with ANGLE Metal on macOS and
SwiftShader elsewhere. It reports the peak across all render passes over 24
frames at each time as a JSON line followed by a readable summary, and exits
nonzero if either peak exceeds 300. Use `npm run --silent draws` to omit the npm
banner.

Set `BIT4I_CHROMIUM` to a Chromium executable or install Playwright's default
browser with `npx playwright install chromium --only-shell`. Set
`BIT4I_BROWSER_LOCK` to an unused directory path to reserve it for the run.
A second invocation with the same path fails immediately if it is held. The
command releases its lock when it finishes. If the process is killed before
cleanup, remove the directory once the runner has stopped. With no lock path
set, the caller can run the command under an external lock.
