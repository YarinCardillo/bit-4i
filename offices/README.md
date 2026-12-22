# Offices

An office is a folder of plain files ([docs/reference.md](../docs/reference.md#the-office-folder)). `offices/demo/` is an invented office to start from, and `plan.json` is what you edit to change its rooms.

| File | Who writes it |
|-|-|
| `plan.json` | you: the rooms, their doors, how many desks |
| `office.json` | you: name, caption, place, time zone, banner words |
| `map.json` | the script, whole |
| `roof.json` | the script: `outline`, `zones`, `courtyard`, `elevator`, `escapePlan`. You: `lawnProps`, `figures` |
| `people.json` | the script: the receptionist's `block` and `desk`, `stops` (one for each room, named after it: `Open space` is `openSpace`). You: the receptionist's `hours` and `model`, `colleagues`, `colleagueStops`, `cleaner`, `drone`, `hidden` |
| `tour.json` | the script: `trail`, and where each stop looks when its title is the name of a room. You: the stops, their order, `title` and `desc`, `titlesEn`, and `wideShots`: the centres `[x, z]` of the TV's views of the whole place, the middle of the building without them |
| `models/` | you, if the office has models of its own |
| `tests/` | you, if something about this office alone needs a test; `npm test` runs them |

The script never changes what is yours. It writes a first version of it when the file is not there.

## Draw your own office

1. Copy `offices/demo/` to `offices/<name>/` and edit `plan.json`. Rooms are rectangles in metres (x to the east, z to the south):

   ```json
   { "name": "Alder room", "kind": "team", "at": [0, 0], "size": [8, 6.5], "desks": 4, "door": { "side": "s", "at": 6.6 } }
   ```

   - `kind`: `team`, `office` (1 or 2 desks), `open` (desks), `meeting` (`seats`), `reception`, `booths`, `kitchen`, `lounge`, `toilets`, `storage`, `corridor`, `courtyard` (the garden) and `terrace` (where the elevator arrives, at least 6.5 by 9 m). There is one courtyard and one terrace.
   - `door.side` is `n`, `e`, `s` or `w`; `at` is the distance in metres from the north or west end of that side to the door's middle. A room has `door` or a list `doors`; the one with `"entry": true` is the entrance, on the side of the terrace.
   - Rooms must tile the floor with no gaps (corridors, the courtyard and the terrace are rooms too) and must not overlap. Each has its own name, with letters a to z or digits. Keep corridors at least 1.6 m wide.
   - Rooms of the same kind take different arrangements in turn, and the small things on the desks are chosen by the room's name. The same plan always gives the same files.

2. Make the files:

   ```
   node scripts/office-from-plan.mjs offices/<name>
   ```

3. Check the folder:

   ```
   node scripts/bit4i.mjs check offices/<name>
   ```

   Every problem is one line that names the file, the block or the field, where it is and what to do. The exit code is not zero while any is left. The folder is read as the server reads it. Then the engine's own functions must find a way on foot, 0.6 m wide, from the entrance to every desk chair and from the elevator to the entrance, floor under everything that stands, no two solid things in one place, a door to every room, a roof whose zones fit the building, every block and stop that `people.json` names, and the seats, the kitchen, the coffee machine, the receptionist and the TV.

4. Look at it:

   ```
   BIT4I_OFFICE=offices/<name> npm run dev
   ```

   To see it with the real server, build the pages once with `npm run build`, then:

   ```
   BIT4I_OFFICE=offices/<name> BIT4I_DATA="$(mktemp -d)" BIT4I_PORT=8090 BIT4I_PRIVATE=1 npm run serve
   ```

   Open `http://127.0.0.1:8090`. The data folder is new and empty, so the server does not clash with an office you already run (`npm start` keeps `data/` and `BIT4I_PORT` 8080 for itself), and `BIT4I_PRIVATE=1` lets you edit on your own computer without a token. A server that already has a map keeps it: `map.json` is only the first one, later changes are map operations ([docs/map-ops.md](../docs/map-ops.md)).

## An agent doing the same

The loop is: edit `plan.json`, run the script, run `check`, read the problems, edit the plan or the field that a line names, run again until `check` prints `ok`. Nothing needs a server or a browser until the last step. To move one piece of furniture, change the block in the running office with map operations: the script writes `map.json` again from the plan each time.
