import { beforeAll, describe, expect, it } from 'vitest';
import {
  CommandBus,
  CommandError,
  SketchSolver,
  createDocument,
  evaluateExpression,
  evaluateVariables,
  expressionNames,
  extrude,
  hole,
  readSpcad,
  rectangleSketch,
  settle,
  writeSpcad,
  type Command,
  type SketchFeature,
} from './index.js';
import { applyCommand } from './commands.js';

let solver: SketchSolver;
beforeAll(async () => {
  solver = await SketchSolver.create();
});

/** Executes commands plus whatever settle() says they need, as one step. */
function run(bus: CommandBus, cmds: Command[]) {
  let doc = bus.doc;
  for (const c of cmds) doc = applyCommand(doc, c).doc;
  return bus.execute([...cmds, ...settle(doc, solver)]);
}

function part() {
  const bus = new CommandBus(createDocument());
  const sketch = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: sketch });
  const ex = extrude(bus.doc, sketch, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, sketch, ex };
}

describe('expressions', () => {
  it('works out arithmetic, functions in degrees and other variables', () => {
    const r = evaluateVariables([
      { name: 'wall', expr: '2' },
      { name: 'width', expr: 'inner + 2 * wall' },
      { name: 'inner', expr: '(30 - 4) / 2 ^ 1' },
      { name: 'h', expr: 'round(sqrt(2) * 10) + cos(60) * 2 + max(1, -3)' },
    ]);
    expect(r.error).toBeNull();
    expect(r.values!.get('width')).toBe(17);
    expect(r.values!.get('h')).toBeCloseTo(14 + 1 + 1, 9);
    expect(expressionNames('a * pi + sin(b)')).toEqual(['a', 'b']);
  });

  it('names the problem', () => {
    const bad = (expr: string) => evaluateVariables([{ name: 'x', expr }]).error;
    expect(bad('1 +')).toMatch(/ends too soon/);
    expect(bad('y * 2')).toMatch(/no variable called y/);
    expect(bad('x + 1')).toMatch(/depends on itself/);
    expect(bad('2 / 0')).toMatch(/Division by zero/);
    expect(bad('foo(2)')).toMatch(/no function called foo/);
    expect(bad('3 4')).toMatch(/can't be used here/);
  });
});

describe('variables', () => {
  it('drives a feature setting, follows changes, and undoes in one step', () => {
    const { bus, ex } = part();
    run(bus, [{ type: 'variable.set', name: 'height', expr: '12' }]);
    run(bus, [{ type: 'feature.bind', id: ex.id, key: 'depth', expr: 'height * 2' }]);
    expect(bus.doc.part.features[1]).toMatchObject({
      depth: 24,
      bindings: { depth: 'height * 2' },
    });
    run(bus, [{ type: 'variable.set', name: 'height', expr: '5' }]);
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 10 });
    bus.undo();
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 24 });
    bus.undo();
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 10 });
    expect(bus.doc.part.features[1]!.bindings).toBeUndefined();
    bus.undo();
    expect(bus.doc.part.variables).toBeUndefined();
  });

  it('refuses bad names, bad values and deleting a variable in use', () => {
    const { bus, ex } = part();
    expect(() => run(bus, [{ type: 'variable.set', name: '2x', expr: '1' }])).toThrow(CommandError);
    expect(() => run(bus, [{ type: 'variable.set', name: 'pi', expr: '1' }])).toThrow(/built in/);
    run(bus, [{ type: 'variable.set', name: 'd', expr: '4' }]);
    run(bus, [{ type: 'variable.set', name: 'e', expr: 'd + 1' }]);
    expect(() => run(bus, [{ type: 'variable.set', name: 'd', expr: null }])).toThrow(/e uses d/);
    run(bus, [{ type: 'feature.bind', id: ex.id, key: 'depth', expr: 'e' }]);
    expect(() => run(bus, [{ type: 'variable.set', name: 'e', expr: null }])).toThrow(
      /Extrude 1 uses e/,
    );
    // A value no feature can take is refused, and nothing changes.
    expect(() => run(bus, [{ type: 'variable.set', name: 'd', expr: '-9' }])).toThrow(
      /Depth must be more than 0/,
    );
    expect(bus.doc.part.variables).toEqual([
      { name: 'd', expr: '4' },
      { name: 'e', expr: 'd + 1' },
    ]);
    expect(() =>
      run(bus, [{ type: 'feature.bind', id: ex.id, key: 'direction', expr: '1' }]),
    ).toThrow(/can't take an expression/);
    expect(() => run(bus, [{ type: 'variable.set', name: 'e', expr: 'nope' }])).toThrow(
      /no variable called nope/,
    );
  });

  it('drives sketch dimensions, re-solving the sketch', () => {
    const { bus, sketch } = part();
    const dim = sketch.sketch.constraints.find((c) => c.kind === 'length')!;
    run(bus, [{ type: 'variable.set', name: 'w', expr: '60' }]);
    run(bus, [{ type: 'feature.bind', id: sketch.id, key: `dim:${dim.id}`, expr: 'w' }]);
    const xs = () =>
      (bus.doc.part.features[0] as SketchFeature).sketch.geometry.flatMap((g) =>
        g.kind === 'point' ? [g.x] : [],
      );
    expect(Math.max(...xs()) - Math.min(...xs())).toBeCloseTo(60, 6);
    run(bus, [{ type: 'variable.set', name: 'w', expr: '25' }]);
    expect(Math.max(...xs()) - Math.min(...xs())).toBeCloseTo(25, 6);
  });

  it('reaches inside hole sizes and survives a save', () => {
    const { bus, sketch } = part();
    const h = hole(bus.doc, sketch);
    bus.execute({ type: 'feature.add', feature: { ...h, kind: 'counterbore' } });
    run(bus, [{ type: 'variable.set', name: 'screw', expr: '3' }]);
    run(bus, [
      { type: 'feature.bind', id: h.id, key: 'diameter', expr: 'screw + 0.4' },
      { type: 'feature.bind', id: h.id, key: 'counterbore.diameter', expr: 'screw * 2' },
    ]);
    const f = bus.doc.part.features[2]!;
    expect(f).toMatchObject({ diameter: 3.4, counterbore: { diameter: 6 } });
    const back = readSpcad(writeSpcad(bus.doc, [])).doc;
    expect(back.part.variables).toEqual([{ name: 'screw', expr: '3' }]);
    expect(back.part.features[2]!.bindings).toEqual(f.bindings);
    expect(evaluateExpression(back.part, 'screw * 10')).toBe(30);
  });
});
