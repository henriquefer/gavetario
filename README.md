# Gavetário — drawer organizer designer

[![Live demo](https://img.shields.io/badge/demo-live-ff7a1a)](https://henriquefer.github.io/gavetario/app/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Dependencies: none](https://img.shields.io/badge/dependencies-none-brightgreen)](#project-structure)

**[▶ Open the app](https://henriquefer.github.io/gavetario/app/)** · [Report a bug](https://github.com/henriquefer/gavetario/issues)

Design custom 3D-printable organizers for your drawers, right in the browser, and export the bins as STL.

No build step, no dependencies and no server: plain HTML, CSS and JavaScript with a small WebGL renderer.
Everything runs and is stored locally in your browser.

## Features

- **Drawer** — set the inside width, depth and height in mm, or start from a preset
  (IKEA ALEX 5 and 9 drawers, IKEA HELMER, 40/60 cm kitchen cabinets, desk drawer). Preset sizes are
  approximate: measure your own drawer.
- **Splits** — click with the *Split* tool where you want a divider, apply a quick grid, drag dividers
  (they snap to each other, 1 mm steps or 0.1 mm with <kbd>Alt</kbd>) or type exact sizes in the side panel.
  Typed sizes are locked, so they stay put when the drawer is resized.
- **Excluded areas** — mark recesses, rails or screws where no bin should go. The affected bin becomes an
  L shape, gets a hole or is split in two pieces, always with uniform wall thickness.
- **Mouse or keyboard** — drag any numeric field label to change its value (<kbd>Shift</kbd> ×10,
  <kbd>Alt</kbd> ×0.1); drag the drawer handles in the 2D editor to resize it.
- **Live 3D preview** — orbit, pan, zoom, click to select, optional exploded view.
- **Saved models** — keep several models in the browser's `localStorage`, with thumbnails; the current work
  is restored when you come back.
- **Model code** — every design has a code (`GV1.…`, deflate-compressed JSON in base64url) that recreates it
  exactly. It is also kept in the URL (`#m=…`), so a link opens the same model. The short `#xxxxxxxx` ID is a
  32-bit FNV-1a hash used only to tell versions apart.
- **STL export** — a ZIP with one STL per bin type (identical bins, even rotated, are grouped and the file name
  says how many to print), the full drawer and a README with slicer settings; or a single STL / the selected bin.
- **Languages** — English (default) and Portuguese, switchable from the header.

## Getting started

Use it online at **<https://henriquefer.github.io/gavetario/app/>** — nothing to install.

To run it locally, open `app/index.html` in a recent browser (Chrome, Edge, Firefox or Safari).
If your browser blocks local files, serve the folder instead:

```bash
cd app && python3 -m http.server 8765
```

and open <http://localhost:8765>.

The app is fully static: the online version is this repository served by GitHub Pages from the `main` branch.

## Strength vs. filament

| Setting | Default | Notes |
| --- | --- | --- |
| Walls | 3 lines × 0.42 mm = 1.26 mm | Neighbouring bins sit wall to wall, so each divider ends up ≈2.5 mm. Use 4 lines only for tall (> 80 mm) bins or heavy items. |
| Floor | 5 layers × 0.2 mm = 1.0 mm | Solid and stiff enough not to flex. |
| Corner radius | 2 mm | Outer vertical corners. |
| Floor fillet | 3 mm | Inside floor-to-wall radius, makes small parts easy to pick out. |
| Gaps | 0.5 / 1 / 3 mm | Between bins / to drawer walls and excluded areas / at the top. |

Suggested slicer settings (Bambu Studio, OrcaSlicer, PrusaSlicer): **Arachne** wall generator with 2 wall
loops (it fills all the lines), 5 bottom layers, 0–15 % infill, no supports.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| <kbd>S</kbd> / <kbd>D</kbd> / <kbd>Z</kbd> | Select / Split / Excluded area tool |
| <kbd>V</kbd> / <kbd>H</kbd> | Split the selected compartment in half (vertical / horizontal) |
| <kbd>Del</kbd> | Delete area, remove divider or merge the compartment with its neighbour |
| <kbd>Ctrl/⌘</kbd> <kbd>Z</kbd> · <kbd>Ctrl/⌘</kbd> <kbd>Shift</kbd> <kbd>Z</kbd> | Undo · redo |
| <kbd>Ctrl/⌘</kbd> <kbd>S</kbd> | Save |
| <kbd>Space</kbd> + drag | Pan the 2D view |

## Project structure

```
app/index.html        user interface
app/css/app.css       styles (responsive: 3 columns, 2 columns, phone)
app/js/i18n.js        English and Portuguese strings (data-i18n in HTML, Gav.t() in JS)
app/js/model.js       data model, guillotine split tree, shareable code
app/js/geometry.js    footprints, exact erosion, rounded outlines, watertight meshes
app/js/earcut.js      polygon triangulation (adapted from mapbox/earcut, ISC)
app/js/export.js      binary STL and ZIP writers
app/js/editor2d.js    2D editor (canvas)
app/js/view3d.js      3D preview (WebGL)
app/js/app.js         state, panels, undo history, storage, dialogs
tests/                geometry tests and a mesh fuzzer (Node.js)
```

## Tests

Requires Node.js 18 or later.

```bash
node tests/test-geometry.js
```

```bash
node tests/fuzz-geometry.js 2000
```

The fuzzer builds random layouts with random excluded areas and checks that every bin mesh is watertight,
consistently oriented, free of degenerate triangles and has a positive volume.

## Roadmap

- Stackable bins (more than one level).
- Labels on the bins.

## License

[MIT](LICENSE)

## Third-party code

`app/js/earcut.js` is adapted from [mapbox/earcut](https://github.com/mapbox/earcut), ISC License,
Copyright (c) 2016, Mapbox. The full notice is in the file header.
