# Contributing

Found a bug, or something you would like? Open an issue. Say what you did, what you saw and what you expected; for
something you see on the map, add a picture.

Want to change the code? Fork the repository and open a pull request. Only the maintainer merges.

By opening a pull request you say that you wrote what is in it, or have the right to give it, and that you license it to
the project under its [license](LICENSING.md), with permission for the maintainer to release it under other licenses too.
It stays yours.

## A change

1. Start from an issue, on a branch from the current `main`: `feature/<short-name>` or `fix/<short-name>`.
2. Write the test first, then the smallest change that makes it pass. No option, layer or setting nobody asked for.
3. Run `npm run check`: lint, types, the public check, unit tests and browser tests. The browser tests need
   `npx playwright install --only-shell chromium` once.
4. Open a draft pull request, linked to the issue. Mark it ready when the check passes on your machine: that starts it
   on GitHub too.

Say why in the commit, and sign it. A test's assertion changes only when what we want changed, and the commit says so.

Never put in the repository real names, addresses, hosts, keys, or the plan of a real office. `npm run check` looks for
them, and for pictures and models without a line in [CREDITS.md](CREDITS.md).

## What the map must keep

- **Pixels.** Every picture follows the [style guide](docs/style-guide.md): one light, light edges on the outside, no
  dark outlines.
- **Light.** What looks like a lamp lights what is around it, through the shared local lights, with no extra draw call.
- **Speed.** Fewer than 300 draw calls in the widest view. `npm run draws` counts them.
- **No two surfaces on the same plane.** Where two meet, each ends at the shared edge. A test finds the ones that
  flicker.
- **One asset, many copies.** A repeated thing is one model, and each copy varies in a way that is always the same.
- **Plants grow, they are not laid out.** No grid and no fixed step: groups and gaps of different sizes.
- **One way.** When a choice is made it becomes the default, and the other path goes away with its switch.

## New things

The interface is built from [the components we have](docs/components.md), all on one page in `ui-kit.html`. An object
on the map is a Blender script that exports a model: [how](docs/making-models.md).

To change a map that people use, follow [map operations](docs/map-ops.md): never edit a server's files.
