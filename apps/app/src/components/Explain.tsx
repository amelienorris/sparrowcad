import type { ReactNode } from 'react';

/**
 * Explain mode: hovering a tool shows a short looping drawing of what it does
 * and one sentence. Original drawings. With reduced motion the drawing shows
 * its finished state, still.
 */

const S = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinejoin: 'round',
  strokeLinecap: 'round',
} as const;
const SOLID = { fill: 'var(--model)', stroke: 'var(--model-edge)', strokeWidth: 1.5 } as const;
const NEW = { fill: 'var(--minttint)', stroke: 'var(--brand)', strokeWidth: 2 } as const;

const SKETCH = (
  <path className="ex-draw" d="M20 44h56V20H20z" {...S} style={{ color: 'var(--sel)' }} />
);

/** `needs` says what a greyed-out tool is waiting for. */
const PLATE = (
  <>
    <path d="M14 34l16-10h52l-16 10z" {...SOLID} />
    <path d="M14 34h52v14H14z" {...SOLID} />
    <path d="M66 34l16-10v14l-16 10z" {...SOLID} />
  </>
);

const TIPS: Record<string, { text: string; needs?: string; art: ReactNode }> = {
  sketch: { text: 'Draw a flat outline to build from.', art: SKETCH },
  editSketch: { text: 'Change the outline. Everything built on it updates.', art: SKETCH },
  extrude: {
    needs: 'Needs a sketch that nothing uses yet.',
    text: 'Pull an outline straight up into a solid.',
    art: (
      <>
        <path d="M18 46h48l12-8H30z" {...S} style={{ color: 'var(--sel)' }} />
        <g className="ex-rise">
          <path d="M18 46V26h48v20z" {...SOLID} />
          <path d="M18 26l12-8h48l-12 8z" {...SOLID} />
          <path d="M66 46V26l12-8v20z" {...SOLID} />
        </g>
      </>
    ),
  },
  revolve: {
    needs: 'Needs a sketch that nothing uses yet.',
    text: 'Spin an outline round a line to make round parts.',
    art: (
      <>
        <path d="M48 8v48" {...S} strokeDasharray="3 3" />
        <g className="ex-spin">
          <path d="M48 16h14v32H48" {...NEW} />
        </g>
        <ellipse cx="48" cy="48" rx="14" ry="4" {...S} opacity={0.5} />
      </>
    ),
  },
  loft: {
    needs: 'Needs two unused sketches, each one closed outline.',
    text: 'Blend from one outline to the next into a solid.',
    art: (
      <>
        <path d="M22 50h40l12-8H34z" {...S} style={{ color: 'var(--sel)' }} />
        <ellipse cx="48" cy="18" rx="12" ry="4" {...S} style={{ color: 'var(--sel)' }} />
        <g className="ex-rise">
          <path d="M22 50L36 18h24l14 24z" {...NEW} opacity={0.8} />
        </g>
      </>
    ),
  },
  sweep: {
    needs: 'Needs an unused sketch with one closed outline and another with a path.',
    text: 'Move an outline along a path into a solid.',
    art: (
      <>
        <ellipse cx="24" cy="46" rx="4" ry="8" {...S} style={{ color: 'var(--sel)' }} />
        <path d="M24 46c0-18 14-28 40-28" {...S} style={{ color: 'var(--sel)' }} />
        <g className="ex-rise">
          <path d="M24 38c2-14 16-24 40-24v8c-20 0-32 8-32 24z" {...NEW} opacity={0.8} />
        </g>
      </>
    ),
  },
  sheet: {
    needs: 'Needs an unused sketch of joined lines that does not close, like an L.',
    text: 'Turn a side view of lines into bent sheet metal.',
    art: (
      <>
        <path className="ex-draw" d="M22 14v32h44" {...S} style={{ color: 'var(--sel)' }} />
        <g className="ex-rise">
          <path d="M22 14h6v26a2 2 0 0 0 2 2h36v6H30a8 8 0 0 1-8-8z" {...NEW} />
        </g>
      </>
    ),
  },
  cut: {
    needs: 'Needs a solid and an unused sketch.',
    text: 'Remove an outline’s shape from the part.',
    art: (
      <>
        {PLATE}
        <ellipse className="ex-sink" cx="48" cy="29" rx="10" ry="4" {...NEW} />
      </>
    ),
  },
  hole: {
    needs: 'Needs a solid and a sketch with points.',
    text: 'Drill round holes at the points in a sketch.',
    art: (
      <>
        {PLATE}
        <g className="ex-pop">
          <ellipse cx="36" cy="29" rx="6" ry="2.5" {...NEW} />
          <ellipse cx="60" cy="29" rx="6" ry="2.5" {...NEW} />
        </g>
      </>
    ),
  },
  pattern: {
    needs: 'Needs an extrude, cut or hole.',
    text: 'Repeat a feature in a row or round a circle.',
    art: (
      <>
        <rect x="10" y="24" width="16" height="16" rx="2" {...SOLID} />
        <rect className="ex-copy1" x="40" y="24" width="16" height="16" rx="2" {...NEW} />
        <rect className="ex-copy2" x="70" y="24" width="16" height="16" rx="2" {...NEW} />
      </>
    ),
  },
  mirror: {
    needs: 'Needs an extrude, cut or hole.',
    text: 'Copy a feature to the other side of a line.',
    art: (
      <>
        <path d="M48 8v48" {...S} strokeDasharray="3 3" />
        <path d="M42 20L22 44h20z" {...SOLID} />
        <path className="ex-flip" d="M54 20l20 24H54z" {...NEW} />
      </>
    ),
  },
  fillet: {
    needs: 'Needs a solid first.',
    text: 'Round off sharp edges.',
    art: (
      <>
        <path className="ex-out" d="M24 52V16h48" {...S} />
        <path
          className="ex-in"
          d="M24 52V36a20 20 0 0 1 20-20h28"
          {...S}
          style={{ color: 'var(--brand)' }}
        />
      </>
    ),
  },
  chamfer: {
    needs: 'Needs a solid first.',
    text: 'Cut sharp edges to a flat slant.',
    art: (
      <>
        <path className="ex-out" d="M24 52V16h48" {...S} />
        <path className="ex-in" d="M24 52V34l18-18h30" {...S} style={{ color: 'var(--brand)' }} />
      </>
    ),
  },
  bulge: {
    needs: 'Needs a solid with a flat face.',
    text: 'Curve a flat face out into a dome, or in into a dish.',
    art: (
      <>
        <path d="M18 52V30h60v22z" {...SOLID} opacity={0.35} />
        <g className="ex-pop">
          <path d="M18 30Q48 6 78 30" {...NEW} />
        </g>
      </>
    ),
  },
  thread: {
    needs: 'Needs a solid with a round face.',
    text: 'Cut a metric screw thread into a shaft or hole.',
    art: (
      <>
        <path d="M34 12h28v40H34z" {...SOLID} opacity={0.35} />
        <g className="ex-pop">
          <path d="M34 18l28-5M34 26l28-5M34 34l28-5M34 42l28-5M34 50l28-5" {...NEW} />
        </g>
      </>
    ),
  },
  draft: {
    needs: 'Needs a solid first.',
    text: 'Tilt side faces so the part slides out of a mould.',
    art: (
      <>
        <path d="M20 50h50V22H20z" {...SOLID} opacity={0.35} />
        <g className="ex-pop">
          <path d="M20 50h50l-6-28H26z" {...NEW} />
        </g>
        <path d="M45 18V6M40 11l5-5 5 5" {...S} style={{ color: 'var(--sel)' }} />
      </>
    ),
  },
  shell: {
    needs: 'Needs a solid first.',
    text: 'Hollow the part out, leaving walls.',
    art: (
      <>
        <path d="M16 24l14-10h50l-14 10z" {...SOLID} />
        <path d="M16 24h50v26H16z" {...SOLID} />
        <path d="M66 24l14-10v26l-14 10z" {...SOLID} />
        <path className="ex-pop" d="M22 23l10-6h40l-10 6z" {...NEW} />
      </>
    ),
  },
};

