<p align="center"><img src="apps/app/public/sparrowcad-logo-navy.png" width="96" alt=""></p>

# SparrowCAD

A free, open source parametric CAD app that keeps the classic workflow
(feature tree, sketch, extrude, fillet) and teaches you as you go. One
modeling core runs on the desktop and in the browser, and every action is a
typed, undoable command that people, scripts and AI agents share.

> Early days. This is the MVP foundation: sketch a rectangle, extrude it,
> round its edges, edit anything in the tree, undo, save `.spcad`, and export
> STEP or STL.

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

## Layout

| Path                     | What it is                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `packages/protocol`      | The geometry service protocol: message types, validation, client. The contract between the app and any kernel. |
| `packages/core`          | Document model, command bus (undo/redo, batches, history log), rebuild engine, `.spcad` files.                 |
| `packages/geometry-wasm` | Geometry service on Open CASCADE compiled to WebAssembly. Runs in a Web Worker or Node.                        |
| `apps/app`               | The UI (React + three.js). Same code in the browser and the desktop shell.                                     |
| `apps/desktop`           | Tauri desktop shell.                                                                                           |
| `geometry-service`       | Native C++ geometry service (skeleton). Same protocol over stdio.                                              |
| `docs`                   | Architecture, protocol and hosting notes.                                                                      |

## Checks

```sh
pnpm check                 # format, typecheck, tests
cmake -S geometry-service -B geometry-service/build && cmake --build geometry-service/build && ctest --test-dir geometry-service/build
```

## License

SparrowCAD's own code is [Apache-2.0](LICENSE). It uses Open CASCADE
Technology through `occt-wasm`, which is LGPL-2.1 with the OCCT exception and
stays a separate, replaceable module. The sketch solver is FreeCAD's planegcs
through `@salusoft89/planegcs` (LGPL-2.0-or-later), also a separate WebAssembly
module. See [NOTICE](NOTICE).
