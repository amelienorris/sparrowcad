import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PLANE_NAMES, type EdgeSelector } from '@sparrowcad/protocol';
import {
  holeCenters,
  newId,
  type Feature,
  type FeatureStatus,
  type Id,
  type Part,
  type Command,
} from '@sparrowcad/core';
import { Icon, type IconName } from './Icon';
import { Variables } from './Variables';
import { nextFolderName, treeItems, type TreeItem } from '../tree';

const ICON: Record<Feature['type'], IconName> = {
  sketch: 'sketch',
  extrude: 'extrude',
  revolve: 'revolve',
  loft: 'loft',
  sweep: 'sweep',
  sheet: 'sheet',
  cut: 'cut',
  fillet: 'fillet',
  chamfer: 'chamfer',
  shell: 'shell',
  draft: 'draft',
  thread: 'thread',
  bulge: 'bulge',
  import: 'open',
  hole: 'hole',
  pattern: 'pattern',
  mirror: 'mirror',
  deleteBody: 'trash',
  mirrorPart: 'mirror',
  offset: 'offset',
  align: 'align',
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
      return `Extrude · ${fmt(f.depth)} mm${f.gap ? ` · ${fmt(f.gap)} mm gap` : ''}`;
    case 'cut':
      return `Cut · ${fmt(f.depth)} mm${f.gap ? ` · ${fmt(f.gap)} mm gap` : ''}`;
    case 'revolve':
      return `Revolve · ${fmt(f.angle)}°`;
    case 'loft':
      return `Loft · ${f.sketches.length} sketches${f.ruled ? ' · ruled' : ''}`;
    case 'sweep':
      return 'Sweep · along a path';
    case 'sheet':
      return `Sheet · ${fmt(f.thickness)} mm · ${fmt(f.width)} wide`;
    case 'fillet':
      return `Fillet · R${fmt(f.radius)} · ${edgeCount(f.edges)}`;
    case 'import':
      return `STEP · ${f.file} · ${f.up} up`;
    case 'bulge':
      return `Bulge · ${fmt(f.height)} mm · ${f.faces.length} ${f.faces.length === 1 ? 'face' : 'faces'}`;
    case 'thread':
      return `Thread · ${f.size ?? `${fmt(f.pitch)} mm pitch`} · ${f.faces.length} ${f.faces.length === 1 ? 'face' : 'faces'}`;
    case 'draft':
      return `Draft · ${fmt(f.angle)}° · ${f.faces.length} ${f.faces.length === 1 ? 'face' : 'faces'}`;
    case 'shell':
      return `Shell · ${fmt(f.thickness)} mm · ${f.faces.length} open`;
    case 'mirror':
      return `Mirror · across ${f.across}`;
    case 'pattern':
      return `Pattern · ${f.count} ${f.kind === 'linear' ? 'in a row' : f.axis ? `round ${f.axis}` : 'round'}`;
    case 'hole':
      return `Hole · ${f.size ? `${f.size}${f.fit === 'tap' ? ' tap' : ''}` : `⌀${fmt(f.diameter)}`} · ${f.through ? 'through' : `${fmt(f.depth)} mm`}`;
    case 'deleteBody':
      return 'Delete body';
    case 'offset':
      return `Offset face · ${f.distance > 0 ? '+' : ''}${fmt(f.distance)} mm · ${f.faces.length} ${f.faces.length === 1 ? 'face' : 'faces'}`;
    case 'align':
      return `Align face · ${f.to} to ${f.reference === 'face' ? 'a face' : f.reference === 'X' || f.reference === 'Y' || f.reference === 'Z' ? `the ${f.reference} axis` : PLANE_NAMES[f.reference]}`;
    case 'mirrorPart':
      return `Mirror part · across ${PLANE_NAMES[f.plane]}`;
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
  /** Moves a feature to a gap: 0 is above the first feature. */
  onMove: (id: Id, to: number) => void;
  /** Double-click: open a sketch for editing. */
  onEdit: (id: Id) => void;
  onRename: (id: Id, name: string) => void;
  /** Adds, changes or (with null) deletes a variable. */
  onSetVariable: (name: string, expr: string | null) => boolean;
  onRunVariables: (commands: Command[], label: string) => boolean;
  /** Whether the X, Y and Z axes show in the view, and the switch for it. */
  axesShown?: boolean;
  onToggleAxes?: () => void;
  /** Shown under the features, above the variables: the bodies list. */
  children?: ReactNode;
  /** Runs tree commands (folders) as one undo step. */
  onRun: (commands: Command[], label: string) => boolean;
}

