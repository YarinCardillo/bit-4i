# Instructions for agents

Asked to change an office (furniture, rooms, who comes in)? Follow "Change the office". Asked to change the code? Follow
"Change the code".

## Change the office

For an office started with `npm start` ([docs/start.md](docs/start.md)). Its map is changed only through
`scripts/bit4i.mjs`, while the office runs. Never edit the files in `data/`, and never print or copy what is in
`data/admin-token`. In every command below (the port is the one of the Admin line that `npm start` printed):

```bash
export BIT4I_URL=http://127.0.0.1:8081 BIT4I_ADMIN_TOKEN="$(cat data/admin-token)"
```

Is the office in containers (`docker compose ps` lists it)? Skip that line, and wherever a step says `node scripts/bit4i.mjs`
write `docker compose exec -T office bit4i`. A file is sent with `docker compose exec -T office bit4i apply - < <ops.json>`.

1. **Read.** `node scripts/bit4i.mjs blocks --near X,Z --radius 4` (or `--kind plant`) lists what is there, `models` the
   furniture, `comments` what people asked for on the map. Metres: x to the east, z to the south. Note the last revision
   that `history` shows (none: 0).
2. **Change.** Write a list of [operations](docs/map-ops.md#operations) to a file outside the repository and send it:
   `node scripts/bit4i.mjs apply <ops.json>`. All of it is applied or none.
3. **Check.** A refused list says which field is wrong. After an accepted one read the blocks near the change again:
   nothing overlaps, doors and the way to every chair stay free.
4. **Look.** Open pages show the change at once. Look at it in the office, or ask the person to.
5. **Undo.** `node scripts/bit4i.mjs restore <rev>` with the revision from step 1.

The name, the time zone, who may come in and the rest are in `my-office/office.json`
([fields](docs/reference.md#the-office-folder)); they are read when the office starts again. Ask the person before
changing `access` or `allowedDomains`.

New rooms, or a whole new office: [offices/README.md](offices/README.md).

## Change the code

- Read [CONTRIBUTING.md](CONTRIBUTING.md) first, then [docs/architecture.md](docs/architecture.md) to find the place.
- Run `npm run check` before you push. On macOS the browser tests draw with the GPU and skip the `default-look`
  pictures; `SWIFTSHADER=1 npm test` includes them.
- Correct how the map is drawn in code, and leave the stored map alone.
- Build anything new from [the components](docs/components.md).
