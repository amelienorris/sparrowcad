import type { SketchSolver } from './sketch/solve.js';
import { isDimension } from './sketch/model.js';
import type { Command } from './commands.js';
import type { Feature, Part, SparrowDocument, Variable } from './model.js';

/**
 * Variables and equations. A part has named variables, each an expression
 * such as "40" or "width / 2 + wall". Feature settings and sketch dimensions
 * can be bound to an expression; the stored numbers are kept in line by
 * settle(), so rebuilds never evaluate anything.
 */

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  min: Math.min,
  max: Math.max,
  // Degrees, like every angle in SparrowCAD.
  sin: (d) => Math.sin((d * Math.PI) / 180),
  cos: (d) => Math.cos((d * Math.PI) / 180),
  tan: (d) => Math.tan((d * Math.PI) / 180),
};
const CONSTANTS: Record<string, number> = { pi: Math.PI };

/** Names a variable may not take. */
export const RESERVED_NAMES: readonly string[] = [
  ...Object.keys(FUNCTIONS),
  ...Object.keys(CONSTANTS),
];

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Why a variable name can't be used, or null when it can. */
export function checkVariableName(name: string): string | null {
  if (!NAME.test(name)) return 'Names start with a letter and use only letters, digits and _.';
  if (RESERVED_NAMES.includes(name)) return `${name} is built in. Pick another name.`;
  return null;
}

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

type Node =
  | { k: 'num'; v: number }
  | { k: 'name'; name: string }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

/** Parses an expression. Throws ExpressionError with a short reason. */
export function parseExpression(src: string): Node {
  const tokens = src.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|[A-Za-z_]\w*|\S/gi) ?? [];
  let i = 0;
  const peek = () => tokens[i];
  const take = (t?: string) => {
    const got = tokens[i];
    if (t !== undefined && got !== t)
      throw new ExpressionError(got ? `Expected ${t} before ${got}.` : `Expected ${t}.`);
    i++;
    return got!;
  };
  const primary = (): Node => {
    const t = peek();
    if (t === undefined) throw new ExpressionError('The expression ends too soon.');
    if (t === '(') {
      take('(');
      const n = sum();
      take(')');
      return n;
    }
    if (t === '-') {
      take();
      return { k: 'neg', a: power() };
    }
    if (t === '+') {
      take();
      return power();
    }
    if (/^[\d.]/.test(t)) {
      take();
      const v = Number(t);
      if (!Number.isFinite(v)) throw new ExpressionError(`${t} is not a number.`);
      return { k: 'num', v };
    }
    if (NAME.test(t)) {
      take();
      if (peek() === '(') {
        if (!FUNCTIONS[t]) throw new ExpressionError(`There is no function called ${t}.`);
        take('(');
        const args: Node[] = [];
        if (peek() !== ')') {
          args.push(sum());
          while (peek() === ',') {
            take(',');
            args.push(sum());
          }
        }
        take(')');
        return { k: 'call', fn: t, args };
      }
      return { k: 'name', name: t };
    }
    throw new ExpressionError(`${t} can't be used here.`);
  };
  const power = (): Node => {
    const a = primary();
    if (peek() === '^') {
      take();
      return { k: 'bin', op: '^', a, b: power() };
    }
    return a;
  };
  const product = (): Node => {
    let a = power();
    while (peek() === '*' || peek() === '/') a = { k: 'bin', op: take(), a, b: power() };
    return a;
  };
  const sum = (): Node => {
    let a = product();
    while (peek() === '+' || peek() === '-') a = { k: 'bin', op: take(), a, b: product() };
    return a;
  };
  if (!tokens.length) throw new ExpressionError('Type a number or an expression.');
  const n = sum();
  if (i < tokens.length) throw new ExpressionError(`${tokens[i]} can't be used here.`);
  return n;
}

/** Variable names an expression uses. */
export function expressionNames(src: string): string[] {
  const out = new Set<string>();
  const walk = (n: Node) => {
    if (n.k === 'name') {
      if (!(n.name in CONSTANTS)) out.add(n.name);
    } else if (n.k === 'neg') walk(n.a);
    else if (n.k === 'bin') {
      walk(n.a);
      walk(n.b);
    } else if (n.k === 'call') n.args.forEach(walk);
  };
  walk(parseExpression(src));
  return [...out];
}