export function FeatureTree({
  part,
  status,
  selected,
  onSelect,
  onRollback,
  onSuppress,
  onDelete,
  onMove,
  onEdit,
  onRename,
  onSetVariable,
  onRunVariables,
  axesShown = false,
  onToggleAxes,
  children,
  onRun,
}: Props) {
  const [query, setQuery] = useState('');
  const notes = (id: Id) =>
    (part.comments ?? []).filter((c) => c.feature === id && !c.resolved).length;
  const filtering = query.trim() !== '';
  const items = treeItems(part, query, describeFeature);
  // Closed folders are a view choice, so they live here and not in the file.
  const [closed, setClosed] = useState<ReadonlySet<Id>>(new Set());
  const [renamingFolder, setRenamingFolder] = useState<Id | null>(null);
  const newFolder = (f: Feature) => {
    const id = newId();
    if (
      onRun(
        [{ type: 'folder.set', id, name: nextFolderName(part), features: [f.id] }],
        'New folder',
      )
    )
      setRenamingFolder(id);
  };
  const [renaming, setRenaming] = useState<Id | null>(null);
  const [menu, setMenu] = useState<{ id: Id; x: number; y: number } | null>(null);
  const focusRow = (name: string) =>
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>(`[data-ui-id="tree.feature:${CSS.escape(name)}"]`)
        ?.focus(),
    );
  const bar = part.rollback ?? part.features.length;
  // What is being dragged: the rollback bar, or a feature by id.
  const [dragging, setDragging] = useState<'rollback' | Id | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const drop = (pos: number) => {
    const what = dragging;
    setOver(null);
    setDragging(null);
    if (what === 'rollback') onRollback(pos >= part.features.length ? null : pos);
    else if (what) onMove(what, pos);
  };
  // Dropping a feature right above or below itself changes nothing.
  const pointless = (pos: number) => {
    if (!dragging || dragging === 'rollback') return false;
    const i = part.features.findIndex((f) => f.id === dragging);
    return (pos === i || pos === i + 1) && !(pos === bar && i >= bar);
  };

  const gap = (pos: number) => (
    <div
      key={`gap-${pos}`}
      onDragOver={(e) => {
        if (!dragging || pointless(pos)) return;
        e.preventDefault();
        setOver(pos);
      }}
      onDragLeave={() => setOver((o) => (o === pos ? null : o))}
      onDrop={(e) => {
        e.preventDefault();
        drop(pos);
      }}
      style={{
        height: 3,
        margin: '0 var(--space-2)',
        borderRadius: 2,
        background: over === pos ? 'var(--brand-strong)' : 'transparent',
      }}
    />
  );

  /** A folder's header and, when open, its features. */
  const folderBlock = (item: Extract<TreeItem, { kind: 'folder' }>) => {
    const { folder } = item;
    // The rollback bar never hides inside a closed folder.
    const holdsBar = item.members.some((m) => m.index === bar) && !filtering;
    const open = filtering || holdsBar || !closed.has(folder.id);
    const toggle = () =>
      setClosed((c) => {
        const next = new Set(c);
        if (!next.delete(folder.id)) next.add(folder.id);
        return next;
      });
    return (
      <div key={`${folder.id}:${item.run}`} role="group" aria-label={folder.name}>
        <div
          className="tree-row"
          style={{ display: 'flex', alignItems: 'center', borderRadius: 'var(--radius)' }}
        >
          <button
            type="button"
            data-ui-id={`tree.folder:${folder.name}`}
            aria-expanded={open}
            onClick={toggle}
            onDoubleClick={() => setRenamingFolder(folder.id)}
            onKeyDown={(e) => {
              if (e.key !== 'F2') return;
              e.preventDefault();
              setRenamingFolder(folder.id);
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
              color: 'var(--ink)',
              fontSize: 'var(--text-md)',
              fontWeight: 500,
            }}
          >
            <span
              style={{
                display: 'flex',
                transform: open ? 'none' : 'rotate(-90deg)',
                transition: 'transform .12s',
              }}
            >
              <Icon name="chevronDown" size={16} />
            </span>
            <Icon name="folder" size={18} />
            {renamingFolder !== folder.id && (
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {folder.name}
              </span>
            )}
            <span style={{ color: 'var(--muted)', fontSize: 'var(--text-xs)', fontWeight: 400 }}>
              {item.members.length}
            </span>
          </button>
          {renamingFolder === folder.id && (
            <RenameField
              name={folder.name}
              onDone={(name) => {
                setRenamingFolder(null);
                if (name !== null && name.trim() && name.trim() !== folder.name)
                  onRun(
                    [{ type: 'folder.set', id: folder.id, name: name.trim() }],
                    'Rename folder',
                  );
              }}
            />
          )}
          <span className="row-actions" style={{ display: 'flex', paddingRight: 'var(--space-1)' }}>
            <button
              type="button"
              className="btn ghost icon"
              style={{ width: 30, height: 30 }}
              data-ui-id={`tree.folder.remove:${folder.name}`}
              aria-label={`Remove folder ${folder.name}, keeping its features`}
              title="Remove folder (keeps the features)"
              onClick={() =>
                onRun([{ type: 'folder.set', id: folder.id, name: null }], 'Remove folder')
              }
            >
              <Icon name="close" />
            </button>
          </span>
        </div>
        {open && item.members.map((m) => row(m.feature, m.index, true))}
      </div>
    );
  };

  /** One feature row, with the rollback bar above it when it sits there. */
  const row = (f: Feature, i: number, inFolder: boolean) => {
    const st = status?.get(f.id);
    const rolled = i >= bar;
    const on = f.id === selected;
    const bad = st?.state === 'error';
    return (
      <div key={f.id} style={inFolder ? { marginLeft: 14 } : undefined}>
        {i === bar && !filtering && (
          <RollbackBar
            onDragStart={() => setDragging('rollback')}
            onDragEnd={() => setDragging(null)}
            onMove={(d) => onRollback(clamp(bar + d, part.features.length))}
          />
        )}
        <div
          className={on ? 'tree-row on' : 'tree-row'}
          onDragOver={(e) => {
            if (!dragging) return;
            const r = e.currentTarget.getBoundingClientRect();
            const pos = e.clientY < r.top + r.height / 2 ? i : i + 1;
            if (pointless(pos)) return setOver(null);
            e.preventDefault();
            setOver(pos);
          }}
          onDrop={(e) => {
            if (over === null) return;
            e.preventDefault();
            drop(over);
          }}
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            borderRadius: 'var(--radius)',
            background: on ? 'var(--bluetint)' : 'transparent',
            boxShadow: on ? 'inset 0 0 0 1px var(--sel)' : 'none',
            opacity: rolled || f.suppressed ? 0.55 : 1,
          }}
        >
          <button
            type="button"
            data-ui-id={`tree.feature:${f.name}`}
            aria-pressed={on}
            title={filtering ? undefined : 'Drag to reorder (Alt+↑ ↓)'}
            draggable={!filtering}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', f.name);
              setDragging(f.id);
            }}
            onDragEnd={() => (setDragging(null), setOver(null))}
            onClick={() => onSelect(f.id)}
            onDoubleClick={() => onEdit(f.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              onSelect(f.id);
              setMenu({ id: f.id, x: e.clientX, y: e.clientY });
            }}
            onKeyDown={(e) => {
              if (e.key === 'F2') {
                e.preventDefault();
                onSelect(f.id);
                setRenaming(f.id);
              } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                onSelect(f.id);
                setMenu({ id: f.id, x: r.left + 24, y: r.bottom });
              } else if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                onDelete(f.id);
              } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                const to = e.key === 'ArrowUp' ? i - 1 : i + 2;
                if (to >= 0 && to <= part.features.length) onMove(f.id, to);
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
              {renaming !== f.id && (
                <span
                  style={{
                    fontSize: 'var(--text-md)',
                    fontWeight: 500,
                    textDecoration: f.suppressed ? 'line-through' : 'none',
                  }}
                >
                  {f.name}
                  {notes(f.id) > 0 && (
                    <span
                      className="tree-badge"
                      data-ui-id={`tree.comments:${f.name}`}
                      title={`${notes(f.id)} open comment${notes(f.id) === 1 ? '' : 's'}`}
                    >
                      {notes(f.id)}
                    </span>
                  )}
                </span>
              )}
              <span
                style={{
                  fontSize: 'var(--text-xs)',
                  color: bad ? 'var(--redtext)' : 'var(--muted)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {bad
                  ? st.message
                  : st?.state === 'skipped'
                    ? st.message
                    : st?.state === 'ok' && st.note
                      ? st.note
                      : describeFeature(f)}
              </span>
            </span>
          </button>
          {renaming === f.id && (
            <RenameField
              name={f.name}
              onDone={(name) => {
                setRenaming(null);
                if (name !== null && name.trim() && name.trim() !== f.name) {
                  onRename(f.id, name.trim());
                  focusRow(name.trim());
                } else focusRow(f.name);
              }}
            />
          )}
          <span className="row-actions" style={{ display: 'flex', paddingRight: 'var(--space-1)' }}>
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
        {!filtering && gap(i + 1)}
      </div>
    );
  };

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
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
          {part.features.length} {part.features.length === 1 ? 'feature' : 'features'}
        </span>
      </div>
      {part.features.length > 0 && (
        <div style={{ padding: '0 var(--space-2) var(--space-2)' }}>
          <input
            type="search"
            className="tree-search"
            data-ui-id="tree.search"
            aria-label="Find features"
            placeholder="Find features"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          />
        </div>
      )}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          padding: '0 var(--space-2) var(--space-3)',
          overflowY: 'auto',
          flex: 1,
          minHeight: 0,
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
            fontSize: 'var(--text-md)',
          }}
        >
          <Icon name="plane" size={18} />
          <span style={{ flex: 1 }}>Origin and planes</span>
          {onToggleAxes && (
            <button
              type="button"
              className="btn ghost"
              data-ui-id="tree.axes"
              aria-pressed={axesShown}
              title={axesShown ? 'Hide the X, Y and Z axes' : 'Show the X, Y and Z axes'}
              onClick={onToggleAxes}
              style={{ height: 26, padding: '0 8px', fontSize: 'var(--text-sm)' }}
            >
              {axesShown ? 'Hide axes' : 'Axes'}
            </button>
          )}
        </div>
        {gap(0)}
        {items.map((item) =>
          item.kind === 'feature' ? row(item.feature, item.index, false) : folderBlock(item),
        )}
        {filtering && items.length === 0 && (
          <p style={{ margin: '8px 10px', color: 'var(--muted)', fontSize: 'var(--text-md)' }}>
            Nothing matches “{query.trim()}”.
          </p>
        )}
        {bar >= part.features.length && part.features.length > 0 && !filtering && (
          <RollbackBar
            onDragStart={() => setDragging('rollback')}
            onDragEnd={() => setDragging(null)}
            onMove={(d) => onRollback(clamp(bar + d, part.features.length))}
          />
        )}
      </div>
      {menu &&
        (() => {
          const at = part.features.findIndex((x) => x.id === menu.id);
          const f = part.features[at];
          if (!f) return null;
          const items: { id: string; label: string; act: () => void; danger?: boolean }[] = [
            ...(f.type === 'sketch'
              ? [{ id: 'edit', label: 'Edit sketch', act: () => onEdit(f.id) }]
              : []),
            { id: 'rename', label: 'Rename', act: () => setRenaming(f.id) },
            ...(at > 0 ? [{ id: 'up', label: 'Move up', act: () => onMove(f.id, at - 1) }] : []),
            ...(at < part.features.length - 1
              ? [{ id: 'down', label: 'Move down', act: () => onMove(f.id, at + 2) }]
              : []),
            ...(f.folder
              ? [
                  {
                    id: 'unfolder',
                    label: 'Take out of folder',
                    act: () =>
                      onRun(
                        [{ type: 'feature.folder', id: f.id, folder: null }],
                        'Take out of folder',
                      ),
                  },
                ]
              : [{ id: 'folder', label: 'New folder', act: () => newFolder(f) }]),
            ...(part.folders ?? [])
              .filter((x) => x.id !== f.folder)
              .map((x) => ({
                id: `folder:${x.name}`,
                label: `Move to ${x.name}`,
                act: () =>
                  onRun([{ type: 'feature.folder', id: f.id, folder: x.id }], `Move to ${x.name}`),
              })),
            {
              id: 'suppress',
              label: f.suppressed ? 'Unsuppress' : 'Suppress',
              act: () => onSuppress(f.id, !f.suppressed),
            },
            { id: 'delete', label: 'Delete', act: () => onDelete(f.id), danger: true },
          ];
          return (
            <RowMenu
              x={menu.x}
              y={menu.y}
              items={items}
              onClose={(restore) => {
                setMenu(null);
                if (restore) focusRow(f.name);
              }}
            />
          );
        })()}
      {children}
      <Variables part={part} onSet={onSetVariable} onRun={onRunVariables} />
    </aside>
  );
}

