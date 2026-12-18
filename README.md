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
modeling core runs on the desktop and in the browser, and every action is a
typed, undoable command that people, scripts and AI agents share.

> Early days. This is the MVP foundation: sketch a rectangle on any plane or on top of the part, extrude or revolve it,
> cut pockets, drill plain, counterbored or countersunk holes, repeat or mirror them, round or bevel its edges, hollow it out, edit anything in the tree, undo, save `.spcad`, and export
> STEP, STL or 3MF.

## Try it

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

## Browser app

`pnpm build` puts a static site in `apps/app/dist`. Serve it from any static
host over HTTPS and browsers offer to install it. A service worker keeps every
file of the build, so after the first visit the app opens and models offline.
When a newer build is up, the app shows "New version ready" and reloads on
click. The worker only serves the site's own files; it sends nothing.

**Share links.** Export → Share link (or "Copy share link" in the palette)
copies a link that holds the whole part in the URL fragment, after the `#`.
Browsers never send the fragment to the server, so nothing is uploaded. Opening
a link puts your last session aside; "Reopen my last session" brings it back.

## On a phone

Screens under 640 px wide get a viewer: the model fills the screen (drag to
turn, pinch to zoom), and a sheet underneath shows its size, weight in PLA,
variants, the feature list and 3MF/STL/STEP export. "Open the full editor"
switches to the desktop layout.

## Assemblies

Palette → "Make an assembly from this part" starts an assembly with the open
part fixed in place. Insert part adds more `.spcad` parts. Mate, then a face on
the part that stays and a face on the part to move, joins them: two flat faces
make a planar mate, two round faces a concentric one. A mate's type can change to
Parallel, Perpendicular or Angle, which only turn the part and leave it where
it is. Explode spreads the parts
apart. The assembly file keeps its own copy of each part. To change a part, select it
and press Edit part: its features open in the part workspace, and Done brings
the change back as one undo step (Cancel drops it). Every copy of that part
changes together.

## Drawings

Export → Drawing lays out front, top, right and isometric views on a sheet
(A4, A3, Letter or Tabloid) with overall sizes, a title block and, for
assemblies, a parts list. Save it as PDF to print, DXF for laser cutters and
other CAD apps, or SVG.

## Draw by hand

In a sketch, the Draw by hand tool (H) turns a rough stroke into clean
geometry: a closed round stroke becomes a circle, a closed boxy one a
rectangle, other closed strokes an outline, and open ones a line or a chain
of lines. Lines near level or upright are made exactly so and held there,
and ends near existing points join them.

When a sketch with a closed outline is finished and nothing uses it yet,
"Make it into" cards offer two or three ways to build it, sized from the
sketch: a block, plate or soft-edged block (peg or disc for a circle), or on
an existing solid a cut through, a pocket or a raised pad. Hover to preview,
click to add it as one undo step.

## Sheet metal

Sketch the side view as connected lines that don't close (an L, a U, a Z),
then pick Sheet metal. Every corner becomes a round bend of the bend radius,
the sheet gets its thickness to one side of the lines (tick "other side" to
flip it), and it is as wide as Width, centred on the sketch. Properties show
the flat size, and Export flat pattern writes a DXF with the blank on layer
CUT and the bend lines on layer BEND, unrolled with the K-factor. Holes cut
into the sheet are not in the flat pattern yet.

## Check strength

The gauge button in the header opens Check strength. Pick the faces that are
held still and the faces that are pushed on, give the force and its direction,
and press Check. It fills the part with small cubes, solves a linear static
load in the browser, and reports the highest stress, how far it bends and the
safety factor against the material's yield, then colours the model by stress.
It is an estimate: walls thinner than about two cubes are missed, and printed
parts are weaker across layers than the numbers say.

## Bulge

Bulge curves a flat face into a smooth dome, or into a dish with a negative
height, for lids, pillow tops and seats. Pick the faces, set the height at the
middle; the face's edges stay where they are. Faces with holes can't bulge yet,
so bulge first and add holes after.

## CNC toolpaths

Export, then CNC toolpaths, turns the part into G-code for a router or mill
cutting from the top with a flat end mill. Set the tool, depth per pass,
stepover and feeds; the paths redraw over the model as you change them.
Pockets are cleared from the middle out and finished along the walls, flat
floors are cut at their exact height, and "Cut it out of a sheet" adds a slot
round the outside down 0.3 mm past the bottom. Zero X and Y on the front-left
corner of the part and Z on its top. Undercuts and slopes are left as steps;
there are no tabs yet, so hold the part down. Settings stay on this device.

## Co-editing

Edit one part with others in real time through a relay you run yourself.
Nothing is sent until someone starts or joins a session.

1. Run the relay on a machine everyone can reach, such as a school server:
   `pnpm --filter @sparrowcad/relay build && node packages/relay/dist/relay.mjs --port 8787`.
   It has no dependencies, writes nothing to disk and forgets a room once it
   is empty. Set `RELAY_TOKEN` to require a token, and `RELAY_ORIGINS` to the
   page origins allowed to connect. When the app is served over HTTPS, put the
   relay behind an HTTPS proxy (Caddy, nginx) and use its `wss://` address.
2. In the app, press the people button, enter the relay address and your
   name, and press Start with this part. Share the room code.
3. Others enter the same relay and the code and press Join. Joining replaces
   their open part with the room's.

