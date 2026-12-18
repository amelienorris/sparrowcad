import { useState } from 'react';
import {
  PART_MATERIALS,
  bomCsv,
  partsList,
  type Assembly,
  type Command,
  type Id,
  type PartProperties,
} from '@sparrowcad/core';
import { EXPORT_TYPES, safeName, saveFile } from '../files';
import { Icon } from './Icon';

const field = {
  height: 32,
  border: '1px solid var(--line)',
  borderRadius: 8,
  background: 'var(--surface)',
  padding: '0 8px',
  fontSize: 'var(--text-md)',
  width: '100%',
  minWidth: 0,
} as const;

/** Suggestions for the material fields; any other name can be typed. */
export function MaterialList() {
  return (
    <datalist id="part-materials">
      {PART_MATERIALS.map((m) => (
        <option key={m.name} value={m.name} />
      ))}
    </datalist>
  );
}

/** A text field that commits on blur or Enter, and only when changed. */
function Field({
  uiId,
  label,
  value,
  placeholder,
  list,
  onCommit,
}: {
  uiId: string;
  label: string;
  value: string;
  placeholder?: string;
  list?: string;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      data-ui-id={uiId}
      aria-label={label}
      placeholder={placeholder}
      list={list}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(null);
      }}
      style={field}
    />
  );
}

/** Part number, description and material for the part being edited. */
export function PartPropsForm({
  props,
  onSet,
}: {
  props: PartProperties | undefined;
  onSet: (p: PartProperties) => void;
}) {
  const p = props ?? {};
  const row = (key: keyof PartProperties, label: string, placeholder: string, list?: string) => (
    <label style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
      {label}
      <Field
        uiId={`part.${key}`}
        label={label}
        value={p[key] ?? ''}
        placeholder={placeholder}
        list={list}
        onCommit={(v) => onSet({ ...p, [key]: v })}
      />
    </label>
  );
  return (
    <div data-ui-id="part.properties" style={{ display: 'grid', gap: 10 }}>
      <MaterialList />
      {row('number', 'Part number', 'SC-001')}
      {row('description', 'Description', 'What it is')}
      {row('material', 'Material', 'PLA', 'part-materials')}
    </div>
  );
}

/**
 * The parts list of an assembly, editable in place: number, description and
 * material per part, a material for every checked part at once, and a CSV.
 */
export function BomPanel({
  asm,
  docName,
  run,
  onError,
}: {
  asm: Assembly;
  docName: string;
  run: (c: Command | Command[], label?: string) => boolean;
  onError: (m: string) => void;
}) {
  const rows = partsList(asm);
  const [checked, setChecked] = useState<Set<Id>>(new Set());
  const [material, setMaterial] = useState('');
  const set = (id: Id, p: PartProperties) =>
    run({ type: 'properties.set', component: id, properties: p }, 'Edit part properties');
  const all = checked.size === asm.components.length && checked.size > 0;
  const exportCsv = async () => {
    try {
      await saveFile(
        bomCsv(rows),
        `${safeName(docName)} parts list.csv`,
        'text/csv',
        EXPORT_TYPES.csv,
      );
    } catch (e) {
      onError(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <div data-ui-id="bom" style={{ display: 'grid', gap: 12 }}>
      <MaterialList />
      <div>
        <div className="eyebrow">Parts list</div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 600 }}>
          {asm.components.length} {asm.components.length === 1 ? 'part' : 'parts'}
        </div>
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-sm)' }}>
        <input
          type="checkbox"
          data-ui-id="bom.checkAll"
          checked={all}
          onChange={() => setChecked(all ? new Set() : new Set(asm.components.map((c) => c.id)))}
        />
        Select all
      </label>
      {asm.components.map((c, i) => {
        const p = c.part.properties ?? {};
        const row = rows[i]!;
        return (
          <div
            key={c.id}
            data-ui-id={`bom.row:${c.name}`}
            style={{
              display: 'grid',
              gap: 6,
              padding: 10,
              border: '1px solid var(--line)',
              borderRadius: 10,
            }}
          >
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
              <input
                type="checkbox"
                data-ui-id={`bom.check:${c.name}`}
                checked={checked.has(c.id)}
                onChange={() => {
                  const next = new Set(checked);
                  if (!next.delete(c.id)) next.add(c.id);
                  setChecked(next);
                }}
              />
              <span style={{ flex: 1 }}>{c.name}</span>
              <span style={{ color: 'var(--muted)', fontWeight: 400 }}>× {row.qty}</span>
            </label>
            <Field
              uiId={`bom.number:${c.name}`}
              label={`${c.name} part number`}
              placeholder="Part number"
              value={p.number ?? ''}
              onCommit={(number) => set(c.id, { ...p, number })}
            />
            <Field
              uiId={`bom.description:${c.name}`}
              label={`${c.name} description`}
              placeholder={row.description ?? 'Description'}
              value={p.description ?? ''}
              onCommit={(description) => set(c.id, { ...p, description })}
            />
            <Field
              uiId={`bom.material:${c.name}`}
              label={`${c.name} material`}
              placeholder="Material"
              list="part-materials"
              value={p.material ?? ''}
              onCommit={(m) => set(c.id, { ...p, material: m })}
            />
          </div>
        );
      })}
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          data-ui-id="bom.bulkMaterial"
          aria-label="Material for the checked parts"
          placeholder="Material for checked"
          list="part-materials"
          value={material}
          onChange={(e) => setMaterial(e.target.value)}
          style={field}
        />
        <button
          className="btn"
          data-ui-id="bom.applyMaterial"
          disabled={!checked.size || !material.trim()}
          onClick={() => {
            const list: Command[] = asm.components
              .filter((c) => checked.has(c.id))
              .map((c) => ({
                type: 'properties.set',
                component: c.id,
                properties: { ...c.part.properties, material },
              }));
            if (run(list, `Set material for ${list.length} parts`)) setMaterial('');
          }}
        >
          Apply
        </button>
      </div>
      <button
        className="btn ghost"
        data-ui-id="bom.csv"
        style={{ border: '1px solid var(--line)' }}
        onClick={() => void exportCsv()}
      >
        <Icon name="download" /> Export CSV
      </button>
    </div>
  );
}
