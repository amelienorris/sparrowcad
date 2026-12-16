import { useState } from 'react';
import { PLANE_NAMES, type EdgeSelector } from '@sparrowcad/protocol';
import {
  holeCenters,
  type Feature,
  type FeatureStatus,
  type Id,
  type Part,
} from '@sparrowcad/core';
import { Icon, type IconName } from './Icon';

const ICON: Record<Feature['type'], IconName> = {
  sketch: 'sketch',
  extrude: 'extrude',
  revolve: 'revolve',
  cut: 'cut',
  fillet: 'fillet',
  chamfer: 'chamfer',
  shell: 'shell',
  hole: 'hole',
  pattern: 'pattern',
  mirror: 'mirror',
};

export function describeFeature(f: Feature): string {
  switch (f.type) {
    case 'sketch': {
      const n = f.sketch.geometry.filter((g) => g.kind !== 'point').length;
      const p = holeCenters(f).length;
      const parts = [
        ...(n ? [`${n} ${n === 1 ? 'curve' : 'curves'}`] : []),
        ...(p ? [`${p} ${p === 1 ? 'point' : 'points'}`] : []),
      ];
      const at = f.offset ? ` ${f.offset > 0 ? '+' : ''}${fmt(f.offset)} mm` : '';
      return `Sketch · ${PLANE_NAMES[f.plane]}${at} · ${parts.join(' · ') || 'empty'}`;
    }
    case 'extrude':
      return `Extrude · ${fmt(f.depth)} mm`;
    case 'cut':
      return `Cut · ${fmt(f.depth)} mm`;
    case 'revolve':
      return `Revolve · ${fmt(f.angle)}°`;
    case 'fillet':
      return `Fillet · R${fmt(f.radius)} · ${edgeCount(f.edges)}`;
    case 'shell':
      return `Shell · ${fmt(f.thickness)} mm · ${f.faces.length} open`;
    case 'mirror':
      return `Mirror · across ${f.across}`;
    case 'pattern':
      return `Pattern · ${f.count} ${f.kind === 'linear' ? 'in a row' : 'round'}`;
    case 'hole':
      return `Hole · ⌀${fmt(f.diameter)} · ${f.through ? 'through' : `${fmt(f.depth)} mm`}`;
    case 'chamfer':
      return `Chamfer · ${fmt(f.distance)} mm · ${edgeCount(f.edges)}`;
  }
}

const edgeCount = (e: EdgeSelector) =>
  e.kind === 'all' ? 'all edges' : `${e.names.length} edge${e.names.length === 1 ? '' : 's'}`;

const fmt = (n: number) => String(Math.round(n * 100) / 100);

interface Props {
  part: Part;
  status: Map<Id, FeatureStatus> | undefined;
  selected: Id | null;
  onSelect: (id: Id | null) => void;
  onRollback: (position: number | null) => void;
  onSuppress: (id: Id, suppressed: boolean) => void;
  onDelete: (id: Id) => void;
  /** Double-click: open a sketch for editing. */
  onEdit: (id: Id) => void;
}

