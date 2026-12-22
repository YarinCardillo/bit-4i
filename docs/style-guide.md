# Style guide of the default look

Every later object, exterior and character follows this guide. The numbers come from the code and
from colours taken from t3ssel8r's public frames.

## Pixels and zoom

One art pixel covers a square up to three device pixels on each side. The camera keeps the same
framing in metres as screen density changes. Keep the art-pixel square constant while moving the camera.
The orthographic zoom steps in art pixels per metre are 1, 2, 3, 4, 5, 6, 8, 12, 16, 20, 24, 32, 48.
Start at 20 on a target narrower than 200 texels and 24 otherwise. The overview fits the floor
inside 90% of the target. Snap in camera space and return the fractional offset on the final quad.

## Light and shadow

Use three diffuse bands, 34, 128, 252 on an 8-bit ramp. A hard cast shadow removes the direct
sun contribution in one step.

Shadows shift towards blue instead of only darkening. On t3ssel8r's frames sunlit grass #aac372
becomes #648a73 in shadow: red falls to 59%, green to 71%, blue barely moves. The sky light
carries the blue and the sun only the warmth:

| Time | Sky light (hemisphere) | Ground colour | Sun |
|-|-|-|-|
| Clear day, sun above 10 degrees | #cadeff at 2.72 | #9a91a6 | #ffe295 at 1.6 |
| Night | #1288ff at 0.7 | #123a48 | moon #7fa6ff at 0.55, from the day's fixed axis; ceiling lamps #ffa65c at 4.5 |

