# Geometry service protocol

Source of truth: [`packages/protocol/src/messages.ts`](../packages/protocol/src/messages.ts).
Current version: **1**.

Every request travels in an envelope `{ v, id, req }` and gets exactly one
response `{ v, id, ok: true, result }` or `{ v, id, ok: false, error: { code, message } }`.

| Op           | Request                                           | Result                                             |
| ------------ | ------------------------------------------------- | -------------------------------------------------- |
| `hello`      | `clientVersion`                                   | `protocolVersion`, `service`, `kernel`, `ops`      |
| `extrude`    | `profile` on a plane, `depth`, `direction`        | `shape`                                            |
| `revolve`    | `profile`, `axis` in the plane, `angle` °         | `shape`                                            |
| `loft`       | `profiles` (2 or more, no holes), `ruled`         | `shape`                                            |
| `sweep`      | `profile`, `path` on a plane                      | `shape`                                            |
| `fuse`       | `shapes` (2 or more)                              | `shape`                                            |
| `cut`        | `shape`, `tools` (1 or more)                      | `shape`                                            |
| `fillet`     | `shape`, `radius`, `edges` selector               | `shape`                                            |
| `shell`      | `shape`, `thickness`, `faces` to open             | `shape`                                            |
| `draft`      | `shape`, `faces`, `angle` °, `plane`, `offset`    | `shape`                                            |
| `offset`     | `shape`, `faces`, `distance`                      | `shape` (same face names)                          |
| `defeature`  | `shape`, `faces`                                  | `shape` (the rest keep their names)                |
| `align`      | `shape`, `face`, `to`, `reference`                | `shape` (same face names)                          |
| `thread`     | `shape`, `face` (round), `pitch`, `leadIn`?       | `shape`                                            |
| `bulge`      | `shape`, `face` (flat, no holes), `height`        | `shape`                                            |
| `chamfer`    | `shape`, `distance`, `edges` selector             | `shape`                                            |
| `hole`       | `shape`, `plane`, `start`, `centers`, `hole`      | `shape`                                            |
| `import`     | `format` (`step`), `data` (file text), `up`?      | `shape`                                            |
| `compose`    | `parts`: `shape`, `position`, `rotation`          | `shape` (a compound)                               |
| `move`       | `shape`, `position`, `rotation`                   | `shape` (same face names)                          |
| `reflect`    | `shape`, `plane`                                  | `shape` (same face names)                          |
| `project`    | `shape`, `toward`, `right`                        | `visible`, `hidden` 2D segments                    |
| `tessellate` | `shape`, optional `tolerance`                     | `positions`, `normals`, `indices`, `edges`         |
| `measure`    | `shape`                                           | `volume` (mm³), `bbox` (mm), `solids`, `thinEdges` |
| `distance`   | `shape`, `a`, `b`: each a `face`, `edge`, `point` | `distance` (mm), `angle` ° if flat/straight        |
| `thickness`  | `shape`, `face`, `at` (a point on the face)       | `thickness` (mm) or null, `exit` point             |
| `export`     | `shape`, `format` (`step`, `stl`)                 | `data` bytes, `mimeType`                           |
| `release`    | `shapes`                                          | `released` count                                   |

Error codes: `BAD_REQUEST`, `VERSION_MISMATCH`, `NOT_FOUND`, `UNSUPPORTED`,
`CONSTRUCTION_FAILED`, `INTERNAL`.

## Profiles

`extrude` takes one of two profile kinds:

- `polygon`: `points` on a plane, closed automatically.
- `region`: an `outer` loop plus `holes`. A loop is either `segments` (lines
  `{from, to}` and three-point arcs `{from, mid, to}`, joined end to start) or a
  full `circle {center, radius}`.

Both take an optional `offset`: mm along the plane normal, so a profile can
sit above the origin (a sketch on top of a part). Both are additive in version 1. `revolve` takes the same profiles and turns them
round `axis` (`origin` and `direction` in plane coordinates) by `angle` degrees;
a full turn has no start or end caps. `loft` joins two or more profiles, in
order, into one solid; each must be a single outline with no holes. Its sides
are named after the first profile's curves, its caps `start` (first profile)
and `end` (last). `ruled` uses straight surfaces between neighbours. `sweep` moves a profile
along a `path` (`plane`, optional `offset`, and `segments` joined head to tail,
open or closed), keeping it at the same angle to the path, with square corners
where the path turns. Sides are named `side:<profile tag>.<path tag>`, caps
`start` and `end` after the profile's first tag. To remove material, extrude the profile as a
tool and pass it to `cut`.

## Draft

`offset` moves the named faces along their normals by `distance` mm, out of
the material when positive. Faces tangent to a named face move with it, so a
round stays tangent; a bore grows or shrinks about its axis.

`defeature` takes the named faces out and closes the gap by extending the
faces around them, so rounds, chamfers, holes and bosses disappear. The faces
that are left keep their names.

`align` lines `face` up with `reference`: another face (`{ face }`), a
plane normal (`{ normal }`) or an axis (`{ axis: { origin, direction } }`).
`parallel` and `perpendicular` turn a flat face about a line through its
middle. `concentric` slides a round face across, together with the faces
around it on the same axis (a hole's bottom or a boss's top), until the axes
meet; the axes must already point the same way. A face already lined up comes
back unchanged.

