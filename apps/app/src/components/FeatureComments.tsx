import { useState } from 'react';
import type { FeatureComment } from '@sparrowcad/core';
import { Icon } from './Icon';
import { whenLabel } from '../recovery';

/** The readable end of a generated face name, such as "side:l5". */
export const faceLabel = (name: string) => name.split('/').pop() ?? name;

/**
 * Review notes on one feature, saved in the file: a teacher's feedback, or a
 * reminder to yourself. A note can be pinned to the face last clicked.
 */
export function FeatureComments({
  comments,
  face,
  author,
  onAdd,
  onChange,
  onDelete,
}: {
  comments: readonly FeatureComment[];
  /** The face of this feature last clicked in the view, if any. */
  face: string | null;
  author: string;
  onAdd: (text: string, face: string | null, author: string) => boolean;
  onChange: (c: FeatureComment) => void;
  onDelete: (id: string) => void;
}) {
  const [text, setText] = useState('');
  const [name, setName] = useState(author);
  const [onFace, setOnFace] = useState(true);
  const submit = () => {
    if (!text.trim()) return;
    if (onAdd(text.trim(), onFace ? face : null, name.trim())) setText('');
  };
  return (
    <section
      data-ui-id="comments"
      aria-label="Comments"
      style={{
        padding: 'var(--space-4)',
        borderTop: '1px solid var(--line)',
        display: 'grid',
        gap: 'var(--space-2)',
      }}
    >
      <h3 className="eyebrow" style={{ margin: 0 }}>
        Comments
      </h3>
      {comments.map((c) => (
        <article
          key={c.id}
          data-ui-id={`comments.item.${c.id}`}
          className="comment"
          style={{ opacity: c.resolved ? 0.6 : 1 }}
        >
          <header>
            <strong>{c.author || 'Note'}</strong>
            <span>{whenLabel(Date.parse(c.at))}</span>
            {c.face && <span title={faceLabel(c.face)}>· on a face</span>}
          </header>
          <p style={{ textDecoration: c.resolved ? 'line-through' : 'none' }}>{c.text}</p>
          <footer>
            <button
              type="button"
              className="btn ghost"
              data-ui-id={`comments.resolve.${c.id}`}
              onClick={() => onChange({ ...c, resolved: c.resolved ? undefined : true })}
            >
              {c.resolved ? 'Reopen' : 'Resolve'}
            </button>
            <button
              type="button"
              className="btn ghost icon"
              data-ui-id={`comments.delete.${c.id}`}
              aria-label="Delete comment"
              title="Delete"
              onClick={() => onDelete(c.id)}
            >
              <Icon name="trash" />
            </button>
          </footer>
        </article>
      ))}
      <textarea
        data-ui-id="comments.text"
        aria-label="New comment"
        placeholder="Add a comment"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
        className="comment-input"
      />
      {face && (
        <label
          style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 'var(--text-sm)' }}
        >
          <input
            type="checkbox"
            data-ui-id="comments.onFace"
            checked={onFace}
            onChange={(e) => setOnFace(e.target.checked)}
          />
          Pin to the face you clicked
        </label>
      )}
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          data-ui-id="comments.author"
          aria-label="Your name"
          placeholder="Your name (optional)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="comment-input"
          style={{ flex: 1, minWidth: 0, height: 32 }}
        />
        <button
          type="button"
          className="btn cta"
          data-ui-id="comments.add"
          disabled={!text.trim()}
          onClick={submit}
        >
          Add
        </button>
      </div>
    </section>
  );
}
