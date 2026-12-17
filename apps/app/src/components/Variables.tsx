import { useEffect, useState } from 'react';
import { evaluateVariables, type Variable } from '@sparrowcad/core';
import { Icon } from './Icon';

interface Props {
  variables: readonly Variable[];
  /** Adds, changes or (with null) deletes a variable. Returns false when refused. */
  onSet: (name: string, expr: string | null) => boolean;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * Named values for the part, under the feature tree. Settings and sketch
 * dimensions can then be typed as expressions such as "width / 2".
 */
export function Variables({ variables, onSet }: Props) {
  const [open, setOpen] = useState(variables.length > 0);
  const [adding, setAdding] = useState(false);
  const values = evaluateVariables(variables).values;
  useEffect(() => {
    if (variables.length) setOpen(true);
  }, [variables.length]);

  return (
    <section
      data-ui-id="variables"
      aria-label="Variables"
      style={{
        borderTop: '1px solid var(--line)',
        padding: '8px 8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        maxHeight: '40%',
        overflowY: 'auto',
        flex: 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button
          type="button"
          className="btn ghost"
          data-ui-id="variables.toggle"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          style={{ flex: 1, justifyContent: 'flex-start', height: 30, padding: '0 8px' }}
        >
          <span className="eyebrow">Variables</span>
          {variables.length > 0 && (
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', marginLeft: 6 }}>
              {variables.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className="btn ghost icon"
          data-ui-id="variables.add"
          aria-label="Add variable"
          title="Add variable"
          onClick={() => {
            setOpen(true);
            setAdding(true);
          }}
          style={{ width: 30, height: 30 }}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
      {open &&
        variables.map((v) => (
          <VariableRow
            key={v.name}
            name={v.name}
            expr={v.expr}
            value={values?.get(v.name)}
            onCommit={(expr) => onSet(v.name, expr)}
            onDelete={() => onSet(v.name, null)}
          />
        ))}
      {open && adding && (
        <NewVariable
          taken={variables.map((v) => v.name)}
          onDone={(name, expr) => {
            if (name === null) return setAdding(false);
            if (onSet(name, expr)) setAdding(false);
          }}
        />
      )}
      {open && !variables.length && !adding && (
        <p style={{ margin: '2px 10px 4px', fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
          Name a size once, then type it anywhere a number goes.
        </p>
      )}
    </section>
  );
}

const field = {
  height: 28,
  padding: '0 6px',
  border: '1px solid var(--line)',
  borderRadius: 6,
  background: 'var(--surface)',
  fontSize: 'var(--text-sm)',
  minWidth: 0,
} as const;

function VariableRow({
  name,
  expr,
  value,
  onCommit,
  onDelete,
}: {
  name: string;
  expr: string;
  value: number | undefined;
  onCommit: (expr: string) => boolean;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(expr);
  useEffect(() => setDraft(expr), [expr]);
  const finish = () => {
    const next = draft.trim();
    if (!next || next === expr || !onCommit(next)) setDraft(expr);
  };
  const plain = Number.isFinite(Number(expr));
  return (
    <div
      className="tree-row"
      data-ui-id={`variables.row:${name}`}
      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px 2px 10px' }}
    >
      <span
        style={{
          fontSize: 'var(--text-sm)',
          fontWeight: 600,
          width: 72,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        title={name}
      >
        {name}
      </span>
      <input
        aria-label={`${name} value`}
        data-ui-id={`variables.expr:${name}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setDraft(expr);
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
        }}
        style={{ ...field, flex: 1 }}
      />
      {!plain && value !== undefined && (
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>= {fmt(value)}</span>
      )}
      <span className="row-actions">
        <button
          type="button"
          className="btn ghost icon"
          data-ui-id={`variables.delete:${name}`}
          aria-label={`Delete ${name}`}
          title="Delete"
          onClick={onDelete}
          style={{ width: 26, height: 26 }}
        >
          <Icon name="trash" size={14} />
        </button>
      </span>
    </div>
  );
}

function NewVariable({
  taken,
  onDone,
}: {
  taken: string[];
  onDone: (name: string | null, expr: string) => void;
}) {
  let n = 1;
  while (taken.includes(`size${n}`)) n++;
  const [name, setName] = useState(`size${n}`);
  const [expr, setExpr] = useState('10');
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') onDone(name.trim(), expr.trim());
    if (e.key === 'Escape') onDone(null, '');
  };
  return (
    <div
      data-ui-id="variables.new"
      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px 2px 10px' }}
      onBlur={(e) => {
        // Leaving the row keeps a finished entry, like pressing Enter.
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          onDone(name.trim() || null, expr.trim());
      }}
    >
      <input
        autoFocus
        aria-label="New variable name"
        data-ui-id="variables.new.name"
        value={name}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={keys}
        style={{ ...field, width: 72, fontWeight: 600 }}
      />
      <input
        aria-label="New variable value"
        data-ui-id="variables.new.expr"
        value={expr}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setExpr(e.target.value)}
        onKeyDown={keys}
        style={{ ...field, flex: 1 }}
      />
    </div>
  );
}
