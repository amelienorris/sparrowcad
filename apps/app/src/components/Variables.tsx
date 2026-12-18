import { useEffect, useState } from 'react';
import {
  currentValues,
  evaluateVariables,
  switchVariant,
  variantHolds,
  type Command,
  type Part,
} from '@sparrowcad/core';
import { Icon } from './Icon';

interface Props {
  part: Part;
  /** Adds, changes or (with null) deletes a variable. Returns false when refused. */
  onSet: (name: string, expr: string | null) => boolean;
  /** Runs commands as one undo step, variables settled. Returns false when refused. */
  onRun: (commands: Command[], label: string) => boolean;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * Named values for the part, under the feature tree. Settings and sketch
 * dimensions can then be typed as expressions such as "width / 2".
 */
export function Variables({ part, onSet, onRun }: Props) {
  const variables = part.variables ?? [];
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
      {open && variables.length > 0 && <Variants part={part} onRun={onRun} />}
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
  borderRadius: 'var(--radius)',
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

/**
 * Named sets of values, such as Small and Large: pick one to switch the
 * whole part over, or save the values as they stand.
 */
function Variants({
  part,
  onRun,
}: {
  part: Part;
  onRun: (commands: Command[], label: string) => boolean;
}) {
  const list = part.variants ?? [];
  const active = part.variant ?? '';
  const [naming, setNaming] = useState<string | null>(null);
  const changed = !!active && !variantHolds(part, active);
  const save = (name: string) => {
    const n = name.trim();
    if (!n) return setNaming(null);
    const label = list.some((v) => v.name === n) ? `Update ${n}` : `Save variant ${n}`;
    if (
      onRun(
        [
          { type: 'variant.set', name: n, values: currentValues(part) },
          { type: 'variant.use', name: n },
        ],
        label,
      )
    )
      setNaming(null);
  };
  return (
    <div data-ui-id="variants" style={{ display: 'grid', gap: 4, padding: '2px 4px 6px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, width: 72 }}>Variant</span>
        {naming !== null ? (
          <input
            autoFocus
            aria-label="Variant name"
            data-ui-id="variants.name"
            value={naming}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setNaming(e.target.value)}
            onBlur={() => save(naming)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save(naming);
              if (e.key === 'Escape') setNaming(null);
            }}
            style={{ ...field, flex: 1 }}
          />
        ) : list.length ? (
          <select
            aria-label="Variant"
            data-ui-id="variants.pick"
            value={active}
            onChange={(e) => {
              const name = e.target.value;
              if (name) onRun(switchVariant(part, name), `Switch to ${name}`);
            }}
            style={{ ...field, flex: 1 }}
          >
            {!active && <option value="">Pick one</option>}
            {list.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        ) : (
          <span style={{ flex: 1, fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
            None yet
          </span>
        )}
        {naming === null && (
          <button
            type="button"
            className="btn ghost icon"
            data-ui-id="variants.add"
            aria-label="Save these values as a variant"
            title="Save these values as a variant"
            onClick={() => {
              let n = list.length + 1;
              while (list.some((v) => v.name === `Variant ${n}`)) n++;
              setNaming(list.length ? `Variant ${n}` : 'Standard');
            }}
            style={{ width: 26, height: 26 }}
          >
            <Icon name="plus" size={14} />
          </button>
        )}
        {naming === null && active && (
          <button
            type="button"
            className="btn ghost icon"
            data-ui-id="variants.delete"
            aria-label={`Delete variant ${active}`}
            title={`Delete variant ${active}`}
            onClick={() =>
              onRun(
                [{ type: 'variant.set', name: active, values: null }],
                `Delete variant ${active}`,
              )
            }
            style={{ width: 26, height: 26 }}
          >
            <Icon name="trash" size={14} />
          </button>
        )}
      </div>
      {changed && naming === null && (
        <div
          data-ui-id="variants.changed"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            paddingLeft: 78,
            fontSize: 'var(--text-xs)',
            color: 'var(--muted)',
          }}
        >
          Changed
          <button
            type="button"
            className="btn ghost"
            data-ui-id="variants.update"
            onClick={() => save(active)}
            style={{
              height: 22,
              padding: '0 6px',
              fontSize: 'var(--text-xs)',
              whiteSpace: 'nowrap',
            }}
          >
            Update {active}
          </button>
        </div>
      )}
    </div>
  );
}
