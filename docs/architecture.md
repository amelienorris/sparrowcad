# Architecture

```
 apps/app (React UI, three.js viewport)          ← same code in browser and desktop
        │ Commands
        ▼
 packages/core  CommandBus ─► SparrowDocument ─► Rebuilder
                (undo, batches,  (feature history,   (cache by input hash,
                 history log)     source of truth)    friendly errors)
        │ GeometryClient (packages/protocol)
        ▼
 Transport ── Web Worker ─► packages/geometry-wasm (OCCT as WebAssembly)   today
           └─ stdio ──────► geometry-service (native C++, same protocol)
```

## Decisions in this foundation

- **Path from E to A** in the plan: the app ships on Open CASCADE compiled to
  WebAssembly (`occt-wasm`) behind the protocol. The native C++ service in
  `geometry-service/` speaks the same protocol, implements every op on the
  system's Open CASCADE (linked dynamically) and passes the same conformance
  suite, including identical generated names. The desktop shell starts it as a
  child process and relays its lines to the UI (`geometry_start`,
  `geometry_send`); the UI checks it with hello and falls back to WebAssembly
  when it is missing or built without Open CASCADE. Nothing above the transport
  changes.
- **Shapes stay in the service.** The app holds opaque `ShapeId`s; only meshes,
  measurements and exported files cross the boundary. A kernel crash never takes
  down the UI.
- **Commands.** Every edit is a plain JSON `Command` with an inverse. A batch is
  one undo step and is all-or-nothing. `CommandBus.preview()` applies a batch to
  a copy, which is what agent previews will use. Sources (`user`, `agent`,
  `script`) are recorded so agent edits can be reviewed.
- **Rebuild.** Features run in order up to the rollback bar. Each output is
  cached by a key made from its inputs and everything upstream, so undo, redo,
  suppress and rollback reuse shapes. A failed feature stops the chain, the last
  good body stays visible, and the error carries a hint and, where possible, a
  one-click fix.
- **Files.** `.spcad` is a zip with `manifest.json`, `document.json` and
  `history.jsonl`. Old schemas migrate on open. In the app, autosave keeps
  the latest document plus up to five snapshots a minute or more apart in
  IndexedDB (`apps/app/src/recovery.ts`). Each tab keeps a heartbeat mark
  while open; a mark left stale means the last session crashed, so its
  snapshots are offered instead of reopened.
- **Edges.** Features never store raw edge or face indices. The geometry
  service names faces from the sketch curves and features that made them and
  carries the names through booleans and fillets with OCCT's history. Edges are
  named by their two faces. A fillet stores the names it was given, so it
  survives dimension changes, new holes, other bodies joining on and changes of
  depth. When an edge really is gone, the fillet says how many and offers to
  skip them. `packages/core/src/naming.test.ts` is the edit-then-rebuild suite
  that holds this in place.
