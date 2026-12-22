# Map operations

How the map is edited and saved. The map is one JSON document (`map.json`); every change to it is an operation, the
same code validates and applies it in the browser and on the server (`src/shared/map-ops.js`).

## Operations

A batch is an array, applied all or nothing: on any error the map stays as it was.

| Op | Shape | Effect |
|-|-|-|
| `add` | `{ op: 'add', zone, index?, entry }` | a block at the end of the zone, or at `index`; a `custom` block that names a `model` of the engine may leave out its `parts` |
| `update` | `{ op: 'update', id, set: { field: value } }` | changes fields of a block; `null` clears `role` or `model` |
| `remove` | `{ op: 'remove', id }` | removes a block |
| `setTour` | `{ op: 'setTour', trail?, stops? }` | replaces the walk and tour lists; `null` removes a list |

A model of the office's own (a file of its `models/`) has no size here, so its block always gives `parts`: a box as large as the
model is to be drawn, which is also what stands there when the model does not load.

```json
[{ "op": "add", "zone": "Work rooms", "entry": { "id": "our-chair-1", "kind": "custom", "model": "our_chair", "label": "Our chair",
  "pos": [4, 0, 2], "rot": 90, "category": "Arredo", "parts": [{ "mat": "whiteFurn", "size": [0.5, 1, 0.5], "at": [0, 0.5, 0] }] } }]
```

A `category` is stored as one of the fixed Italian words (`Arredo`, `Oggetti`, `Luci`, `Struttura`, and so on) and shown
translated; a `custom` block of the category `Struttura` divides rooms.

Validation is at the boundary and throws `MapOpError`: the kind and its fields (`src/shared/kinds-schema.js`),
positions within 200 m, label and text lengths, unique ids. `applyOps` returns the inverse batch, which is what undo
sends. `newId(map, kind)` makes a unique id.

## The editor's side

`src/editor/map-store.js` keeps the editor's copy of the map:

1. A change is applied locally at once and the view updates.
2. The batch joins a queue and is sent to `POST /api/map/ops`, one at a time, in order.
3. Offline, it retries after 1, 2, 5, then 10 seconds, and the status chip counts the waiting changes.
4. If the server refuses a batch (HTTP 400, for example someone changed the same block), the batch is dropped and the
   store takes the server's map.
5. Changes by others arrive through `GET /api/events` and are merged in when nothing is in flight.

Undo and redo are stacks of batches and their inverses.

## The server's side

`server/server.js` holds the state and writes it with atomic file replacement, one write at a time:

- `map.json` is the current map; `history/<rev>.json` is a snapshot per revision and `history/log.json` lists them
  (`rev`, `author`, `at`, `count`). On first start the map is seeded from the office folder's `map.json`.
- `POST /api/map/ops` takes `{ author, ops }`, applies the batch, and makes a new revision.
- `POST /api/history/:rev/restore` makes a new revision equal to an old one; history is never rewritten.
- `author` is attribution only, one of two fixed role ids (the editor's user and the agent). Who may write is decided
  by [the write gate](reference.md#who-may-write).
- Every new revision is announced to all clients as a server-sent event.
- The text of `map.json` comes from `src/shared/format-map.js`, one block per line, so a diff shows what changed.

## The agent's side

`scripts/bit4i.mjs` talks to the same API: `blocks` lists blocks (`--kind`, `--near X,Z`), `apply <ops.json>` sends a
batch, `models` lists the furniture a block can name (with the office's own models, when the server answers), `comments`, `reply` and `resolve` handle comments, `history` lists revisions, `restore <rev>` brings one back (0 is the map before its first change). `BIT4I_URL` picks the server and `BIT4I_ADMIN_TOKEN` is sent as the credential (with the game on, `BIT4I_URL` is the admin address: see [who may write](reference.md#who-may-write)).

## Changing a map safely

Never edit a server's files: change the map with operations, so that it is validated and the history keeps every step.

1. Back up. Note the current revision with `node scripts/bit4i.mjs history`; for a copy of everything, follow
   [Backups in start.md](start.md#backups).
2. Write the change as a list of operations in a file outside the repository.
3. Send it with `node scripts/bit4i.mjs apply <ops.json>`. The batch is applied all or nothing.
4. Look: open the map, or list the blocks with `node scripts/bit4i.mjs blocks --near X,Z`.
5. If it is wrong, `node scripts/bit4i.mjs restore <rev>` makes the map as it was at that revision a new revision (`0` is the map before its first change).

In a pull request that changes a map, show the map before and after.