const KEYS: Record<string, string> = { rename: 'F2', up: 'Alt+↑', down: 'Alt+↓', delete: 'Del' };

/** Right-click menu for a feature row. Escape or a click elsewhere closes it. */
function RowMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: { id: string; label: string; act: () => void; danger?: boolean }[];
  onClose: (restoreFocus: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onClose = (restore: boolean) => close.current(restore);
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        const i = all.indexOf(document.activeElement as HTMLButtonElement);
        all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <div
      ref={ref}
      role="menu"
      data-ui-id="tree.menu"
      className="pop"
      style={{
        position: 'fixed',
        left: Math.min(x, window.innerWidth - 188),
        top: Math.min(y, window.innerHeight - items.length * 34 - 16),
        zIndex: 40,
        width: 180,
        padding: 6,
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        borderRadius: 'var(--radius)',
        boxShadow: '0 12px 32px rgba(22,33,58,.18)',
      }}
    >
      {items.map((it) => (
        <button
          key={it.id}
          role="menuitem"
          type="button"
          className="btn ghost"
          data-ui-id={`tree.menu.${it.id}`}
          onClick={() => {
            onClose(!['rename', 'delete', 'edit', 'folder'].includes(it.id));
            it.act();
          }}
          style={{
            width: '100%',
            height: 32,
            justifyContent: 'space-between',
            fontSize: 'var(--text-md)',
            color: it.danger ? 'var(--redtext)' : undefined,
          }}
        >
          {it.label}
          {KEYS[it.id] && (
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>{KEYS[it.id]}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Inline name editor: Enter keeps, Escape cancels, clicking away keeps. */
function RenameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [draft, setDraft] = useState(name);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      aria-label="Feature name"
      data-ui-id="tree.rename"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(draft)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(draft);
        else if (e.key === 'Escape') finish(null);
      }}
      style={{
        position: 'absolute',
        left: 38,
        top: 5,
        width: 'calc(100% - 120px)',
        height: 22,
        padding: '0 6px',
        fontSize: 'var(--text-md)',
        fontWeight: 500,
        border: '1px solid var(--sel)',
        borderRadius: 'var(--radius)',
        background: 'var(--surface)',
        color: 'var(--ink)',
      }}
    />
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
        gap: 'var(--space-2)',
        width: '100%',
        padding: '6px 8px',
        border: 0,
        background: 'transparent',
        cursor: 'grab',
      }}
    >
      <span style={{ flex: 1, height: 3, borderRadius: 2, background: 'var(--brand)' }} />
      <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--accenttext)' }}>
        Rollback
      </span>
    </button>
  );
}
