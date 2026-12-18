import {
  CHALLENGES,
  createClassPack,
  markWork,
  marksToCsv,
  packChallenges,
  readSpcad,
  type ClassPack,
  type Mark,
  type Rebuilder,
} from '@sparrowcad/core';
import { useEffect, useRef, useState } from 'react';
import { CLASS_EXTENSION, classLink, readClassFile } from '../classroom';
import { EXPORT_TYPES, safeName, saveFile } from '../files';
import { canShare } from '../share';
import { Icon } from './Icon';

type Tab = 'make' | 'mark' | 'join';

/**
 * Classroom: make a class pack to share, mark handed-in parts, or join a
 * class from a file. Everything happens on this computer.
 */
export function ClassroomView({
  rebuilder,
  joined,
  onJoin,
  onClose,
}: {
  rebuilder: Rebuilder;
  joined: ClassPack | null;
  onJoin: (p: ClassPack | null) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>('make');
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Classroom"
      data-ui-id="classroom"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 25,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--ground)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 16px',
          borderBottom: '1px solid var(--line)',
          background: 'var(--surface)',
        }}
      >
        <Icon name="classroom" />
        <strong style={{ fontSize: 'var(--text-md)', marginRight: 8 }}>Classroom</strong>
        <div role="tablist" aria-label="Classroom" style={{ display: 'flex', gap: 4 }}>
          {(
            [
              ['make', 'Make a class'],
              ['mark', 'Mark work'],
              ['join', 'Join a class'],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? 'btn' : 'btn ghost'}
              data-ui-id={`classroom.tab.${t}`}
              onClick={() => setTab(t)}
            >
              {label}
            </button>
          ))}
        </div>
        <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)', marginLeft: 8 }}>
          No accounts. Files stay on this computer.
        </span>
        <div style={{ flex: 1 }} />
        <button
          ref={closeRef}
          className="btn ghost icon"
          data-ui-id="classroom.close"
          aria-label="Close classroom"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 24 }}>
        <div style={{ maxWidth: 760, margin: '0 auto', display: 'grid', gap: 16 }}>
          {tab === 'make' ? (
            <MakeClass />
          ) : tab === 'mark' ? (
            <MarkWork rebuilder={rebuilder} joined={joined} />
          ) : (
            <JoinClass joined={joined} onJoin={onJoin} />
          )}
        </div>
      </div>
    </div>
  );
}

const card: React.CSSProperties = {
  padding: 16,
  borderRadius: 'var(--radius)',
  background: 'var(--surface)',
  border: '1px solid var(--line)',
  display: 'grid',
  gap: 12,
  fontSize: 'var(--text-md)',
};

function MakeClass() {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>(['block', 'tag', 'washer']);
  const [status, setStatus] = useState<string | null>(null);
  let pack: ClassPack | null = null;
  let problem: string | null = null;
  try {
    pack = createClassPack(name, picked);
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const copy = async () => {
    if (!pack) return;
    try {
      await navigator.clipboard.writeText(classLink(pack, location.href));
      setStatus('Class link copied. Send it to your students.');
    } catch {
      setStatus('Could not copy. Save the class file instead.');
    }
  };
  const save = async () => {
    if (!pack) return;
    const saved = await saveFile(
      JSON.stringify(pack, null, 2),
      `${safeName(pack.name)}${CLASS_EXTENSION}`,
      'application/json',
      EXPORT_TYPES.spclass,
    );
    if (saved) setStatus(`Saved ${saved.name}`);
  };
  return (
    <section style={card} aria-label="Make a class">
      <label style={{ display: 'grid', gap: 6, fontWeight: 500 }}>
        Class name
        <input
          data-ui-id="classroom.name"
          value={name}
          placeholder="Year 9 Design"
          onChange={(e) => setName(e.target.value)}
          style={{ height: 36 }}
        />
      </label>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 6 }}>
        <legend style={{ fontWeight: 500, marginBottom: 6 }}>Challenges, in order</legend>
        {CHALLENGES.map((c) => (
          <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
            <input
              type="checkbox"
              data-ui-id={`classroom.pick:${c.id}`}
              checked={picked.includes(c.id)}
              onChange={(e) =>
                setPicked((p) => (e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id)))
              }
            />
            <span>
              <strong>{c.name}</strong> <span style={{ color: 'var(--muted)' }}>{c.brief}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {canShare() && (
          <button
            className="btn cta"
            data-ui-id="classroom.copy"
            disabled={!pack}
            onClick={() => void copy()}
          >
            Copy class link
          </button>
        )}
        <button
          className="btn"
          data-ui-id="classroom.save"
          disabled={!pack}
          onClick={() => void save()}
        >
          Save class file
        </button>
        <span
          role="status"
          data-ui-id="classroom.status"
          style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}
        >
          {status ?? (name.trim() ? problem : null)}
        </span>
      </div>
    </section>
  );
}

