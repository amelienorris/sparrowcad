import { useState } from 'react';
import { loadCoeditPrefs, relayProblem, type Coedit, type CoeditPrefs } from '../coedit';
import { Icon } from './Icon';

const field = {
  height: 34,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius)',
  background: 'var(--surface)',
  padding: '0 8px',
  fontSize: 'var(--text-md)',
  width: '100%',
} as const;

const label = { display: 'grid', gap: 4, fontSize: 'var(--text-sm)', fontWeight: 600 } as const;

const STATUS: Record<Coedit['status'], string> = {
  off: '',
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting… your changes will go out when it’s back.',
  closed: 'Left',
};

/**
 * Co-edit: off until someone starts or joins. The note says what leaves the
 * computer, once, before anything does.
 */
export function CoeditPanel({
  coedit,
  canJoin,
  onClose,
}: {
  coedit: Coedit;
  /** Why joining would lose work, if it would; joining replaces this part. */
  canJoin: string | null;
  onClose: () => void;
}) {
  const [prefs, setPrefs] = useState<CoeditPrefs>(loadCoeditPrefs);
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const problem = prefs.relay ? relayProblem(prefs.relay) : null;
  const ready = !!prefs.relay && !problem && !!prefs.name.trim();
  const on = coedit.status !== 'off';
  return (
    <aside
      aria-label="Co-edit"
      data-ui-id="coedit"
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
        <strong style={{ fontSize: 'var(--text-lg)', flex: 1 }}>Co-edit</strong>
        <button
          className="btn ghost icon"
          data-ui-id="coedit.close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {coedit.notice && (
        <p role="alert" data-ui-id="coedit.notice" style={{ margin: 0, color: 'var(--redtext)' }}>
          {coedit.notice}
        </p>
      )}
      {!on && (
        <>
          <label style={label}>
            Relay
            <input
              data-ui-id="coedit.relay"
              placeholder="wss://relay.your-school.org"
              value={prefs.relay}
              onChange={(e) => setPrefs({ ...prefs, relay: e.target.value })}
              style={field}
            />
          </label>
          {problem && (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--redtext)', marginTop: -8 }}>
              {problem}
            </span>
          )}
          <label style={label}>
            Your name
            <input
              data-ui-id="coedit.name"
              maxLength={40}
              value={prefs.name}
              onChange={(e) => setPrefs({ ...prefs, name: e.target.value })}
              style={field}
            />
          </label>
          <label style={label}>
            Relay token, if it has one
            <input
              data-ui-id="coedit.token"
              type="password"
              value={prefs.token}
              onChange={(e) => setPrefs({ ...prefs, token: e.target.value })}
              style={field}
            />
          </label>
          <p
            data-ui-id="coedit.privacy"
            style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--muted)' }}
          >
            Your name and this part go to the relay while the session is on. Nothing is sent before
            you start or join.
          </p>
          <button
            className="btn cta"
            data-ui-id="coedit.start"
            disabled={!ready}
            onClick={() => {
              coedit.clearNotice();
              coedit.start(prefs);
            }}
          >
            Start with this part
          </button>
          <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
            <label style={{ ...label, flex: 1 }}>
              Room code
              <input
                data-ui-id="coedit.code"
                placeholder="ABCD-EFGH-JKLM"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                style={field}
              />
            </label>
            <button
              className="btn"
              data-ui-id="coedit.join"
              disabled={!ready || code.trim().length < 8 || !!canJoin}
              title={canJoin ?? undefined}
              onClick={() => {
                coedit.clearNotice();
                coedit.join(prefs, code);
              }}
            >
              Join
            </button>
          </div>
          {canJoin && code.trim().length >= 8 && (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)', marginTop: -8 }}>
              {canJoin}
            </span>
          )}
        </>
      )}
      {on && (
        <>
          <span
            data-ui-id="coedit.status"
            style={{
              fontSize: 'var(--text-sm)',
              color: coedit.status === 'live' ? 'var(--brand)' : 'var(--muted)',
              fontWeight: 600,
            }}
          >
            {STATUS[coedit.status]}
          </span>
          <div style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>Room code</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <code
                data-ui-id="coedit.room"
                style={{ flex: 1, fontSize: 'var(--text-lg)', letterSpacing: '0.04em' }}
              >
                {coedit.room}
              </code>
              <button
                className="btn"
                data-ui-id="coedit.copy"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(coedit.room ?? '')
                    .then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    })
                    .catch(() => {});
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
              Anyone with this code and the relay can edit this part.
            </span>
          </div>
          <div style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
              Here now ({coedit.peers.length})
            </span>
            <ul data-ui-id="coedit.peers" style={{ margin: 0, paddingLeft: 18 }}>
              {coedit.peers.map((p) => (
                <li key={p.id}>
                  {p.name}
                  {p.id === coedit.you ? ' (you)' : ''}
                </li>
              ))}
            </ul>
          </div>
          <button className="btn" data-ui-id="coedit.leave" onClick={coedit.leave}>
            Leave session
          </button>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
            Save keeps a copy on this computer, as always.
          </span>
        </>
      )}
    </aside>
  );
}