function evaluateNode(n: Node, lookup: (name: string) => number): number {
  switch (n.k) {
    case 'num':
      return n.v;
    case 'name':
      return n.name in CONSTANTS ? CONSTANTS[n.name]! : lookup(n.name);
    case 'neg':
      return -evaluateNode(n.a, lookup);
    case 'call':
      return FUNCTIONS[n.fn]!(...n.args.map((a) => evaluateNode(a, lookup)));
    case 'bin': {
      const a = evaluateNode(n.a, lookup);
      const b = evaluateNode(n.b, lookup);
      switch (n.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          if (b === 0) throw new ExpressionError('Division by zero.');
          return a / b;
        default:
          return a ** b;
      }
    }
  }
}

/** Every variable's value, or the first problem found. */
export function evaluateVariables(
  variables: readonly Variable[],
): { values: Map<string, number>; error: null } | { values: null; error: string } {
  const byName = new Map(variables.map((v) => [v.name, v]));
  const values = new Map<string, number>();
  const visiting = new Set<string>();
  const get = (name: string): number => {
    const known = values.get(name);
    if (known !== undefined) return known;
    const v = byName.get(name);
    if (!v) throw new ExpressionError(`There is no variable called ${name}.`);
    if (visiting.has(name)) throw new ExpressionError(`${name} depends on itself.`);
    visiting.add(name);
    let value: number;
    try {
      value = evaluateNode(parseExpression(v.expr), get);
    } catch (e) {
      if (e instanceof ExpressionError && !e.message.startsWith(`${name}:`))
        throw new ExpressionError(`${name}: ${e.message}`);
      throw e;
    }
    visiting.delete(name);
    if (!Number.isFinite(value)) throw new ExpressionError(`${name} is not a finite number.`);
    values.set(name, value);
    return value;
  };
  try {
    for (const v of variables) get(v.name);
  } catch (e) {
    if (e instanceof ExpressionError) return { values: null, error: e.message };
    throw e;
  }
  return { values, error: null };
}

/** Evaluates an expression against the part's variables. Throws ExpressionError. */
export function evaluateExpression(part: Part, src: string): number {
  const r = evaluateVariables(part.variables ?? []);
  if (r.error !== null) throw new ExpressionError(r.error);
  const value = evaluateNode(parseExpression(src), (name) => {
    const v = r.values.get(name);
    if (v === undefined) throw new ExpressionError(`There is no variable called ${name}.`);
    return v;
  });
  if (!Number.isFinite(value)) throw new ExpressionError('That is not a finite number.');
  return value;
}

/**
 * Settings that can be bound, per feature type. A key with a dot reaches
 * inside an object setting; sketches bind their dimensions as "dim:<id>".
 */
export const BINDABLE: Record<Feature['type'], readonly string[]> = {
  sketch: ['offset'],
  extrude: ['depth'],
  cut: ['depth'],
  revolve: ['angle'],
  loft: [],
  deleteBody: [],
  mirrorPart: [],
  offset: ['distance'],
  align: [],
  sweep: [],
  sheet: ['thickness', 'radius', 'width'],
  fillet: ['radius'],
  chamfer: ['distance'],
  shell: ['thickness'],
  draft: ['angle', 'offset'],
  thread: ['pitch'],
  bulge: ['height'],
  import: [],
  hole: [
    'diameter',
    'depth',
    'counterbore.diameter',
    'counterbore.depth',
    'countersink.diameter',
    'countersink.angle',
  ],
  pattern: ['count', 'spacing', 'direction', 'angle'],
  mirror: [],
};

/** True when key names something on f that can take an expression. */
export function isBindable(f: Feature, key: string): boolean {
  if (key.startsWith('dim:'))
    return (
      f.type === 'sketch' &&
      f.sketch.constraints.some((c) => c.id === key.slice(4) && isDimension(c) && !c.driven)
    );
  return BINDABLE[f.type].includes(key);
}

/** The number currently stored under a binding key. */
export function boundNumber(f: Feature, key: string): number | undefined {
  if (key.startsWith('dim:')) {
    if (f.type !== 'sketch') return undefined;
    const c = f.sketch.constraints.find((c) => c.id === key.slice(4));
    return c && isDimension(c) ? c.value : undefined;
  }
  const [a, b] = key.split('.') as [string, string | undefined];
  const top = (f as unknown as Record<string, unknown>)[a];
  if (b === undefined) return typeof top === 'number' ? top : key === 'offset' ? 0 : undefined;
  const inner = (top as Record<string, unknown> | undefined)?.[b];
  return typeof inner === 'number' ? inner : undefined;
}

