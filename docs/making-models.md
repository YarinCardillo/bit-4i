# Making a model for the map

How an object of the map becomes a Blender model, from the script to the block it replaces, and how we check that it
looks right and costs little. This is the only page on the method: how to run the scripts is in `tools/blender/README.md`.

## The look

The target is the soft 3D pixel art of t3ssel8r: chunky bevelled forms, rounded where the real object is rounded,
two-tone toon light, a calm natural palette, crisp art pixels. A model must read at 24 to 48 art pixels per metre,
so it has a few large soft forms rather than many small details, and no edge sharper than a bevel of two art pixels.
Other references may lend a technique, never their look.

## The rules

Every new object is born from a script and becomes a `.glb` model in `public/models/`. No model is sculpted or edited
by hand, so anyone can rebuild every asset from the repository.

- **Units and pose.** Metres. The origin sits on the floor at the footprint centre; the front faces Blender -Y, which
  the glTF exporter turns into three.js +Z. Sizes match the box builders the model replaces (the desk is 1.55 x 0.78 m),
  so the map data does not change.
- **Triangle budget.** Derived from the first models in `public/models/organico/`: small props and plants 160 to 470
  triangles (bush, rocks, trees), furniture 416 to 1,516 (monitor, desk, shelf, chair), the ruin pillar 866, the
  character 1,719. The budget is:

  | Object | Triangles at most |
  |-|-|
  | Small prop, plant, rock | 500 |
  | Furniture, fixture, structure | 1,600 |
  | Character | 2,000 |

  An object over its line needs a reason in its pull request.
- **Colours from the palette.** Hex values through `material()`, no textures. The colours come from the tables in
  `docs/style-guide.md`. A model material that stands for a shared one is mapped in `SHARED` in
  `src/scene/organic.js`, so the palettes, the time-of-day tints and the saturation slider treat it like the rest of
  the map; a material with its own colour takes a time-of-day class in `CLASS_OF`.
- **Edge light and toon shading come from the renderer.** The loader path (`src/scene/organic.js`) puts models on
  the toon material, and the ridge shader adds light using depth and normals. Keep baked outlines, shading and
  lighting out of the model.
- **Names and seeds.** File names are lowercase with underscores (`monitor_wide.glb`); the app looks them up by that
  name. Seeds are fixed (`--seed`, default 7), so a rebuild gives the same file.
- **Texts in `src/ui/strings.js`.** Any visible text the object brings (labels, kind names, tooltips) is an entry with
  its Italian and English text, never a string in the component.
- **Checks before the pull request:** the silhouette at every zoom step, the contact shadow at 09:00 and 17:00, the
  night at 23:30, and the detail at the 20 and 24 px/m start views, side by side with a public frame of the reference scenes at the same
  size (see `docs/style-guide.md`, "Drawing a new object").
- **Legacy box builders.** The block kinds built from boxes in `src/scene/kind-builders.js` (BoxGeometry parts through
  `addPart`) are to be replaced by a model following this page. Do not add new box-built kinds; a kind that still
  needs boxes keeps them until its model exists.

## 1. Write the generator

1. Pick the package the object belongs to (`seating`, `storage`, `green`) or start a new one.
2. Write or extend `tools/blender/<package>.py`. Build every part in code with the helpers of `bt_common.py`
   (`material()`, boxes, bevels, export); never edit a model by hand. Read `furniture.py` and `trees.py` first: they
   are the reference for bevels and soft forms.
3. Build at the real size of the box version, base on y = 0, front facing +Z in three.js (Blender -Y). The model is
   stretched to the boxes anyway; a close size keeps it undistorted.
4. At most three drawn parts per model (the opaque parts count as one, see "Colouring a model"), with the materials
   named after the shared palette when one fits (`desk_top`, `metal_grey`, `chair_black`, `wood`, `screen`, the leaf names). A name that `src/scene/organic.js` does not know goes into
   `SHARED` (it stands for a shared map material) or `CLASS_OF` (its own colour, with a time-of-day class).
5. Run it headless, one Blender at a time on a shared machine:

   ```bash
   blender -b --factory-startup --python tools/blender/<package>.py -- --out public/models/organico
   ```

   Check the triangles in `stats.json`, and look at still renders from `tools/blender/preview.py`.

