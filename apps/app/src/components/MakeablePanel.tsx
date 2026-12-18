import type { CncRules, Finding, PrintRules, Process } from '@sparrowcad/core';
import { Icon } from './Icon';

const field = {
  height: 34,
  border: '1px solid var(--line)',
  borderRadius: 8,
  background: 'var(--surface)',
  padding: '0 8px',
  fontSize: 'var(--text-md)',
  width: '100%',
} as const;

export interface MakeRules {
  process: Process;
  print: PrintRules;
  cnc: CncRules;
}

/**
 * "Can I make this?": pick 3D printing or CNC, see what would go wrong and
 * which feature made it. Picking a finding selects its feature and lights
 * up its faces.
 */
export function MakeablePanel({
  rules,
  onRules,
  findings,
  featureName,
  chosen,
  onChoose,
  onClose,
}: {
  rules: MakeRules;
  onRules: (r: MakeRules) => void;
  /** Null until there is a body to check. */
  findings: Finding[] | null;
  featureName: (id: string | null) => string | null;
  chosen: number | null;
  onChoose: (i: number | null) => void;
  onClose: () => void;
}) {
  const num = (
    id: string,
    label: string,
    value: number,
    set: (v: number) => void,
    step = 0.1,
    min = 0.1,
  ) => (
    <label
      style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)', fontWeight: 600, flex: 1 }}
    >
      {label}
      <input
        data-ui-id={`make.${id}`}
        type="number"
        min={min}
        step={step}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (v >= min) set(v);
        }}
        style={field}
      />
    </label>
  );
  const print = (p: Partial<PrintRules>) => onRules({ ...rules, print: { ...rules.print, ...p } });
  const cnc = (c: Partial<CncRules>) => onRules({ ...rules, cnc: { ...rules.cnc, ...c } });
  return (
    <aside
      aria-label="Can I make this?"
      data-ui-id="make"
      className="pop"
      style={{
        position: 'absolute',
        top: 52,
        right: 0,
        bottom: 0,
        width: 320,
        maxWidth: '100%',
        zIndex: 22,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        padding: 16,
        overflow: 'auto',
        background: 'var(--surface)',
        borderLeft: '1px solid var(--line)',
        boxShadow: '-12px 0 32px rgba(22,33,58,.10)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <strong style={{ fontSize: 'var(--text-lg)', flex: 1 }}>Can I make this?</strong>
        <button
          className="btn ghost icon"
          data-ui-id="make.close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div role="radiogroup" aria-label="How" style={{ display: 'flex', gap: 6 }}>
        {(
          [
            ['print', '3D print'],
            ['cnc', 'CNC mill'],
          ] as const
        ).map(([p, label]) => (
          <button
            key={p}
            role="radio"
            aria-checked={rules.process === p}
            data-ui-id={`make.process.${p}`}
            className="btn ghost"
            style={{
              flex: 1,
              border: '1px solid var(--line)',
              background: rules.process === p ? 'var(--minttint)' : undefined,
            }}
            onClick={() => (onChoose(null), onRules({ ...rules, process: p }))}
          >
            {label}
          </button>
        ))}
      </div>
      {rules.process === 'print' ? (
        <div style={{ display: 'flex', gap: 8 }}>
          {num('minWall', 'Wall (mm)', rules.print.minWall, (minWall) => print({ minWall }))}
          {num('minHole', 'Hole (mm)', rules.print.minHole, (minHole) => print({ minHole }))}
          {num(
            'overhang',
            'Overhang (°)',
            rules.print.overhang,
            (overhang) => print({ overhang: Math.min(89, overhang) }),
            5,
            5,
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          {num('tool', 'Cutter (mm)', rules.cnc.tool, (tool) => cnc({ tool }))}
          {num('deepRatio', 'Deepest hole (× width)', rules.cnc.deepRatio, (deepRatio) =>
            cnc({ deepRatio }),
          )}
        </div>
      )}
      {findings === null ? (
        <p style={{ margin: 0, color: 'var(--muted)' }}>Make a solid first.</p>
      ) : findings.length === 0 ? (
        <p
          data-ui-id="make.ok"
          style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}
        >
          <Icon name="check" /> Nothing in the way.
        </p>
      ) : (
        <ul
          data-ui-id="make.findings"
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}
        >
          {findings.map((f, i) => {
            const on = chosen === i;
            const from = featureName(f.feature);
            return (
              <li key={i}>
                <button
                  className="btn ghost"
                  data-ui-id={`make.finding:${i}`}
                  aria-pressed={on}
                  onClick={() => onChoose(on ? null : i)}
                  style={{
                    width: '100%',
                    height: 'auto',
                    display: 'grid',
                    gridTemplateColumns: 'auto 1fr',
                    gap: '2px 10px',
                    padding: '8px 10px',
                    textAlign: 'left',
                    alignItems: 'start',
                    border: '1px solid var(--line)',
                    background: on ? 'var(--bluetint)' : undefined,
                    boxShadow: on ? 'inset 0 0 0 1px var(--sel)' : undefined,
                  }}
                >
                  <span style={{ color: 'var(--redtext)', gridRow: 'span 3' }}>
                    <Icon name="alert" size={18} />
                  </span>
                  <strong style={{ fontSize: 'var(--text-md)' }}>{f.message}</strong>
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 400 }}>{f.hint}</span>
                  {from && (
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
                      From {from}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

/** Vertex colours: findings' faces amber, the chosen one red, the rest plain. */
export function findingColors(
  mesh: {
    positions: Float32Array;
    indices: Uint32Array;
    faceNames: string[];
    faceRanges: Uint32Array;
  },
  findings: Finding[],
  chosen: number | null,
): Float32Array {
  const out = new Float32Array(mesh.positions.length);
  for (let i = 0; i < out.length; i += 3) out.set([0.74, 0.77, 0.8], i);
  const paint = (names: string[], rgb: [number, number, number]) => {
    const set = new Set(names);
    mesh.faceNames.forEach((n, k) => {
      if (!set.has(n)) return;
      const first = mesh.faceRanges[k * 2]!;
      const count = mesh.faceRanges[k * 2 + 1]!;
      for (let j = first; j < first + count; j++) out.set(rgb, mesh.indices[j]! * 3);
    });
  };
  findings.forEach((f, i) => i !== chosen && paint(f.faces, [0.96, 0.7, 0.25]));
  if (chosen !== null && findings[chosen]) paint(findings[chosen].faces, [0.86, 0.24, 0.2]);
  return out;
}