/** Features and keys that use a variable, for "can't delete" messages. */
export function variableUsers(part: Part, name: string): { feature: Feature; key: string }[] {
  const out: { feature: Feature; key: string }[] = [];
  for (const f of part.features)
    for (const [key, expr] of Object.entries(f.bindings ?? {}))
      if (safeNames(expr).includes(name)) out.push({ feature: f, key });
  return out;
}

function safeNames(expr: string): string[] {
  try {
    return expressionNames(expr);
  } catch {
    return [];
  }
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

/**
 * Commands that bring every bound number in line with the variables: plain
 * updates for feature settings, and a re-solved sketch for bound dimensions.
 * Run it on the document as it will be after a change, and execute its
 * commands in the same step. Throws ExpressionError if a binding can't be
 * worked out.
 */
export function settle(doc: SparrowDocument, solver?: SketchSolver): Command[] {
  const out: Command[] = [];
  const part = doc.part;
  for (const f of part.features) {
    const bindings = Object.entries(f.bindings ?? {});
    if (!bindings.length) continue;
    const params: Record<string, unknown> = {};
    let sketch = f.type === 'sketch' ? f.sketch : null;
    for (const [key, expr] of bindings) {
      let value: number;
      try {
        value = evaluateExpression(part, expr);
      } catch (e) {
        if (e instanceof ExpressionError) throw new ExpressionError(`${f.name}: ${e.message}`);
        throw e;
      }
      const now = boundNumber(f, key);
      // A dimension deleted since it was bound: nothing to update.
      if (now === undefined && key.startsWith('dim:')) continue;
      if (now !== undefined && near(now, value)) continue;
      if (key.startsWith('dim:') && sketch) {
        const id = key.slice(4);
        sketch = {
          ...sketch,
          constraints: sketch.constraints.map((c) => (c.id === id ? { ...c, value } : c)),
        };
      } else if (key.includes('.')) {
        const [a, b] = key.split('.') as [string, string];
        const base = (params[a] ?? (f as unknown as Record<string, unknown>)[a]) as object;
        params[a] = { ...base, [b]: value };
      } else params[key] = value;
    }
    if (Object.keys(params).length) out.push({ type: 'feature.update', id: f.id, params });
    if (sketch && f.type === 'sketch' && sketch !== f.sketch) {
      if (!solver) throw new ExpressionError(`${f.name} needs solving, and no solver is loaded.`);
      const r = solver.solve(sketch);
      if (r.state === 'over')
        throw new ExpressionError(`${f.name} can't take those sizes. Check its dimensions.`);
      out.push({ type: 'sketch.set', id: f.id, sketch: r.sketch });
    }
  }
  return out;
}

/** The variables with a variant's values swapped in. */
export function withVariant(
  variables: readonly Variable[],
  values: Readonly<Record<string, string>>,
): Variable[] {
  return variables.map((v) => {
    const expr = values[v.name];
    return expr === undefined ? v : { name: v.name, expr: expr.trim() };
  });
}

/** Every variable's expression, by name: the values for a new variant. */
export function currentValues(part: Part): Record<string, string> {
  return Object.fromEntries((part.variables ?? []).map((v) => [v.name, v.expr]));
}

/** Whether the variables still hold the variant's values. */
export function variantHolds(part: Part, name: string): boolean {
  const v = part.variants?.find((x) => x.name === name);
  if (!v) return false;
  const vars = part.variables ?? [];
  return Object.entries(v.values).every(([n, e]) => {
    const now = vars.find((x) => x.name === n);
    return !now || now.expr === e.trim();
  });
}

/**
 * The commands that switch the part to a variant: its values into the
 * variables, then the mark. Run settle() on the result in the same step.
 */
export function switchVariant(part: Part, name: string): Command[] {
  const v = part.variants?.find((x) => x.name === name);
  if (!v) throw new ExpressionError(`There is no variant called ${name}.`);
  const vars = part.variables ?? [];
  const sets: Command[] = [];
  for (const [n, e] of Object.entries(v.values)) {
    const now = vars.find((x) => x.name === n);
    if (now && now.expr !== e.trim()) sets.push({ type: 'variable.set', name: n, expr: e.trim() });
  }
  return [...sets, { type: 'variant.use', name }];
}