export function hasExplain(id: string): boolean {
  return id in TIPS;
}

/**
 * A tool's drawing on its own, for the learning panels. It loops while
 * `playing` and otherwise rests on its finished state.
 */
export function ToolArt({
  id,
  playing,
  size = 72,
}: {
  id: string;
  playing: boolean;
  size?: number;
}) {
  const tip = TIPS[id];
  if (!tip) return null;
  return (
    <svg
      viewBox="0 0 96 64"
      width={size}
      height={(size * 2) / 3}
      aria-hidden="true"
      className="tool-art"
      data-ui-id={`toolart.${id}`}
      data-playing={playing}
      style={{ flex: 'none' }}
    >
      {tip.art}
    </svg>
  );
}

/** The explain card under a hovered tool. */
export function ExplainCard({ id, at, blocked }: { id: string; at: DOMRect; blocked: boolean }) {
  const tip = TIPS[id];
  if (!tip) return null;
  const width = 264;
  const left = Math.min(
    Math.max(at.left + at.width / 2 - width / 2, 8),
    window.innerWidth - width - 8,
  );
  return (
    <div
      role="tooltip"
      data-ui-id={`explain.${id}`}
      className="explain"
      style={{ position: 'fixed', top: at.bottom + 8, left, width }}
    >
      <svg viewBox="0 0 96 64" width={96} height={64} aria-hidden="true" style={{ flex: 'none' }}>
        {tip.art}
      </svg>
      <span>
        {tip.text}
        {blocked && tip.needs && (
          <span style={{ display: 'block', marginTop: 'var(--space-1)', color: 'var(--muted)' }}>
            {tip.needs}
          </span>
        )}
      </span>
    </div>
  );
}
