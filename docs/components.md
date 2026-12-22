# Components

Anything new is built from these. If none fits, ask.

All the interface components are shown on one page, `ui-kit.html` (`src/ui-kit/main.js`).

## Interface (`src/ui/`)

- `controls.js` `segmented`: a row of options, one chosen.
- `controls.js` `switchRow`: a labelled on/off switch.
- `controls.js` `hourSlider`: a slider for the hour of the day.
- `controls.js` `saturationSlider`: a slider for colour saturation.
- `controls.js` `stepper`: a number with minus and plus buttons.
- `controls.js` `group`: a labelled group of controls.
- `controls.js` `barButton`: a round icon button of the bars.
- `sheet.js` `openSheet`, `closeSheet`: a sheet over the map, with title, body and footer.
- `toast.js` `toast`: a short message, with an optional action.
- `icons.js` `icon`: the icon set, by name.
- `view-panel.js` `createViewPanel`: the viewer's settings panel.
- `tv-screen.js`, `tv-still.js`, `tv-qr.js`: the TV screen, its still picture and its QR code.
- `dom.js` `h`: builds an element; `setChildren`, `timeAgo`.
- `strings.js` `text`: the interface texts by key, in the chosen language.

## Admin (`src/admin/components/ui/`)

- `alert-dialog.jsx`: a dialog that asks to confirm.
- `badge.jsx`: a small label.
- `button.jsx`: a button.
- `dialog.jsx`: a dialog.
- `dropdown-menu.jsx`: a menu opened by a button.
- `input.jsx`: a text field.
- `label.jsx`: a field label.
- `sonner.jsx`: toast messages.
- `switch.jsx`: an on/off switch.
- `table.jsx`: a table.
- `toggle-group.jsx`: a group of toggles, one or more chosen.
- `toggle.jsx`: a two-state button.

## Mark (`src/brand/`)

- `wordmark.js` `mountWordmark`, `wordmarkSvg`: the bit-4i mark in dots.
- `bands.js` `mountBands`: the mark repeated in bands, behind the sign-in pages.

## Block kinds (`src/shared/kinds-schema.js`)

- `desk`: a desk, with its size and open ends.
- `chair`: a chair.
- `monitor`: a screen on a desk; ultrawide on request.
- `laptop`: a laptop on a desk.
- `phoneBooth`: a phone booth.
- `bubbleDivider`: an acoustic divider.
- `coatStand`: a coat stand, with or without coats.
- `plant`: a potted plant, tall or small.
- `extinguisher`: a fire extinguisher.
- `bin`: a recycling bin, in four colours.
- `binSign`: the sign of a recycling bin.
- `person`: a person.
- `wall`: a wall: plain, glass, frosted or banner.
- `custom`: a block made of boxes; it can name a furniture model, below.

## Furniture models (`public/models/organico/`, made by `tools/blender/`)

A block names its model in its `model` field ([the list](../src/shared/furniture.js)); the kinds with one look of their own have it in `src/scene/organic-models/`.

- Seating, tables and booths (`seating.py`): sofas, beanbag, stools, tables, bleachers, phone booth, divider.
- Storage and equipment (`storage.py`): bookcases, drawers, cupboards, lockers, shelves, fridge, printer, copier, whiteboards, boards, pictures.
- Desk furniture (`furniture.py`): desk, chair, monitor, laptop.
- Green and lamps (`green.py`): potted plants, the fir, floor and desk lamps.
- Roof furniture (`roof_props.py`): pergola, air-conditioning units, benches, loungers, parasols, kiosk, signs, lawn objects.
- Trees (`trees.py`): two trees and a bush.
- Rocks (`rocks.py`): three rocks.
- Brazier (`brazier.py`): the brazier and its curved benches.
- Chess (`chess.py`): the board and the pieces.
- Shrine (`shrine.py`): gate, pillars, stones, lanterns, floor, candles, offerings.
- Ruin (`ruin.py`): the ruined pillar.

## Figures

- People (`characters.py`, `people.py`): `person.glb` and its three variants, with the clips for walking, sitting and talking.
- Agent creatures (`creatures.py`): bear, bunny, cat, frog, in `public/models/creature/`. The page draws its agents as Sprouts (`src/scene/germoglio.js`, built in code), not from these files.
- Agent figure families (`src/scene/figure-families.js`): the kinds of figure a player can pick.
- An office's own models: `models/` of its folder, made by the scripts in its `tools/` ([reference](reference.md#the-office-folder)).
