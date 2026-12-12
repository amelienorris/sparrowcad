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
  `history.jsonl`. Old schemas migrate on open.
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
  is one undo step.

## What comes next

1. Ship the native service and its Open CASCADE libraries inside the desktop installers.
2. MCP server over the command bus (`get_tree`, `add_feature`, `set_parameter`, `preview_changes`, `apply_changes`, `export`).
3. Command palette, context bar on selection, explain-on-hover, first walkthroughs.
