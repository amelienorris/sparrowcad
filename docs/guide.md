# SparrowCAD guide

How to use the parts of SparrowCAD that need more than a tooltip. For setup, see the [README](../README.md).

## Modeling

### Draw by hand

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

### Driven dimensions

Press D (or Make driven in the sketch toolbar) on a selected size to make it
driven: it shows the current value in brackets, such as "(60)", and stops
setting the sketch. A size that would over-define the sketch is added as
driven, and the app says so.

### Offset face and shell

Offset face pushes or pulls the faces you pick along their normals by a
distance (negative pulls in). Later fillets still find the moved edges.

Shell hollows the part to a wall thickness. When a round above it is tighter
than the wall, Shell leaves that round out and says so ("Left out 4 rounds
thinner than the wall") instead of failing.

### Holes from a sketch

A hole starts at the face its sketch is drawn on, so a counterbore on a low
flange sits in the flange and leaves anything above it alone. A sketch that is
not on a face drills from the top of the part, or from the bottom with Flip.

### Holes on points

Hole on points drills holes at corners and edge middles picked straight on
the body, with no sketch. Pick the face to drill square to, then click the
dots. Holes stay linked to the edges by name, so they follow edits.

### Bulge

Bulge curves a flat face into a smooth dome, or into a dish with a negative
height, for lids, pillow tops and seats. Pick the faces, set the height at the
middle; the face's edges stay where they are. Faces with holes can't bulge yet,
so bulge first and add holes after.

### Sheet metal

Sketch the side view as connected lines that don't close (an L, a U, a Z),
then pick Sheet metal. Every corner becomes a round bend of the bend radius,
the sheet gets its thickness to one side of the lines (tick "other side" to
flip it), and it is as wide as Width, centred on the sketch. Properties show
the flat size, and Export flat pattern writes a DXF with the blank on layer
CUT and the bend lines on layer BEND, unrolled with the K-factor. Holes cut
into the sheet are not in the flat pattern yet.

### Import STEP and DXF

Drop a `.step` or `.stp` file on the view (or Ctrl+K → "Import STEP as a
base body") to start a part from it. The file goes into the part, so it
rebuilds anywhere, and you can add sketches, cuts and fillets on top. Up picks
which axis of the file points up.

Drop a `.dxf` (or Ctrl+K → "Import DXF into a sketch") to get a sketch on Top.
Curves that a laser or CAM tool saved as many short segments come back as a
few lines, arcs and circles that take dimensions. Text and hatches are left
out, and the app says so. Neither import sends anything off the device.

### Tree folders and comments

A feature's menu in the tree has New folder, Move to and Take out of folder.
Folders only group features that sit next to each other, so history order
never changes. The find box at the top filters by name.

Under each feature's settings in Properties you can add comments, resolve
them, or pin one to the face you clicked so it shows as a label in the view.
A badge in the tree counts open comments.

### Variants

One part can come in several sizes. Under Variables, press + beside
Variant to save the values as they stand (Small, say), change them and save
again (Large). Picking a variant sets every variable it holds and rebuilds;
it's one undo step. When a variable drifts from the variant picked, Update
saves the change into it. Variants are also in the palette.

### Branches

The branch button next to the part name keeps other versions of its history.
"New branch" starts one from where you are, so you can try an idea and switch
back. Merge brings another branch's changes in: a change made on one side
only is taken, and where both sides changed the same feature this branch's
version is kept and named in the note. Branches are saved in the `.spcad`
file. Palette → "New branch" works too.

## Checking and fixing

### Measure

Measure (top right of the view, or Ctrl+K → "Measure") takes one or two
picks. One face gives the wall thickness where you clicked, one edge its
length, one corner its X, Y and Z. Two picks give the exact distance, plus the
angle between flat faces or straight edges. Pin keeps a measurement on screen
and measures it again after every change. Pins are not saved in the file.

### Fix my model

When a feature breaks, its error card has Fix it for me. SparrowCAD tries
likely repairs on a copy (a smaller fillet, a flipped extrude, a closed gap in
a sketch, fewer pattern copies) and offers only the ones that rebuild, each as
one undo step. A fillet or chamfer that fails shows the edges to blame in red
and names the largest size that builds.

An extrude or cut that leaves material touching only along an edge (no
thickness there, which breaks printing and export) is flagged right away, with
Leave a 0.01 mm gap as the fix.

### Check strength

The gauge button in the header opens Check strength. Pick the faces that are
held still and the faces that are pushed on, give the force and its direction,
and press Check. It fills the part with small cubes, solves a linear static
load in the browser, and reports the highest stress, how far it bends and the
safety factor against the material's yield, then colours the model by stress.
It is an estimate: walls thinner than about two cubes are missed, and printed
parts are weaker across layers than the numbers say.

### Can I make this?

Export → Can I make this? checks the part for 3D printing (walls under
0.8 mm, overhangs past 45°, holes under 2 mm) or for a CNC mill cutting from
the top (sharp inside corners, holes smaller than the cutter, deep narrow
holes). Each finding names the feature behind it; click it to see the faces.
Every limit can be changed.

## Assemblies and drawings

### Assemblies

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

When a mate breaks (a face went away, the faces no longer fit the mate type,
two mates fight), a banner opens Fix my assembly. It lists each broken mate
with the reason and offers only repairs that make it hold again without
breaking another one.

### Hardware and parts lists

In an assembly, Hardware adds ISO hex bolts, socket head screws, nuts and
washers from M3 to M16. Pick a hole and the face it sits on, and it is mated
in place in one step. Holes and threads also take metric or inch sizes (M2 to
M20, UNC and UNF #2 to 3/4 in), which set the tap, clearance and pitch.

With nothing selected, Properties holds a part's number, description and
material; a known material gives its weight. Parts list shows every part in
an assembly with its count and saves a CSV.

### Drawings

Export → Drawing lays out front, top, right and isometric views on a sheet
(A4, A3, Letter or Tabloid) with overall sizes, a title block and, for
assemblies, a parts list. Save it as PDF to print, DXF for laser cutters and
other CAD apps, or SVG.

Section shows the front or right view as SECTION A-A, cut at the position you
give and hatched. Threads get ISO callouts such as `M8×1.25 - 6g` with a
leader. When a part has variants, pick one for the sheet, or save every
variant as its own PDF in one zip.

The drawing's setup (sheet, variant, section) is saved with the part. Once a
part has one, the Drawing button by Measure reopens it in one click.

## Making it

### Split for printing

Export → Split for printing cuts a part that is too big for your printer
into pieces that fit, with pegs so they line up when glued. Save your printers
once (they stay on this device). Cuts stay away from thin joints and from
stressed spots found by Check strength.

### CNC toolpaths

Export, then CNC toolpaths, turns the part into G-code for a router or mill
cutting from the top with a flat end mill. Set the tool, depth per pass,
stepover and feeds; the paths redraw over the model as you change them.
Pockets are cleared from the middle out and finished along the walls, flat
floors are cut at their exact height, and "Cut it out of a sheet" adds a slot
round the outside down 0.3 mm past the bottom. Zero X and Y on the front-left
corner of the part and Z on its top. Undercuts and slopes are left as steps;
there are no tabs yet, so hold the part down. Settings stay on this device.

### Render

Export → Render makes a clean picture to share: pick a material (plastics,
aluminium, steel, brass, clay), a view and a backdrop (white, grey, dark or
see-through), then Save PNG at 2400 × 1800. Choices stay on this device.

## Learning

### Skills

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

### Classroom

Palette → "Classroom" has no accounts and no server. A teacher names a class,
picks challenges and copies a class link (or saves a `.spclass` file).
Students who open it see those challenges first. Students hand in `.spcad`
files however the school already does; Mark work rebuilds each one on the
teacher's computer, checks it against a challenge and downloads the marks
as a spreadsheet.

### Tutor

The speech-bubble button (or Palette → "Ask the tutor") opens a tutor that
gives hints about the part on screen and can point at the button to press
next. It is **off until someone adds their own Claude API key**, which stays
in that browser; usage is billed to the key's Claude Console account. When
on, each question goes from the browser straight to Anthropic with a short
description of the part: feature names and sizes, errors, the active
challenge and earned skills. No files, file names or learner names are sent.
"Turn off" forgets the key and the chat.

## Anywhere, together

### Browser app

`pnpm build` puts a static site in `apps/app/dist`. Serve it from any static
host over HTTPS and browsers offer to install it. A service worker keeps every
file of the build, so after the first visit the app opens and models offline.
When a newer build is up, the app shows "New version ready" and reloads on
click. The worker only serves the site's own files; it sends nothing.

**Share links.** Export → Share link (or "Copy share link" in the palette)
copies a link that holds the whole part in the URL fragment, after the `#`.
Browsers never send the fragment to the server, so nothing is uploaded. Opening
a link puts your last session aside; "Reopen my last session" brings it back.

### On a phone

Screens under 640 px wide get a viewer: the model fills the screen (drag to
turn, pinch to zoom), and a sheet underneath shows its size, weight in PLA,
variants, the feature list and 3MF/STL/STEP export. "Open the full editor"
switches to the desktop layout.

### Co-editing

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

### Recover after a crash

Autosave keeps the open part and up to five earlier snapshots in this
browser. If the app crashed last time, it offers Recover unsaved work instead
of loading straight back, with Earlier to pick an older snapshot. Ctrl+K →
"Recover an earlier autosave" shows the list any time.

## Extending and automating

### Plugins

Palette → "Plugins" installs a plugin `.js` file into this browser. A plugin
calls `register({ name, version, description, actions })`; each action lists
its inputs (number, text or choice, with limits) and a `run(b, input)` that
builds features with the helpers on `b` (`sketch`, `rectangleSketch`, `draw.*`,
`extrude`, `cut`, `revolve`, `fillet`, `chamfer`, `hole`, `add`, `setVariable`).
See [`examples/plugins/mounting-plate.js`](../examples/plugins/mounting-plate.js).

Plugins run in a fresh worker for each call, with no network, storage or other
workers, and are stopped after five seconds. They never touch the document:
they return commands, which the app runs as one undo step. Each action also
shows in the palette, and the pin button beside it adds it to the toolbar. Sharing plugins online belongs to the hosted service,
not this repo.

### Scripting and CI

`packages/cli` is SparrowCAD without a window. It runs the same kernel as the
app, offline:

```sh
pnpm --filter @sparrowcad/cli build
node packages/cli/dist/sparrowcad.mjs info part.spcad
node packages/cli/dist/sparrowcad.mjs check part.spcad          # exit 1 if any variant fails
node packages/cli/dist/sparrowcad.mjs export part.spcad --all --format 3mf
node packages/cli/dist/sparrowcad.mjs export part.spcad --set wall=3 --out thick.stl
```

`--json` gives machine-readable output. The [Python package](../python/README.md)
wraps it: `Part("part.spcad").export("part.step", variant="Large")`.

### AI assistants (MCP)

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
