import { useEffect, useRef, useState } from 'react';
import { askTutor, tutorError, useTutorKey, type TutorTurn } from '../tutor/client';
import { parseReply } from '../tutor/context';
import { Icon } from './Icon';

/** Briefly rings a control the tutor pointed at. */
function pulse(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-ui-id="${CSS.escape(id)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  el.classList.remove('tutor-pulse');
  void el.offsetWidth;
  el.classList.add('tutor-pulse');
  setTimeout(() => el.classList.remove('tutor-pulse'), 2600);
  return true;
}

/**
 * The tutor: hints about the part on screen, from Claude. Off until someone
 * adds their own API key; then questions and a short description of the part
 * go from this browser to Anthropic, and nowhere else.
 */
export function TutorPanel({
  scene,
  suggestions,
  onClose,
}: {
  /** Builds the description of the part when a question is sent. */
  scene: () => string;
  suggestions: string[];
  onClose: () => void;
}) {
  const [apiKey, setApiKey] = useTutorKey();
  const [draftKey, setDraftKey] = useState('');
  const [turns, setTurns] = useState<TutorTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [streaming, setStreaming] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, streaming]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || !apiKey || streaming !== null) return;
    setQuestion('');
    setProblem(null);
    setStreaming('');
    const ctl = new AbortController();
    abort.current = ctl;
    const before = turns;
    setTurns([...before, { role: 'user', text }]);
    try {
      const { reply, sent } = await askTutor(
        apiKey,
        before,
        text,
        scene(),
        setStreaming,
        ctl.signal,
      );
      setTurns([...before, { role: 'user', text, sent }, { role: 'assistant', text: reply }]);
    } catch (e) {
      if (ctl.signal.aborted) return;
      setTurns(before);
      setQuestion(text);
      setProblem(tutorError(e));
    } finally {
      setStreaming(null);
      input.current?.focus();
    }
  };

  const turnOff = () => {
    abort.current?.abort();
    setApiKey(null);
    setTurns([]);
    setProblem(null);
  };

  return (
    <aside
      aria-label="Tutor"
      data-ui-id="tutor"
      style={{
        position: 'absolute',
        // Below the header, so its tutor button stays in reach.
        top: 52,
        right: 0,
        bottom: 0,
        width: 360,
        maxWidth: '100%',
        zIndex: 22,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface)',
        borderLeft: '1px solid var(--line)',
        boxShadow: '-12px 0 32px rgba(22,33,58,.12)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '10px 12px 10px 16px',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <Icon name="tutor" />
        <strong style={{ fontSize: 'var(--text-md)' }}>Tutor</strong>
        <div style={{ flex: 1 }} />
        {apiKey && (
          <button className="btn ghost" data-ui-id="tutor.off" onClick={turnOff}>
            Turn off
          </button>
        )}
        <button
          className="btn ghost icon"
          data-ui-id="tutor.close"
          aria-label="Close tutor"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>

      {!apiKey ? (
        <form
          style={{ padding: 16, display: 'grid', gap: 12, fontSize: 'var(--text-md)' }}
          onSubmit={(e) => {
            e.preventDefault();
            const k = draftKey.trim();
            if (k) {
              setApiKey(k);
              setDraftKey('');
            }
          }}
        >
          <p style={{ margin: 0 }}>Ask about your part and get hints, not answers.</p>
          <p style={{ margin: 0, color: 'var(--muted)' }} data-ui-id="tutor.privacy">
            Off until you add a Claude API key. When on, your question and a short description of
            this part (features, sizes, errors) go to Anthropic. No files or names.
          </p>
          <label style={{ display: 'grid', gap: 6, fontWeight: 500 }}>
            Claude API key
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-ui-id="tutor.key"
              placeholder="sk-ant-…"
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              style={{ height: 36 }}
            />
          </label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="submit"
              className="btn cta"
              data-ui-id="tutor.on"
              disabled={!draftKey.trim()}
            >
              Turn on tutor
            </button>
            <a
              href="https://platform.claude.com/"
              target="_blank"
              rel="noreferrer"
              data-ui-id="tutor.getkey"
              style={{ color: 'var(--accenttext)' }}
            >
              Get a key
            </a>
          </div>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
            The key stays in this browser. Usage is billed to its Claude Console account (18+), so a
            teacher or parent can set it up.
          </p>
        </form>
      ) : (
        <>
          <div
            role="log"
            aria-live="polite"
            data-ui-id="tutor.log"
            style={{
              flex: 1,
              minHeight: 0,
              overflow: 'auto',
              padding: 16,
              display: 'grid',
              alignContent: 'start',
              gap: 10,
              fontSize: 'var(--text-md)',
            }}
          >
            {turns.length === 0 && streaming === null && (
              <div style={{ display: 'grid', gap: 8 }}>
                <span style={{ color: 'var(--muted)' }}>Stuck? Ask anything about this part.</span>
                {suggestions.map((s, i) => (
                  <button
                    key={s}
                    className="btn ghost"
                    data-ui-id={`tutor.suggest:${i}`}
                    style={{ justifySelf: 'start', textAlign: 'left' }}
                    onClick={() => void ask(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {turns.map((t, i) => (
              <Bubble key={i} turn={t} onShow={(id) => setMissing(pulse(id) ? null : id)} />
            ))}
            {streaming !== null && (
              <Bubble
                turn={{ role: 'assistant', text: streaming || '…' }}
                onShow={(id) => setMissing(pulse(id) ? null : id)}
              />
            )}
            {missing && (
              <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
                That button is not on screen right now.
              </span>
            )}
            <div ref={end} />
          </div>
          <form
            style={{ padding: 12, borderTop: '1px solid var(--line)', display: 'grid', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            {problem && (
              <span role="alert" data-ui-id="tutor.error" style={{ color: 'var(--redtext)' }}>
                {problem}
              </span>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <textarea
                ref={input}
                data-ui-id="tutor.question"
                aria-label="Ask the tutor"
                placeholder="Ask the tutor"
                rows={2}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void ask(question);
                  }
                }}
                style={{ flex: 1, resize: 'none', padding: 8, font: 'inherit' }}
              />
              <button
                type="submit"
                className="btn cta"
                data-ui-id="tutor.send"
                disabled={!question.trim() || streaming !== null}
              >
                Ask
              </button>
            </div>
          </form>
        </>
      )}
    </aside>
  );
}

function Bubble({ turn, onShow }: { turn: TutorTurn; onShow: (id: string) => void }) {
  const mine = turn.role === 'user';
  return (
    <div
      data-ui-id={mine ? 'tutor.asked' : 'tutor.reply'}
      style={{
        justifySelf: mine ? 'end' : 'start',
        maxWidth: '88%',
        padding: '8px 12px',
        borderRadius: 'var(--radius)',
        background: mine ? 'var(--minttint)' : 'var(--soft)',
        whiteSpace: 'pre-wrap',
        lineHeight: 1.45,
      }}
    >
      {mine
        ? turn.text
        : parseReply(turn.text).map((p, i) =>
            'show' in p ? (
              <button
                key={i}
                className="btn ghost"
                data-ui-id={`tutor.show:${p.show}`}
                onClick={() => onShow(p.show)}
                style={{
                  display: 'inline-flex',
                  padding: '0 6px',
                  height: 22,
                  margin: '0 2px',
                  color: 'var(--accenttext)',
                  border: '1px solid var(--line)',
                }}
              >
                {p.label}
              </button>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )}
    </div>
  );
}