- **Sketches.** A sketch stores points, lines, circles, arcs and constraints,
  never solved geometry alone. `planegcs` (FreeCAD's solver as WebAssembly)
  solves in the app, about 0.1 ms per solve, and reports degrees of freedom,
  conflicting and redundant constraints. Each point is probed to color it
  free or fixed. `sketchRegions` walks closed chains, nests holes by
  containment and sends `region` profiles to extrude. Construction geometry is
  ignored. All edits go through one `sketch.set` command, so each solved edit
  is one undo step. A dimension marked `driven` is left out of the solve and
  its value is rewritten with the measured size after each solve, so it
  reports without constraining; a dimension that would over-define the
  sketch is added as driven.

- **Headless.** `packages/cli` reads a `.spcad`, applies a variant and any
  `--set` overrides as commands (`switchVariant`, `variable.set`, `settle`)
  on a `CommandBus.preview`, rebuilds with the same `Rebuilder` and kernel as
  the app, and never writes the document. `python/` wraps it via subprocess
  and `--json`, so there is one geometry path.
- **Co-editing.** Off unless someone starts or joins a session. `packages/relay`
  is a dependency-free WebSocket relay that a school or club runs itself: it
  orders steps (command lists) per room and keeps the latest snapshot and the
  steps since in memory, forgetting a room once it is empty. Every client
  applies the same steps in relay order to the same snapshot
  (`CoeditSession` in core), so all agree; a person's own steps show on top
  until echoed and are replayed when someone else's land first. Undo stays
  per person and goes out as ordinary steps.
- **Assistants.** `packages/mcp` is a stdio MCP server bound to one `.spcad`
  file. `add_feature` and `set_parameter` check each change against the
  document and stage it; `preview_changes` rebuilds the staged copy
  (`CommandBus.preview`); `apply_changes` runs the batch as one undo step with
  source `agent` and saves atomically. Edges are picked by generated name, as
  everywhere else. The server rereads the file when it changes on disk, so
  edits saved in the app are never overwritten. Exports land only next to the
  file.

- **Measure.** `distance` and `thickness` are protocol ops, so numbers are
  exact on both services (`BRepExtrema_DistShapeShape` and a ray into the
  material). Picks name faces and edges by generated name and corners by
  position; in screen space a corner within 9 px or an edge within 6 px beats
  the face behind it (`apps/app/src/measure.ts`). The dimension line is drawn
  between the closest points of the picks' mesh pieces. Pinned measurements
  are re-measured after each rebuild and live only in the session.
  The same screen-space picker serves the rest of the viewport: edge picking
  takes the nearest visible edge within 10 px, and outside picking a click
  near an edge selects it (the context bar offers Fillet and Chamfer for it)
  while a click on a face selects the feature that made it.

- **Tree folders.** `part.folders` lists folders and a feature's `folder`
  names the one it sits in (`folder.set`, `feature.folder`). History order
  never changes for a folder: the tree shows each unbroken run of a folder's
  features under its header (`apps/app/src/tree.ts`), so a move can split a
  folder in two. Open and closed folders, the find box and assembly sorting
  are view choices and stay out of the file.

- **Comments.** `part.comments` holds notes pinned to a feature, and
  optionally to one of its faces by generated name, so the pin follows the
  face through edits. One command, `comment.set`, adds, edits, resolves and
  deletes. They travel in the `.spcad` and nowhere else; the signing name
  is a device preference.

- **Command palette.** Ctrl/Cmd+K opens a finder over every workspace action
  (`apps/app/src/palette.ts`). Actions carry plain-word keywords ("round
  edges" finds Fillet), stay listed when they can't run with the reason why,
  and each has a stable id used as `palette.item.<id>` for lessons.

- **Tutor.** `apps/app/src/tutor/` turns the document, rebuild status and
  challenge into a short text description (`describeScene`) and asks Claude
  with the learner's own key, from the browser. It only reads: replies are
  text, plus `[[show:id|label]]` pointers to a fixed list of `data-ui-id`s.
  Nothing is sent until a key is added.
- **Plugins.** Plugin code (`apps/app/src/plugins/`) runs in a worker that
  is created per call, loses network, storage and messaging globals before
  the plugin loads, and is ended after the call or five seconds. A plugin
  builds on a copy of the document and returns commands; the app runs them
  through the bus as one undo step with source `script`.
  Actions pinned to the toolbar are a device preference (`prefs.pinned`,
  `"<plugin>:<action>"`); pins for a missing plugin are skipped, not deleted.
- **Drawings.** Views are projected fresh each time; only the setup (sheet size, variant and section) is kept, in `doc.drawing`, through `drawing.set`. It is
  saved on the first export or any change, and the viewport then shows a
  one-click Drawing button by the view controls.
- **Branches.** `doc.branches` lists other versions of the part's history.
  The active one is `doc.part` as always; the others keep theirs, and each
  remembers the history it started from. One command, `branches.set`, swaps
  part and list together, so switching, making, merging and deleting are all
  one undo step. `mergeParts` (`packages/core/src/branches.ts`) merges by
  feature id against that start: one-sided changes are taken, two-sided ones
  keep the active side and are reported.
- **Assemblies.** A document with an `assembly` holds components (its own
  copy of each part it uses, so the file opens the same anywhere), instances
  (a component at a placement: position plus a unit quaternion) and mates.
  Mates name a face on each of two instances by generated name. Like geometry,
  solved positions are a cache: `solveMates` (`packages/core/src/assembly.ts`)
  reads each face's plane or cylinder axis from its tessellation
  (`faceFrame`), then moves instances to fixed ones, the instance further from
  a fixed part moving each time, until every mate holds. Mates still out after
  that are reported as conflicts. Planar, concentric and fasten mates exist
  today. Exploded views are a 0 to 1 amount saved with the assembly.

- **Split for printing.** `suggestSplits` (`packages/core/src/split.ts`) fills
  the body with cubes and scores every layer boundary along X, Y and Z as a
  place to cut: stress there from the last strength check (`cellStress`), a
  small joint, or a step in the shape nearby. For each way the part can sit
  on the bed it finds the fewest pieces per axis and picks the cheapest cuts
  by dynamic programming, then places up to two pegs per joint where there is
  solid all round. `cutPieces` makes the pieces with existing ops (boxes,
  `cut`, `fuse`), so no protocol change; the app saves them as one 3MF with a
  build transform per piece. Printers are kept on the device and nothing is
  stored in the document: geometry is a cache, and so are the pieces.

- **Hardware.** `packages/core/src/hardware.ts` builds ISO metric hex bolts,
  socket head screws, nuts and washers (M3 to M16) from size tables as
  ordinary feature histories, so they rebuild, mate and export like any
  part. Threads are left plain. The component keeps its `hardware` spec for
  parts lists, and a second bolt of the same size reuses the component.
  `insertHardware` returns one batch: the instance, a concentric mate on the
  picked hole or shaft and, if picked, a planar mate seating it.

- **Can I make this?** `checkMakeable` (`packages/core/src/makeable.ts`)
  reads the built mesh only. For printing it casts rays inward from each
  face through a uniform grid to find thin walls, sums downward-facing area
  past the overhang angle (off the bed), and finds small round holes from
  vertex normals. For CNC (cutting from the top, as in the CNC panel) it
  finds concave vertical creases, holes and inside rounds smaller than the
  cutter, and holes deeper than a set multiple of their width. Findings are
  grouped by the feature whose generated names made the faces; a wall or
  corner between two features belongs to the later one.
- **Part properties.** `part.properties` holds a part number, description
  and material, set with one command (`properties.set`) on the document's
  part or an assembly component, so a batch edit across an assembly is one
  undo step. `partsList` fills the drawing's parts list and `bomCsv` the
  CSV; hardware describes itself. A known material sets the weight shown.

- **Render.** `apps/app/src/render.ts` draws one still of the body with
  three.js in its own short-lived WebGL context: physical materials, a
  room environment for reflections and fill, one key light with a soft
  shadow on a shadow-catcher floor, and a gradient or clear backdrop.
  Settings are kept on the device, never in the file.

- **Fix my assembly.** `fixAssembly` (`packages/core/src/fixassembly.ts`)
  takes each mate that doesn't hold and says why: a face an edit removed
  or renamed, faces that no longer suit the mate type, or mates that pull
  against each other. Repairs (another face of the same feature and role,
  a better-suited mate type, flip, parallel only, freeing a fixed part) are
  each run on a `CommandBus.preview` and solved; one is offered only if the
  mate then holds and no mate that held breaks. Delete is the fallback.

- **Sections and thread callouts.** `drawingViews` can turn the front or
  right view into SECTION A-A: the service cuts the near side away with an
  extruded box (`sectionShape`), the cut shape is projected without hidden
  lines, and `sectionOutline` intersects the body's mesh with the plane for
  45° hatching. The cutting plane is drawn on the top view. `threadCallouts`
  reads each thread feature's crest face from the mesh (`roundFaces`) and
  names it ISO style, M8×1.25 - 6g on a shaft, M6×1 - 6H in a bore (the bore's
  face is the minor diameter). A leader points at it in the view that sees
  it end on, else side on.

- **STEP import.** An `import` feature keeps the STEP file's text in the part,
  so history stays the source of truth and the part rebuilds anywhere. The
  `import` protocol op (both services) reads the file's solids, turns the
  chosen axis up, and names faces `<feature>/face:<n>` in file order; later
  features pick faces and edges by those names like any other. The cache key
  hashes the text instead of holding it. The assistant sees the file name and
  Up, never the file.

- **DXF into a sketch.** `importDxf` (`packages/core/src/sketch/dxf.ts`)
  reads ASCII DXF lines, arcs, circles, polylines with bulges, splines and
  ellipses, scaled to mm by `$INSUNITS`. Straight pieces are chained end to
  end (stopping at branches and arc ends) and each run is fitted back into
  lines, arcs, or one circle within a tolerance of 0.02% of the drawing
  size, so tessellated curves come in as curves that take dimensions. Points
  that meet are shared. Import runs only on the device.

## What comes next

1. Context bar on selection, explain-on-hover, first walkthroughs.
2. Live link between the MCP server and a running app, so assistant previews show in the viewport for a person to accept.