## 2. Hook it to a block

A piece of furniture is one entry of `FURNITURE` in `src/shared/furniture.js`: its name in the map (short, in English), its name
and category in the editor's catalogue, its file, what it is for and the parts a new one starts with, at the model's own size:

```js
beanbag: item('Pouf', 'Arredo', 'beanbag', 'blue beanbag', [box('poufBlue', [0.73, 0.63, 0.72])]),
```

The catalogue name and category are written in Italian and shown in the reader's language: add the English word for a new one in `src/ui/strings.js`, as `'word:Pouf': { it: 'Pouf', en: 'Beanbag' }`. A test finds the missing ones.

A block that names it (`"model": "beanbag"`) is drawn as `public/models/organico/beanbag.glb`, fitted to the bounds of the
boxes it replaces and instanced across the whole map. A kind that always has the same look (a plant, a coat stand) has a rule in
`src/scene/organic-models/<package>.js` instead: `{ model, kind, fields? }`. No rule reads a block's id.
An office's own model needs no entry: its file goes in the office's `models/`, and a `custom` block names it.
This is the default look; `?organico=0` keeps the box version.

Special parts keep their place in the map data, not in the mesh:

- Light sources (parts with `lampWarm`, `lampAmber`, `lampCool`): the light comes from the map; the model keeps a lit
  part mapped to the same material through `SHARED`.
- The live TV (part with `blueTv`): the picture is placed at that part, so the model's screen must sit where it is.

`test/unit/organic-storage.test.js` loads the file of every entry of the list and checks that a block becomes it at the boxes' size.

### Agent creatures

The agents are the Sprouts (`germoglio` in code) of `src/scene/germoglio.js`: built from code, not from models. They keep the four
species (`SPECIES`), the colours and the accessories of `src/shared/agent-look.js`. Their faces are drawn at art
resolution by `src/scene/germoglio-face.js`, all in one mesh. The earlier figures (`src/scene/agent-figure.js` and
`public/models/creature/`) are no longer used by the app.

## 3. Check the look

Serve your branch with a copy of a map, never the shared data, and open it in a browser:

- `/?debug&ora=day` and `/?debug&ora=day&organico=0`, the same area side by side;
- the camera on the area: `window.__dbg.viewer.applyView({ camTarget: [x, 0, z], pixelsPerMetre: 32, wallMode: 'low' })`,
  at 24 and 48 px/m too (valid zooms: 12, 16, 20, 24, 32, 48);
- the checks listed under "The rules" (09:00, 17:00, 23:30).

Put a before/after board in the pull request. If it still reads as a box, it is not done.

## Colouring a model

Use as many colours as the model needs: colours cost no draw calls. Name each material after the palette entry it
stands for (`SHARED` in `src/scene/organic.js`: `metal_grey`, `desk_top`, `lamp_warm`...), or after a class in
`CLASS_OF` with its own colour (`leaf`, `rock`, `wood`). At load the first use of a model collapses all its opaque
parts into one geometry whose vertices carry the colour of each part's palette entry (`modelParts`), drawn with one
white toon material shared by every model. The saturation slider and the time-of-day tints repaint those vertices, so
the palettes treat the model like the rest of the map.

Only these stay separate parts with their own material, each costing a draw call: textured parts (a palette entry
that has a texture, the code screens, the book spines), translucent parts (glass) and light-emitting parts (the lamp
shades, which are the light). Keep their number small: give a model one lit shade, not six.

## 4. Measure the cost

A model costs one draw call for its opaque parts, however many colours they have (see "Colouring a model"), plus one
per textured, translucent or light-emitting part, for the whole map (instancing), however many times it appears. Fewer
separate parts matter more than fewer triangles. In the default view (no `applyView`), after a frame:

```js
window.__dbg.viewer.rig.renderer.info.render.calls
```

Read it with and without `?organico=0`. One package may add at most 30 draw calls; the map as a whole stays under 300.
Write both numbers in the pull request.

## 5. Open the pull request

Signed commits, one branch per change, the generator, the `.glb` files, the rules, the test, a row in `CREDITS.md` if
the model uses outside material, and the board and draw calls in the body. The tests run on every pull request.