The night follows the Godot remake of his scene by waterisblue_mm (r/godot, October 2023): a dark
teal ground (#144150 on screen, ours about #1d423a on the lawn and #24475b on paths) under a cool
moon that still casts shadows, so every shape reads. The moon rises from 30% strength at the horizon to full over the first 6 degrees of
sun below the horizon (`lighting.js`: it lights from above with the full toon band where the low sun gave half, so it starts weak). The lamps leave warm pools, never a dimmed copy of the day. Golden and blue hour blend between these presets (src/viewer/clock-lighting.js).
Glass keeps its tint and opacity.

Each window shaft has three nested flat strips with gaps of unlit floor between neighbouring shafts.
At high sun the strips sit on a full-width slab and floor patch in the same instanced draw
(`src/viewer/sunbeams.js`). One-pixel dust motes drift inside the shafts. The rays are near neutral
by day, orange at low sun and faintly cool under the moon.

## Edges

Keep silhouettes free of dark lines. The ridge shader checks four neighbours for outward folds
with a normal dot product below 0.78 and a depth jump below 2.8 art pixels. It brightens the
eligible upper or left face by one art pixel and adds the light's colour based on exposure.
The minimum exposure keeps these highlights visible at night. Glass lets the opaque ridges
behind it show.

## Palette

| Surface | Colour or existing material | Pattern at 24 texels per metre |
|-|-|-|
| Floor | Honey oak, oakFloor linear tint (1, 0.88, 0.7), bathFloor #d6e2ef | parquet planks 32 texels long, tiles 12 by 12 |
| Wall | navyWall #3352b8, beigeWall #f0e2c6, whiteWall #fbf6ec | wall skirting starts with 3 dark rows |
| Glass | frosted #cfe4f2 at 0.58 opacity, glassExt #93c5fd at 0.24 | frost band at rows 7 to 12 of every 24 |
| Wood | bleacherWood #dda05e, deskTop #f4e4c4 | solid for furniture, parquet for flooring |
| Metal | darkMetal #2b3550, greyMetal #6e7f9a, steelInox #b9c6d4 | solid planes |
| Fabric | cushionBurgundy #c4264c, chairBlack #2a2a33, poufBlue #2c64f0 | carpet weave repeats every 4 texels |
| Lawn | ground #ceddb1 | a 16 m tile of light turf with broad clumps in three darker tones |
| Paths | ground #c8baa2 | pavers 16 by 8 |
| Foliage | plantDark #8daba8 below, plantGreen #b6d399 on top | leaf clusters on a 6-texel grid: lit crown, mid ring, dark gaps |
| Skin | choose a base between deep #694333, mid #ae7655 and light #f5cba7 | solid, with the three light bands |
| Hair | choose a base from #27272a through brown #754b35 to gold #eab308 | one continuous cap |

## Outdoor palette from t3ssel8r

The outdoor colours (lawn, paving, plants) follow the pixel-art scenes of t3ssel8r, whose public frames are the visual reference. No code or asset is taken from them.

- His scenes show no wood floors, fabrics, carpets, interior walls or metal: those keep our palette.
  His tree trunks are grey, so there is no dark wood either.
- His day palette is muted: the lawn is about `#a2ba70`, which the default look already renders (`#a7c073`).
  The difference is the light: his sunset is teal with orange lit faces, ours orange-brown.
- The golden hour is carried by the light: an orange sun that lights only the faces turned to it, and a cool
  sky light (his lawn is teal, his stone mauve). `GOLDEN` in `clock-lighting.js`: sky light `#6aa2ff` at 1.6, ground `#40507a`, sun
  `#ff9a48` at 1.3, ceiling lamps at 0.5 (offices light up at sunset). Below the horizon the sun's orange
  turns cool over 3 degrees and the moon takes over; the golden blend into the day runs from 2 to 10 degrees of sun.
- At sunset and dawn the golden light moves 15 percent towards a lavender sky light `#d8a0b8`
  and a deeper, stronger orange sun `#ff7a1e` at 1.6x (`WARM_GOLDEN`). The warmth fades out
  between the horizon and 3 degrees below it, and into daylight above 2 degrees.
- Only plants (the lawn) and the outdoor paving (class `path`) take the colour tints below, in `src/scene/t3ssel8r-palette.js`:
  wood, walls, metal, fabric and indoor tile keep their own palettes at every phase, because a tint made for the
  outdoor path turns the lit offices salmon or red.

| Phase | Sun elevation (degrees) | Lawn colour | Path colour | Plant tint | Path tint |
|-|-|-|-|-|-|
| golden | 2.0 | `#4f6865` | `#61616f` | 0.91, 1.28, 1.58 | 1.14, 1.43, 1.21 |
| dusk | -5.0 | `#3b4e5a` | `#464359` | 1.91, 1.11, 1.26 | 2.10, 1.06, 0.76 |
| night | -12.0 | `#2f3b59` | `#2e2c4b` | 2.99, 0.94, 1.59 | 2.07, 0.69, 0.71 |

Tints multiply the colour in linear light, and each channel is clamped to 0.3..3. The dusk and night reds are high
because our dusk and night light is bluer than his.

Between 15:00 and 21:00 the lawn, the path and the indoor floors change colour smoothly: the moon takes over
without a blue peak, and indoor floors go from brown to blue grey to mauve at night, never pink.
The Display panel remembers its saturation setting (0 to 100%, default 0) with the view.

## Drawing a new object

Build a new object from boxes in metres. Start with one box for its silhouette, then add its
support and contact points. Align broad faces to 0, 45 or 90 degrees where the design allows.
Foliage is the exception: a crown is several overlapping low-poly balls (addBlob), darker ones
below and lit ones on top, so the toon bands give it a round lit crown instead of stacked cubes.
Choose its base colours from the table. Reserve at least 2 art pixels at 24 px/m (about 8.3 cm)
for a feature that must read independently. Use a single texture texel for smaller markings.
Let the ridge shader light outward folds. Check the silhouette at every zoom step, the contact shadow
at 09:00 and 17:00, the night at 23:30, and detail at the 20 and 24 px/m start views. Compare
it side by side, at the same size, with a public frame of the reference scenes (see `CREDITS.md`) before showing it.
