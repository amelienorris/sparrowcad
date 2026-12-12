# Geometry service protocol

Source of truth: [`packages/protocol/src/messages.ts`](../packages/protocol/src/messages.ts).
Current version: **1**.

Every request travels in an envelope `{ v, id, req }` and gets exactly one
response `{ v, id, ok: true, result }` or `{ v, id, ok: false, error: { code, message } }`.

| Op           | Request                                    | Result                                        |
| ------------ | ------------------------------------------ | --------------------------------------------- |
| `hello`      | `clientVersion`                            | `protocolVersion`, `service`, `kernel`, `ops` |
| `extrude`    | `profile` on a plane, `depth`, `direction` | `shape`                                       |
| `fuse`       | `shapes` (2 or more)                       | `shape`                                       |
| `fillet`     | `shape`, `radius`, `edges` selector        | `shape`                                       |
| `tessellate` | `shape`, optional `tolerance`              | `positions`, `normals`, `indices`, `edges`    |
| `measure`    | `shape`                                    | `volume` (mm³), `bbox` (mm)                   |
| `export`     | `shape`, `format` (`step`, `stl`)          | `data` bytes, `mimeType`                      |
| `release`    | `shapes`                                   | `released` count                              |

Error codes: `BAD_REQUEST`, `VERSION_MISMATCH`, `NOT_FOUND`, `UNSUPPORTED`,
`CONSTRUCTION_FAILED`, `INTERNAL`.

## Profiles

`extrude` takes one of two profile kinds:

- `polygon`: `points` on a plane, closed automatically.
- `region`: an `outer` loop plus `holes`. A loop is either `segments` (lines
  `{from, to}` and three-point arcs `{from, mid, to}`, joined end to start) or a
  full `circle {center, radius}`.

Both are additive in version 1. The native service answers `UNSUPPORTED` until
extrude is ported.

## Generated names

Faces and edges are never referred to by index. The service names every face
from the operation that made it, and carries the name through later operations
using OCCT's shape history:

| Face                        | Name                                       |
| --------------------------- | ------------------------------------------ |
| Side swept from a curve     | `<name>/side:<tag>`                        |
| Cap at the sketch plane     | `<name>/start:<first tag>`                 |
| Far cap                     | `<name>/end:<first tag>`                   |
| Round made from an edge     | `<name>/round:<edge>`                      |
| Anything else made by an op | `<name>/face`, `<name>/corner`, `fuse/new` |

`<name>` is the request's `name` (the app passes the feature id), `<tag>` is
the profile segment's `tag` (the sketch curve id) and `<first tag>` is the
smallest tag of the outer loop. A face that is modified keeps its name; where
two inputs merge into one face, the first input's name wins.

An edge is named by its two faces, sorted and joined with `|`
(`e1/end:b|e1/side:r`). An edge on one face only is `<face>|seam`. Inside a
round's face name, `|` becomes `&`. When several pieces share a name, they get
`#1`, `#2`, … in order of position (x, then y, then z).

`{ kind: 'names' }` selectors match an edge by exact name, or every piece of it
when a later change split it (names compared without `#n`). Names that match
nothing fail with `NOT_FOUND` and the message `missing edges: <names>`.

## Transports

- **Web Worker** (browser and, for now, desktop): structured clone; mesh and
  export buffers are transferred, not copied.
- **stdio** (native service): one JSON envelope per line. Binary fields will be
  base64 in JSON at first. MessagePack is the planned upgrade once meshes cross
  this transport; the envelope shape does not change.

## Changing the protocol

1. Edit `messages.ts` and `validate.ts`; bump `PROTOCOL_VERSION` if old clients would break.
2. Implement in `packages/geometry-wasm` and `geometry-service` (or answer `UNSUPPORTED`).
3. Add tests on both sides.