export function FeatureTree({
  part,
  status,
  selected,
  onSelect,
  onRollback,
  onSuppress,
  onDelete,
  onEdit,
}: Props) {
  const bar = part.rollback ?? part.features.length;
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState<number | null>(null);

  const drop = (pos: number) => {
    setOver(null);
    setDragging(false);
    onRollback(pos >= part.features.length ? null : pos);
  };

  const gap = (pos: number) => (
    <div
      key={`gap-${pos}`}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        setOver(pos);
      }}
      onDragLeave={() => setOver((o) => (o === pos ? null : o))}
      onDrop={(e) => {
        e.preventDefault();
        drop(pos);
      }}
      style={{
        height: dragging ? 10 : 2,
        margin: '0 8px',
        borderRadius: 2,
        background: over === pos ? 'var(--brand-strong)' : 'transparent',
      }}
    />
  );

  return (
    <aside
      aria-label="Feature tree"
      data-ui-id="tree"
      style={{
        width: 268,
        flex: 'none',
        background: 'var(--surface)',
        borderRight: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 16px 8px',
        }}
      >
        <h2 className="eyebrow">Feature tree</h2>
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>
          {part.features.length} {part.features.length === 1 ? 'feature' : 'features'}
        </span>
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          padding: '0 8px 12px',
          overflowY: 'auto',
        }}
        onClick={(e) => e.target === e.currentTarget && onSelect(null)}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '7px 10px',
            color: 'var(--muted)',
            fontSize: 13,
          }}
        >
          <Icon name="plane" size={18} />
          Origin and planes
        </div>
        {gap(0)}
        {part.features.map((f, i) => {
          const st = status?.get(f.id);
          const rolled = i >= bar;
          const on = f.id === selected;
          const bad = st?.state === 'error';
          return (
            <div key={f.id}>
              {i === bar && (
                <RollbackBar
                  onDragStart={() => setDragging(true)}
                  onDragEnd={() => setDragging(false)}
                  onMove={(d) => onRollback(clamp(bar + d, part.features.length))}
                />
              )}
              <div
                className={on ? 'tree-row on' : 'tree-row'}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  borderRadius: 8,
                  background: on ? 'var(--bluetint)' : 'transparent',
                  boxShadow: on ? 'inset 0 0 0 1px var(--sel)' : 'none',
                  opacity: rolled || f.suppressed ? 0.55 : 1,
                }}
              >
                <button
                  type="button"
                  data-ui-id={`tree.feature:${f.name}`}
                  aria-pressed={on}
                  onClick={() => onSelect(f.id)}
                  onDoubleClick={() => onEdit(f.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete' || e.key === 'Backspace') {
                      e.preventDefault();
                      onDelete(f.id);
                    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      const next = part.features[i + (e.key === 'ArrowDown' ? 1 : -1)];
                      if (!next) return;
                      onSelect(next.id);
                      e.currentTarget
                        .closest('[data-ui-id="tree"]')
                        ?.querySelector<HTMLButtonElement>(
                          `[data-ui-id="tree.feature:${CSS.escape(next.name)}"]`,
                        )
                        ?.focus();
                    }
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '7px 10px',
                    border: 0,
                    background: 'transparent',
                    textAlign: 'left',
                    color: bad ? 'var(--red)' : 'var(--ink)',
                  }}
                >
                  <Icon name={bad ? 'alert' : ICON[f.type]} size={18} />
                  <span
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      lineHeight: 1.25,
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        textDecoration: f.suppressed ? 'line-through' : 'none',
                      }}
                    >
                      {f.name}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        color: bad ? 'var(--redtext)' : 'var(--muted)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {bad ? st.message : st?.state === 'skipped' ? st.message : describeFeature(f)}
                    </span>
                  </span>
                </button>
                <span className="row-actions" style={{ display: 'flex', paddingRight: 4 }}>
                  <button
                    type="button"
                    className="btn ghost icon"
                    data-ui-id={`tree.suppress:${f.name}`}
                    style={{ width: 30, height: 30 }}
                    aria-label={f.suppressed ? `Unsuppress ${f.name}` : `Suppress ${f.name}`}
                    title={f.suppressed ? 'Unsuppress' : 'Suppress'}
                    onClick={() => onSuppress(f.id, !f.suppressed)}
                  >
                    <Icon name={f.suppressed ? 'eyeOff' : 'eye'} />
                  </button>
                  <button
                    type="button"
                    className="btn ghost icon"
                    style={{ width: 30, height: 30 }}
                    data-ui-id={`tree.delete:${f.name}`}
                    aria-label={`Delete ${f.name}`}
                    title="Delete (Del)"
                    onClick={() => onDelete(f.id)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </div>
              {gap(i + 1)}
            </div>
          );
        })}
        {bar >= part.features.length && part.features.length > 0 && (
          <RollbackBar
            onDragStart={() => setDragging(true)}
            onDragEnd={() => setDragging(false)}
            onMove={(d) => onRollback(clamp(bar + d, part.features.length))}
          />
        )}
      </div>
    </aside>
  );
}

const clamp = (n: number, max: number) => {
  const v = Math.max(0, Math.min(max, n));
  return v >= max ? null : v;
};

/** Drag it, or focus it and press the arrow keys. */
function RollbackBar({
  onDragStart,
  onDragEnd,
  onMove,
}: {
  onDragStart: () => void;
  onDragEnd: () => void;
  onMove: (delta: number) => void;
}) {
  return (
    <button
      type="button"
      draggable
      data-ui-id="tree.rollback"
      aria-label="Rollback bar. Use arrow keys to move."
      title="Drag up to hide later features"
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'rollback');
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') (e.preventDefault(), onMove(-1));
        if (e.key === 'ArrowDown') (e.preventDefault(), onMove(1));
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        padding: '6px 8px',
        border: 0,
        background: 'transparent',
        cursor: 'grab',
      }}
    >
      <span style={{ flex: 1, height: 3, borderRadius: 2, background: 'var(--brand)' }} />
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accenttext)' }}>Rollback</span>
    </button>
  );
}