`draft` tilts the named faces by `angle` degrees so the part pulls out of a
mould along the normal of `plane`. Each face keeps its section where it
crosses the plane moved `offset` mm along its normal (the neutral plane). A
positive angle takes material off on the normal's side, so the part narrows
that way; a negative one widens it. Drafted faces keep their names.

## Threads

`thread` cuts a right-handed ISO metric thread of `pitch` mm into a round
face along its whole length: outside on a shaft (the face is the major
diameter), inside in a bore (the face is the minor diameter). Whatever crest
is left keeps the face's name; new faces are `<name>/root`,
`<name>/flank:lower` and `<name>/flank:upper`.

With `leadIn`, each open end gets a 45° chamfer as deep as the thread,
named `<name>/lead`: a shaft's tip, or a bore's mouth. An end is open when
the flat face across it stays inside the shaft's circle, or reaches outside
the bore's. Ends that meet anything else (a shoulder, a blind hole's floor)
are left alone.

## Bulges

`bulge` swaps a flat face with no holes for a smooth surface through the same
edges, passing `height` mm out along the face's outward normal at its middle
(negative dips in). Edges stay put, so neighbouring faces keep their shape and
names; the new face is `<name>/top`.

## Drawings

`compose` copies shapes into one compound, each moved by a position and a unit
quaternion (x y z w), so an assembly can be drawn or exported as one shape.
Face names carry over behind each part's optional `prefix`.

`move` is one moved copy of a shape, turned round the origin by `rotation`
then shifted by `position`. Its faces keep their names, so a pattern round
an axis can turn the part, add a feature as usual and turn it back.

`reflect` is the opposite-hand copy of a shape, across a standard plane
through the origin. Its faces keep their names.

`project` is hidden-line removal for drawings. `toward` points from the model
to the viewer and `right` is the view's x axis; y is `toward` × `right`. The
result is flat segments, four numbers each (x1 y1 x2 y2, mm): `visible` and
`hidden` (for dashed lines). Tangent edges are left out. Hidden lines can lie
under visible ones; the drawing drops those.

## Import

`import` reads a STEP file's text into a shape: its solids, as one compound
when there are several. Faces are named `<name>/face:<n>`, n from 1 in the
file's own order, so names hold as long as the file does. `up` (`X`, `Y` or
`Z`, default `Z`) is the file's axis that should point up: Y turns a quarter
about X, X a quarter about -Y. Lengths come in as mm. A file that won't read,
or has no solids, is `BAD_REQUEST`.

## Holes

`hole` drills one round hole per entry in `centers` (`at` in plane coordinates,
plus a `tag`), square to `plane`. Each starts `start` mm along the plane normal
and runs against the normal, or with it when `flip` is true. `hole` holds
`diameter`, `depth` and at most one of `counterbore {diameter, depth}` or
`countersink {diameter, angle}`. Both services turn the same half cross-section
(`holeOutline` in `packages/protocol/src/holes.ts`) round each hole's axis and
cut it from the shape. The drill reaches `HOLE_LEAD` (1 mm) back past the start
so the entry is clean. Hole faces are named `<name>/side:<part>.<tag>`, where
part is `bore`, `bottom`, `cbore`, `seat` or `csink`.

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
| Bevel made from an edge     | `<name>/bevel:<edge>`                      |
| Inside wall of a shell      | `<name>/inner:<face>`                      |
| Wall or floor left by a cut | the cutting tool's own face name           |
| Anything else made by an op | `<name>/face`, `<name>/corner`, `fuse/new` |

`<name>` is the request's `name` (the app passes the feature id), `<tag>` is
the profile segment's `tag` (the sketch curve id) and `<first tag>` is the
smallest tag of the outer loop. A face that is modified keeps its name; where
two inputs merge into one face, the first input's name wins.

An edge is named by its two faces, sorted and joined with `|`
(`e1/end:b|e1/side:r`). An edge on one face only is `<face>|seam`. Inside a
round's face name, `|` becomes `&`. When several pieces share a name, they get
`#1`, `#2`, … in order of position (x, then y, then z), passing over numbers
already in use. Bodies put side by side by `compose` are numbered the same way.

`{ kind: 'names' }` selectors match an edge by exact name, or every piece of it
when a later change split it (names compared without `#n`). Names that match
nothing fail with `NOT_FOUND` and the message `missing edges: <names>`.

## Transports

- **Web Worker** (browser and, for now, desktop): structured clone; mesh and
  export buffers are transferred, not copied.
- **stdio** (native service): one JSON envelope per line on stdin and stdout;
  logs go to stderr. Binary fields are sent as
  `{ "$bytes": "<base64>", "type": "f32" | "u32" | "u8" }` (little-endian) and
  turned back into typed arrays by `@sparrowcad/protocol/stdio`. MessagePack is
  the planned upgrade if meshes get large; the envelope shape does not change.

Both services run the same conformance suite
(`packages/geometry-wasm/src/conformance.ts`), and a cross-check makes sure
they give identical face and edge names for the same requests.

## Changing the protocol

1. Edit `messages.ts` and `validate.ts`; bump `PROTOCOL_VERSION` if old clients would break.
2. Implement in `packages/geometry-wasm` and `geometry-service` (or answer `UNSUPPORTED`).
3. Add tests on both sides.
