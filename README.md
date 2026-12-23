<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/app/public/sparrowcad-logo-white.png">
    <source media="(prefers-color-scheme: light)" srcset="apps/app/public/sparrowcad-logo-navy.png">
    <img src="apps/app/public/sparrowcad-logo-navy.png" width="160" alt="SparrowCAD logo">
  </picture>
</p>

# SparrowCAD

A free, open source parametric CAD app that keeps the classic workflow
(feature tree, sketch, extrude, fillet) and teaches you as you go. One
modeling core runs on the desktop, in the browser and on the command line,
and every action is a typed, undoable command that people, scripts and AI
agents share.

Nothing you make or learn is sent anywhere unless you turn it on.

## Features

**Sketch.** Lines, rectangles, circles, arcs, slots and points on any plane
or on top of the part, with constraints (coincident, horizontal, vertical,
parallel, perpendicular, tangent, equal, symmetric, fix), typed sizes and
[driven dimensions](docs/guide.md#driven-dimensions). Trim, offset and mirror. [Draw by hand](docs/guide.md#draw-by-hand) turns a rough
stroke into clean geometry, and a [DXF](docs/guide.md#import-step-and-dxf) drops in as
a sketch.

**Model.** Extrude, revolve, cut, loft and sweep. Holes (plain, counterbored,
countersunk; metric or inch sizes), drilled from a sketch or straight on
[picked corners and edge middles](docs/guide.md#holes-on-points). Fillets,
chamfers, a [shell](docs/guide.md#offset-face-and-shell) that leaves out rounds
thinner than the wall, [offset face](docs/guide.md#offset-face-and-shell), draft,
[bulge](docs/guide.md#bulge), and threads with an optional lead-in. Linear and circular
patterns, mirror, datum axes, [sheet metal](docs/guide.md#sheet-metal) with a flat
pattern, multi-body parts with a Bodies panel, Mirror part for the opposite
hand, and [STEP import](docs/guide.md#import-step-and-dxf) as a base body.

**Design intent.** Edit, reorder or rename anything in the feature tree, group
it into [folders](docs/guide.md#tree-folders-and-comments), find it with the
search box, and leave [comments](docs/guide.md#tree-folders-and-comments) on
features or faces.
Variables and equations (`width = inner + 2 * wall`),
[variants](docs/guide.md#variants) for several sizes of one part, and
[branches](docs/guide.md#branches) to try an idea and merge it back.

**Check and fix.** [Measure](docs/guide.md#measure) distances, angles and wall
thickness. [Fix my model](docs/guide.md#fix-my-model) offers repairs that rebuild when a
feature breaks, failed fillets show which edges are to blame, and
zero-thickness edges are caught with a one-click gap.
[Check strength](docs/guide.md#check-strength) runs a quick stress estimate, and
[Can I make this?](docs/guide.md#can-i-make-this) flags problems for 3D printing or CNC.

**Assemblies.** Planar, concentric, parallel, perpendicular and angle mates,
explode, edit a part in place, a [hardware library](docs/guide.md#hardware-and-parts-lists)
of ISO bolts, screws, nuts and washers, a parts list with CSV export, and Fix
my assembly for broken mates.

**Output.** STEP, STL and 3MF (or every variant in one zip).
[Drawings](docs/guide.md#drawings) as PDF, DXF or SVG with section views, thread
callouts and parts lists, saved with the part and one click to reopen. [CNC G-code](docs/guide.md#cnc-toolpaths),
[Split for printing](docs/guide.md#split-for-printing), [Render](docs/guide.md#render) to PNG,
and [share links](docs/guide.md#browser-app) that carry the whole part in the URL.

**Learn.** A coach for your first part, explain cards on every tool, a
context bar with the next likely tools, and "Make it into" cards for a fresh
sketch. A [skill tree, challenges and courses](docs/guide.md#skills),
[classroom packs](docs/guide.md#classroom) with local marking, and an opt-in
[tutor](docs/guide.md#tutor) that uses your own Claude API key.

**Anywhere, together.** An installable [browser app](docs/guide.md#browser-app) that
works offline, a desktop app with a native engine, a [phone
viewer](docs/guide.md#on-a-phone), [real-time co-editing](docs/guide.md#co-editing) through a
relay you run yourself, autosave with [crash recovery](docs/guide.md#recover-after-a-crash),
and light and dark themes with an accent colour and Atkinson Hyperlegible.

**Extend.** Sandboxed [plugins](docs/guide.md#plugins) you can pin to the toolbar, a headless
[CLI and Python package](docs/guide.md#scripting-and-ci) for scripts and CI, and an
[MCP server](docs/guide.md#ai-assistants-mcp) so AI assistants can edit parts through
the same command bus.

The full walkthrough of each tool is in the [guide](docs/guide.md).

## Installation

You need Node.js 22 or newer.

```sh
corepack enable            # gives you the pinned pnpm
pnpm install
pnpm dev                   # http://localhost:5173
```

Desktop (needs Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)):

```sh
pnpm --filter @sparrowcad/desktop desktop:dev
```

On desktop the app uses the native geometry service when it finds a built
`sparrow-geometry` (set `SPARROW_NATIVE_GEOMETRY`, put it next to the app, or
build it in `geometry-service/build`). Otherwise it uses WebAssembly, as in the
browser. The status bar says which engine is running.

Installers (`.github/workflows/installers.yml`, run by hand or on a `v*` tag)
ship the native service with its Open CASCADE libraries inside:

```sh
cmake --install geometry-service/build --prefix apps/desktop/src-tauri/native
pnpm --filter @sparrowcad/desktop tauri build --config src-tauri/tauri.native.conf.json
```

To host the browser app, run `pnpm build` and serve `apps/app/dist` from any
static host over HTTPS. See [Browser app](docs/guide.md#browser-app). Every push to
`main` publishes it to GitHub Pages, and pushing a `v*` tag publishes a release with
the installers. The tag must match `version` in `apps/desktop/src-tauri/tauri.conf.json`.

## Quickstart

1. Open the app and pick how much CAD you know. Brand-new users get a coach.
2. Pick a plane (Top, say) in the feature tree and press Sketch. Draw a
   rectangle, type its size and press Done.
3. Press Extrude and set the depth.
4. Press Fillet, click some edges and set the radius.
5. Export → 3MF or STL for a printer, or STEP for other CAD apps.
   Ctrl+S saves the `.spcad` file.

Ctrl+K opens the command palette, which can find every action by name.
For something to aim at, open the skill tree (the star) and try a challenge or
the Phone stand course.

The same parts work without a window:

```sh
pnpm --filter @sparrowcad/cli build
node packages/cli/dist/sparrowcad.mjs export part.spcad --set wall=3 --out thick.stl
```

## Layout

| Path                     | What it is                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `packages/protocol`      | The geometry service protocol: message types, validation, client. The contract between the app and any kernel. |
| `packages/core`          | Document model, command bus (undo/redo, batches, history log), rebuild engine, `.spcad` files.                 |
| `packages/geometry-wasm` | Geometry service on Open CASCADE compiled to WebAssembly. Runs in a Web Worker or Node.                        |
| `packages/mcp`           | MCP server so AI assistants can read and edit a `.spcad` file through the command bus.                         |
| `packages/cli`           | Headless `sparrowcad` command: info, check and export from scripts and CI.                                     |
| `python`                 | Python package that drives the CLI.                                                                            |
| `apps/app`               | The UI (React + three.js). Same code in the browser and the desktop shell.                                     |
| `apps/desktop`           | Tauri desktop shell.                                                                                           |
| `geometry-service`       | Native C++ geometry service on Open CASCADE. Same protocol and names over stdio.                               |
| `docs`                   | Architecture, protocol and hosting notes.                                                                      |

## Checks

```sh
pnpm check                 # format, typecheck, tests
cmake -S geometry-service -B geometry-service/build && cmake --build geometry-service/build && ctest --test-dir geometry-service/build
# Run the shared conformance suite against the native build too:
SPARROW_NATIVE_GEOMETRY=$PWD/geometry-service/build/sparrow-geometry pnpm --filter @sparrowcad/geometry-wasm test
```

The native service needs Open CASCADE for modeling (`libocct-*-dev` on
Debian/Ubuntu, `brew install opencascade` on macOS, `occt` from conda-forge on
Windows). Without it, it still builds and answers `UNSUPPORTED` for modeling.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/architecture.md](docs/architecture.md) first. The geometry protocol is
the contract between the app and every engine; it is described in
[docs/protocol.md](docs/protocol.md). One feature, tool or lesson per pull
request, and `pnpm check` before every commit.

## License

SparrowCAD's own code is [Apache-2.0](LICENSE). It uses Open CASCADE
Technology through `occt-wasm`, which is LGPL-2.1 with the OCCT exception and
stays a separate, replaceable module. The sketch solver is FreeCAD's planegcs
through `@salusoft89/planegcs` (LGPL-2.0-or-later), also a separate WebAssembly
module. See [NOTICE](NOTICE).