function MarkWork({ rebuilder, joined }: { rebuilder: Rebuilder; joined: ClassPack | null }) {
  const options = joined ? packChallenges(joined) : CHALLENGES;
  const [challengeId, setChallengeId] = useState(options[0]!.id);
  const challenge = CHALLENGES.find((c) => c.id === challengeId)!;
  const [marks, setMarks] = useState<Mark[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const mark = async (files: FileList) => {
    setBusy(true);
    setMarks([]);
    setErrors([]);
    const out: Mark[] = [];
    const bad: string[] = [];
    for (const file of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
      try {
        const { doc } = readSpcad(new Uint8Array(await file.arrayBuffer()));
        out.push(await markWork(file.name, doc, challenge, rebuilder));
        setMarks([...out]);
      } catch (e) {
        bad.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setErrors(bad);
    setBusy(false);
  };
  const csv = async () => {
    if (!marks?.length) return;
    await saveFile(
      marksToCsv(challenge, marks),
      `${safeName(challenge.name)} marks.csv`,
      'text/csv',
      EXPORT_TYPES.csv,
    );
  };
  const done = marks?.filter((m) => m.done).length ?? 0;

  return (
    <section style={card} aria-label="Mark work">
      <label style={{ display: 'grid', gap: 6, fontWeight: 500 }}>
        Challenge
        <select
          data-ui-id="classroom.challenge"
          value={challengeId}
          onChange={(e) => {
            setChallengeId(e.target.value);
            setMarks(null);
          }}
          style={{ height: 36 }}
        >
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          className="btn cta"
          data-ui-id="classroom.files"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          Choose handed-in files
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept=".spcad"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void mark(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          className="btn"
          data-ui-id="classroom.csv"
          disabled={busy || !marks?.length}
          onClick={() => void csv()}
        >
          Download marks
        </button>
        {busy && (
          <span role="status" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="spinner" aria-hidden /> Marking…
          </span>
        )}
        {!busy && marks && (
          <span role="status" data-ui-id="classroom.summary" style={{ color: 'var(--muted)' }}>
            {done} of {marks.length} done
          </span>
        )}
      </div>
      {marks && marks.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table
            data-ui-id="classroom.marks"
            style={{ borderCollapse: 'collapse', width: '100%', fontSize: 'var(--text-sm)' }}
          >
            <thead>
              <tr>
                {[
                  'File',
                  'Part',
                  ...marks[0]!.checks.map((c) => c.text.replace(/ \(now .*\)$/, '')),
                  'Broken',
                ].map((h) => (
                  <th
                    key={h}
                    style={{
                      textAlign: 'left',
                      padding: '6px 8px',
                      borderBottom: '1px solid var(--line)',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {marks.map((m) => (
                <tr
                  key={m.file}
                  data-done={m.done}
                  style={{ background: m.done ? 'var(--minttint)' : undefined }}
                >
                  <td style={{ padding: '6px 8px' }}>{m.file}</td>
                  <td style={{ padding: '6px 8px' }}>{m.part}</td>
                  {m.checks.map((c, i) => (
                    <td key={i} style={{ padding: '6px 8px' }} title={c.text}>
                      {c.met ? '✓' : '✗'}
                      <span className="sr-only">{c.met ? 'met' : 'not met'}</span>
                    </td>
                  ))}
                  <td style={{ padding: '6px 8px', color: 'var(--redtext)' }}>
                    {m.broken.join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {errors.length > 0 && (
        <div role="alert" style={{ color: 'var(--redtext)', fontSize: 'var(--text-sm)' }}>
          {errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
    </section>
  );
}

function JoinClass({
  joined,
  onJoin,
}: {
  joined: ClassPack | null;
  onJoin: (p: ClassPack | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <section style={card} aria-label="Join a class">
      {joined ? (
        <>
          <span data-ui-id="classroom.joined">
            You're in <strong>{joined.name}</strong>. Its challenges are first under Skills →
            Challenges.
          </span>
          <button
            className="btn"
            data-ui-id="classroom.leave"
            style={{ justifySelf: 'start' }}
            onClick={() => onJoin(null)}
          >
            Leave class
          </button>
        </>
      ) : (
        <span>Open the class link from your teacher, or a class file they sent.</span>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button
          className="btn"
          data-ui-id="classroom.joinfile"
          onClick={() => input.current?.click()}
        >
          Open class file
        </button>
        <input
          ref={input}
          type="file"
          accept={CLASS_EXTENSION}
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              onJoin(readClassFile(await f.text()));
              setError(null);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        />
        {error && (
          <span role="alert" style={{ color: 'var(--redtext)' }}>
            {error}
          </span>
        )}
      </div>
    </section>
  );
}