Everyone sees each change as it happens. Undo undoes your own changes. If two
people change the same thing at once, the relay's order wins and the other
person is told their change was undone. Save keeps a copy on your computer as
usual.

## Variants

One part can come in several sizes. Under Variables, press + beside
Variant to save the values as they stand (Small, say), change them and save
again (Large). Picking a variant sets every variable it holds and rebuilds;
it's one undo step. When a variable drifts from the variant picked, Update
saves the change into it. Variants are also in the palette.

## Branches

The branch button next to the part name keeps other versions of its history.
"New branch" starts one from where you are, so you can try an idea and switch
back. Merge brings another branch's changes in: a change made on one side
only is taken, and where both sides changed the same feature this branch's
version is kept and named in the note. Branches are saved in the `.spcad`
file. Palette → "New branch" works too.

## Skills

The star in the header opens the skill tree. Skills are earned by doing: a
fillet that builds earns Fillet, exporting earns Export. Doing something
advanced earns the path to it too. Progress stays in this browser. New
learners get a short "New skill" note; everyone else earns them quietly.
Pointing at a skill plays its tool's drawing, and the course panel shows the
one for the step you're on.

The Challenges tab has small parts to make, from a 40 × 20 × 10 block to a
threaded bolt. Start one and a card in the corner ticks off each goal as the
part changes, checked against the real geometry (size in any orientation,
volume, holes, features used).

Courses build one real object step by step. The first, Phone stand, starts
from a fresh part: sketch the side view, extrude it, cut the slot, round the
edges and export it for printing. A panel lists the steps, a tip rings the
control for the current one, and each step ticks off from the part itself,
so any route there counts. Start it from the top of the Challenges tab or
the palette (Course: Phone stand).

## Classroom

Palette → "Classroom" has no accounts and no server. A teacher names a class,
picks challenges and copies a class link (or saves a `.spclass` file).
Students who open it see those challenges first. Students hand in `.spcad`
files however the school already does; Mark work rebuilds each one on the
teacher's computer, checks it against a challenge and downloads the marks
as a spreadsheet.

## Tutor

The speech-bubble button (or Palette → "Ask the tutor") opens a tutor that
gives hints about the part on screen and can point at the button to press
next. It is **off until someone adds their own Claude API key**, which stays
in that browser; usage is billed to the key's Claude Console account. When
on, each question goes from the browser straight to Anthropic with a short
description of the part: feature names and sizes, errors, the active
challenge and earned skills. No files, file names or learner names are sent.
"Turn off" forgets the key and the chat.

## Plugins

Palette → "Plugins" installs a plugin `.js` file into this browser. A plugin
calls `register({ name, version, description, actions })`; each action lists
its inputs (number, text or choice, with limits) and a `run(b, input)` that
builds features with the helpers on `b` (`sketch`, `rectangleSketch`, `draw.*`,
`extrude`, `cut`, `revolve`, `fillet`, `chamfer`, `hole`, `add`, `setVariable`).
See [`examples/plugins/mounting-plate.js`](examples/plugins/mounting-plate.js).

Plugins run in a fresh worker for each call, with no network, storage or other
workers, and are stopped after five seconds. They never touch the document:
they return commands, which the app runs as one undo step. Each action also
shows in the palette. Sharing plugins online belongs to the hosted service,
not this repo.

## Scripting and CI

`packages/cli` is SparrowCAD without a window. It runs the same kernel as the
app, offline:

```sh
pnpm --filter @sparrowcad/cli build
node packages/cli/dist/sparrowcad.mjs info part.spcad
node packages/cli/dist/sparrowcad.mjs check part.spcad          # exit 1 if any variant fails
node packages/cli/dist/sparrowcad.mjs export part.spcad --all --format 3mf
node packages/cli/dist/sparrowcad.mjs export part.spcad --set wall=3 --out thick.stl
```

`--json` gives machine-readable output. The [Python package](python/README.md)
wraps it: `Part("part.spcad").export("part.step", variant="Large")`.

## AI assistants (MCP)

`packages/mcp` is an MCP server that lets an assistant such as Claude read and
edit one `.spcad` file through the same command bus the app uses. It runs on
your machine and talks over stdio; nothing is sent anywhere.

```sh
pnpm --filter @sparrowcad/mcp build
node packages/mcp/dist/sparrowcad-mcp.mjs path/to/part.spcad
```

To add it to Claude Code: `claude mcp add sparrowcad -- node $PWD/packages/mcp/dist/sparrowcad-mcp.mjs $PWD/part.spcad`.
For Claude Desktop or another client, use the same `node … file.spcad` command.

Tools: `get_tree`, `add_feature`, `set_parameter`, `set_variable`, `move_feature`,
`preview_changes`, `apply_changes`, `discard_changes`, `undo`, `export`. Edits
are staged until
`apply_changes`, which saves them as one undo step marked as an assistant edit.
Reopen the file in the app to see them.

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

## License

SparrowCAD's own code is [Apache-2.0](LICENSE). It uses Open CASCADE
Technology through `occt-wasm`, which is LGPL-2.1 with the OCCT exception and
stays a separate, replaceable module. The sketch solver is FreeCAD's planegcs
through `@salusoft89/planegcs` (LGPL-2.0-or-later), also a separate WebAssembly
module. See [NOTICE](NOTICE).
