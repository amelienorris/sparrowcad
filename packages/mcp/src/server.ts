import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CommandError } from '@sparrowcad/core';
import { z } from 'zod';
import type { AgentSession, FeatureSpec } from './session.js';

export const SERVER_NAME = 'sparrowcad';

const point = z.tuple([z.number(), z.number()]).describe('[x, y] in mm on the sketch plane');
const shape = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('rectangle'),
    width: z.number(),
    height: z.number(),
    center: point.optional(),
  }),
  z.object({ kind: z.literal('circle'), radius: z.number(), center: point.optional() }),
  z.object({ kind: z.literal('point'), center: point }),
  z.object({
    kind: z.literal('slot'),
    length: z.number().describe('mm between the centres of the round ends'),
    width: z.number(),
    center: point.optional(),
    angle: z.number().optional().describe('degrees from the X axis, default 0'),
  }),
  z.object({
    kind: z.literal('path'),
    points: z.array(point).min(2).describe('lines run through these in turn'),
    closed: z.boolean().optional().describe('join the last point back to the first'),
  }),
]);
const plane = z.enum(['top', 'front', 'right']);
const direction = z.enum(['one', 'symmetric', 'reverse']);

/** Wraps a session call: results as JSON text, user-facing errors as tool errors. */
async function run(fn: () => unknown): Promise<CallToolResult> {
  try {
    const result = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (e) {
    if (e instanceof CommandError || (e instanceof Error && e.name === 'GeometryServiceError'))
      return { isError: true, content: [{ type: 'text', text: e.message }] };
    throw e;
  }
}

/** The MCP server. Every edit goes through the session's command bus. */
export function createServer(session: AgentSession, version = '0.0.0'): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version },
    {
      instructions:
        'Edits a SparrowCAD part (mm). Call get_tree first. add_feature and set_parameter only ' +
        'stage changes; call preview_changes to check them, then apply_changes to save them as ' +
        'one undo step. Fillets pick edges by the names get_tree lists.',
    },
  );

  server.registerTool(
    'get_tree',
    {
      title: 'Get feature tree',
      description:
        'The saved feature history with each feature’s settings and build status, the solid’s volume, bounding box and edge names, and any pending changes.',
      annotations: { readOnlyHint: true },
    },
    () => run(() => session.getTree()),
  );

  server.registerTool(
    'add_feature',
    {
      title: 'Add feature',
      description:
        "Stages a new feature at the end of the tree. Sketches hold rectangles, circles, slots, points and paths (lines through points) on the top, front or right plane. Extrudes and cuts need a sketch (name or id); a cut removes that outline from the body. A revolve turns a sketch round the sketch's horizontal or vertical axis (default vertical, 360°); keep the outline on one side of it. A loft joins two or more sketches (each one closed outline, usually on the same plane at different offsets) into one solid, smooth unless ruled. A sweep moves one sketch's closed outline (sketch) along another sketch's path (path), such as a circle on the front plane along a path on the top plane that starts at the origin. Fillets and chamfers take \"all\" edges or edge names from get_tree. A draft tilts the listed faces (names from get_tree) by angle degrees so the part pulls out of a mould along the plane's normal (default top, so upward); positive narrows the part that way, and each face keeps its size where it crosses the plane at offset. A thread cuts an ISO metric thread of pitch mm (default 1.25) into each listed round face: outside on a shaft, inside in a bore. A bulge curves each listed flat face (names from get_tree, no holes in it) into a smooth dome whose middle rises height mm out of the part, or dips in when negative; the face's edges stay put. A shell hollows the body with walls of the given thickness and leaves the listed faces (names from get_tree) open. A hole drills one round hole at each point of a sketch, starting at the face the sketch lies on, or at the top of the body when it lies on none (the other way with flip), through unless a depth is given, with an optional counterbore or countersink. A pattern repeats extrudes, cuts or holes (features, by name) count times in all: linear moves each copy spacing mm along direction (degrees in the sketch), circular turns copies round the sketch origin over angle degrees (360 spaces them evenly). A mirror copies extrudes, cuts or holes reflected across the sketch's vertical or horizontal axis (across, default vertical). Sheet metal turns a sketch's open path of straight lines (the side view, like an L or U) into a sheet of thickness mm (default 1.5) with bends of inside radius mm (default 1.5), width mm wide (default 40) centred on the sketch; flip puts the thickness on the other side of the lines.",
      inputSchema: {
        type: z.enum([
          'sketch',
          'extrude',
          'revolve',
          'loft',
          'sweep',
          'sheet',
          'cut',
          'fillet',
          'chamfer',
          'shell',
          'draft',
          'thread',
          'bulge',
          'hole',
          'pattern',
          'mirror',
        ]),
        name: z.string().optional().describe('Defaults to the next free name, such as Sketch 2'),
        plane: plane.optional().describe('sketch, or draft neutral plane; default top'),
        offset: z
          .number()
          .optional()
          .describe(
            'sketch or draft: mm along the plane normal, e.g. the part height to sketch on top',
          ),
        shapes: z.array(shape).optional().describe('sketch only'),
        sketch: z
          .string()
          .optional()
          .describe('extrude, revolve, cut or hole: the sketch to use; sweep: the outline'),
        path: z.string().optional().describe('sweep only: the sketch with the path'),
        diameter: z.number().optional().describe('hole only, mm'),
        features: z.array(z.string()).optional().describe('pattern only: features to repeat'),
        sketches: z
          .array(z.string())
          .optional()
          .describe('loft only: sketches to pass through, first to last'),
        ruled: z
          .boolean()
          .optional()
          .describe('loft only: straight surfaces between sketches instead of smooth'),
        across: z
          .enum(['vertical', 'horizontal'])
          .optional()
          .describe('mirror only: the sketch axis to reflect across, default vertical'),
        kind: z.enum(['linear', 'circular']).optional().describe('pattern only, default linear'),
        count: z.number().optional().describe('pattern only: how many in all, 2 to 100'),
        spacing: z.number().optional().describe('linear pattern, mm, default 20'),
        flip: z
          .boolean()
          .optional()
          .describe('hole: drill from the back of the sketch; sheet: thickness on the other side'),
        counterbore: z
          .object({ diameter: z.number(), depth: z.number() })
          .optional()
          .describe('hole only: a wider recess at the top, mm'),
        countersink: z
          .object({ diameter: z.number(), angle: z.number() })
          .optional()
          .describe('hole only: a cone at the top, mm across and degrees'),
        angle: z
          .number()
          .optional()
          .describe('revolve or circular pattern, degrees, default 360; draft: degrees, default 3'),
        axis: z
          .enum(['horizontal', 'vertical'])
          .optional()
          .describe('revolve only, default vertical'),
        depth: z.number().optional().describe('extrude or cut, mm; hole: omit to go through'),
        direction: z
          .union([direction, z.number()])
          .optional()
          .describe(
            'extrude or cut: one, symmetric or reverse (default one); linear pattern: degrees from the sketch horizontal (default 0)',
          ),
        radius: z.number().optional().describe('fillet, or sheet bend radius, mm'),
        distance: z.number().optional().describe('chamfer only, mm'),
        thickness: z.number().optional().describe('shell or sheet, mm'),
        width: z.number().optional().describe('sheet only, mm'),
        faces: z
          .array(z.string())
          .optional()
          .describe(
            'shell: faces to leave open; draft: faces to tilt; thread: round faces; bulge: flat faces',
          ),
        pitch: z.number().optional().describe('thread only, mm per turn, default 1.25'),
        leadIn: z
          .boolean()
          .optional()
          .describe('thread only: chamfer each open end so the thread starts easily'),
        height: z
          .number()
          .optional()
          .describe('bulge only, mm out at the middle of each face; negative dips in'),
        edges: z
          .union([z.literal('all'), z.array(z.string())])
          .optional()
          .describe('fillet or chamfer, default all'),
      },
    },
    (args) =>
      run(() => {
        const need = <T>(v: T | undefined, what: string): T => {
          if (v === undefined)
            throw new CommandError(
              `${args.type === 'extrude' ? 'An' : 'A'} ${args.type} needs ${what}.`,
            );
          return v;
        };
        let spec: FeatureSpec;
        if (args.type === 'sketch')
          spec = {
            type: 'sketch',
            name: args.name,
            plane: args.plane,
            offset: args.offset,
            shapes: need(args.shapes, 'shapes'),
          };
        else if (args.type === 'extrude' || args.type === 'cut')
          spec = {
            type: args.type,
            name: args.name,
            sketch: need(args.sketch, 'a sketch'),
            depth: need(args.depth, 'a depth'),
            direction: (() => {
              if (typeof args.direction === 'number')
                throw new CommandError('direction is one, symmetric or reverse.');
              return args.direction;
            })(),
          };
        else if (args.type === 'revolve')
          spec = {
            type: 'revolve',
            name: args.name,
            sketch: need(args.sketch, 'a sketch'),
            angle: args.angle,
            axis: args.axis,
          };
        else if (args.type === 'loft')
          spec = {
            type: 'loft',
            name: args.name,
            sketches: need(args.sketches, 'at least two sketches'),
            ruled: args.ruled,
          };
        else if (args.type === 'sweep')
          spec = {
            type: 'sweep',
            name: args.name,
            sketch: need(args.sketch, 'a sketch with the outline'),
            path: need(args.path, 'a sketch with the path'),
          };
        else if (args.type === 'sheet')
          spec = {
            type: 'sheet',
            name: args.name,
            sketch: need(args.sketch, 'a sketch with the side view'),
            thickness: args.thickness,
            radius: args.radius,
            width: args.width,
            flip: args.flip,
          };
        else if (args.type === 'mirror')
          spec = {
            type: 'mirror',
            name: args.name,
            features: need(args.features, 'features to mirror'),
            across: args.across,
          };
        else if (args.type === 'pattern')
          spec = {
            type: 'pattern',
            name: args.name,
            features: need(args.features, 'features to repeat'),
            kind: args.kind,
            count: need(args.count, 'a count'),
            spacing: args.spacing,
            direction: typeof args.direction === 'number' ? args.direction : undefined,
            angle: args.angle,
          };
        else if (args.type === 'hole')
          spec = {
            type: 'hole',
            name: args.name,
            sketch: need(args.sketch, 'a sketch'),
            diameter: need(args.diameter, 'a diameter'),
            depth: args.depth,
            flip: args.flip,
            counterbore: args.counterbore,
            countersink: args.countersink,
          };
        else if (args.type === 'bulge')
          spec = {
            type: 'bulge',
            name: args.name,
            height: need(args.height, 'a height'),
            faces: need(args.faces, 'flat faces to bulge'),
          };
        else if (args.type === 'thread')
          spec = {
            type: 'thread',
            name: args.name,
            pitch: args.pitch,
            faces: need(args.faces, 'round faces to thread'),
            leadIn: args.leadIn,
          };
        else if (args.type === 'draft')
          spec = {
            type: 'draft',
            name: args.name,
            angle: args.angle ?? 3,
            faces: need(args.faces, 'faces to tilt'),
            plane: args.plane,
            offset: args.offset,
          };
        else if (args.type === 'shell')
          spec = {
            type: 'shell',
            name: args.name,
            thickness: need(args.thickness, 'a thickness'),
            faces: need(args.faces, 'faces to leave open'),
          };
        else if (args.type === 'chamfer')
          spec = {
            type: 'chamfer',
            name: args.name,
            distance: need(args.distance, 'a distance'),
            edges: args.edges,
          };
        else
          spec = {
            type: 'fillet',
            name: args.name,
            radius: need(args.radius, 'a radius'),
            edges: args.edges,
          };
        return session.addFeature(spec);
      }),
  );

  server.registerTool(
    'set_parameter',
    {
      title: 'Set parameter',
      description:
        'Stages a change to one setting of a feature. Sketch: name, suppressed, plane, offset. Extrude and cut: name, suppressed, depth, direction. Revolve: name, suppressed, angle, axis. Loft: name, suppressed, sketches, ruled. Fillet: name, suppressed, radius, edges. Chamfer: name, suppressed, distance, edges. Shell: name, suppressed, thickness, faces. Hole: name, suppressed, kind (simple, counterbore, countersink), diameter, depth, through, flip, counterboreDiameter, counterboreDepth, countersinkDiameter, countersinkAngle. Pattern: name, suppressed, features, kind, count, spacing, direction, angle. Mirror: name, suppressed, features, across. Number settings also take an expression over the part variables as a string, such as "wall * 2".',
      inputSchema: {
        feature: z.string().describe('Feature name or id'),
        parameter: z.string(),
        value: z.union([z.number(), z.string(), z.boolean(), z.array(z.string())]),
      },
    },
    ({ feature, parameter, value }) => run(() => session.setParameter(feature, parameter, value)),
  );

  server.registerTool(
    'set_variable',
    {
      title: 'Set variable',
      description:
        'Stages adding or changing a named value for the part, such as wall = 2 or width = "inner + 2 * wall". Any number setting can then follow it: pass an expression string as the value to set_parameter, for example depth "wall * 3". A number passed later unlinks the setting. Value null deletes the variable once nothing uses it. Expressions use + - * / ^, parentheses, pi, and sqrt abs round floor ceil min max sin cos tan (degrees).',
      inputSchema: {
        name: z.string().describe('Letters, digits and _, starting with a letter'),
        value: z.union([z.number(), z.string(), z.null()]),
      },
    },
    ({ name, value }) => run(() => session.setVariable(name, value)),
  );

  server.registerTool(
    'move_feature',
    {
      title: 'Move feature',
      description:
        'Stages moving a feature in the tree: directly above or below another feature, or to the top or bottom. A feature must stay below the sketch it uses, the features it repeats, and the features its picked edges or faces came from.',
      inputSchema: {
        feature: z.string().describe('Feature name or id'),
        above: z.string().optional().describe('Put it directly above this feature'),
        below: z.string().optional().describe('Put it directly below this feature'),
        to: z.enum(['top', 'bottom']).optional(),
      },
    },
    ({ feature, above, below, to }) =>
      run(() => session.moveFeature(feature, { above, below, to })),
  );

  server.registerTool(
    'preview_changes',
    {
      title: 'Preview changes',
      description:
        'Rebuilds the part with the pending changes without saving. Shows the solid before and after, and any feature that fails with the reason.',
      annotations: { readOnlyHint: true },
    },
    () => run(() => session.previewChanges()),
  );

  server.registerTool(
    'apply_changes',
    {
      title: 'Apply changes',
      description:
        'Applies every pending change as one undo step, marked as an assistant edit, and saves the file.',
      inputSchema: { label: z.string().optional().describe('Shown in the undo history') },
    },
    ({ label }) => run(() => session.applyChanges(label)),
  );

  server.registerTool(
    'discard_changes',
    { title: 'Discard changes', description: 'Drops every pending change.' },
    () => run(() => session.discardChanges()),
  );

  server.registerTool(
    'undo',
    {
      title: 'Undo',
      description: 'Undoes the last applied step and saves the file.',
      annotations: { destructiveHint: true },
    },
    () => run(() => session.undo()),
  );

  server.registerTool(
    'export',
    {
      title: 'Export',
      description:
        'Writes the saved part as STEP, STL or 3MF next to the .spcad file. Pending changes are not included.',
      inputSchema: {
        format: z.enum(['step', 'stl', '3mf']),
        file: z.string().optional().describe('File name only; defaults to the document name'),
      },
    },
    ({ format, file }) => run(() => session.export(format, file)),
  );

  return server;
}
