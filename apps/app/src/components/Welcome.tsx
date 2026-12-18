import { Icon, type IconName } from './Icon';
import { useEffect, useState } from 'react';
import type { Experience, MousePreset, Prefs, Theme } from '../prefs';
import { Logo, ThemeToggle } from './ThemeToggle';

const LEVELS: { id: Experience; title: string; desc: string; icon: IconName }[] = [
  {
    id: 'new',
    title: 'Brand new',
    desc: 'Never used CAD',
    icon: 'start',
  },
  {
    id: 'tried',
    title: 'Tried it a bit',
    desc: 'A class or a few tutorials',
    icon: 'sketch',
  },
  {
    id: 'comfy',
    title: 'Comfortable',
    desc: 'Built parts on my own',
    icon: 'extrude',
  },
  {
    id: 'expert',
    title: 'Expert',
    desc: 'Use CAD for work',
    icon: 'expert',
  },
];

const PRESETS: { id: MousePreset; title: string; desc: string; orbit: string; pan: string }[] = [
  {
    id: 'sparrow',
    title: 'SparrowCAD default',
    desc: 'Best on a trackpad',
    orbit: 'Left drag',
    pan: 'Right drag',
  },
  {
    id: 'classic',
    title: 'Classic desktop CAD',
    desc: 'Like most school and pro CAD',
    orbit: 'Middle drag',
    pan: 'Shift + middle',
  },
];

/** First launch: one question, no account. Everything can change later in settings. */
export function Welcome({
  prefs,
  onDone,
  onTheme,
}: {
  prefs: Prefs;
  onDone: (p: Partial<Prefs>) => void;
  onTheme: (t: Theme) => void;
}) {
  const [step, setStep] = useState(0);
  const [level, setLevel] = useState<Experience | null>(prefs.experience);
  const [mouse, setMouse] = useState<MousePreset>(prefs.mouse);
  const pro = level === 'comfy' || level === 'expert';
  const finish = () => onDone({ experience: level ?? 'new', mouse });
  // Opened again from settings: Close keeps the current choices.
  const reopened = prefs.experience !== null;
  useEffect(() => {
    if (!reopened) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onDone({});
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reopened, onDone]);

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <header
        style={{
          height: 64,
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-3)',
          padding: '0 var(--space-6)',
        }}
      >
        <Logo theme={prefs.theme} size={38} />
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 18 }}>
          SparrowCAD
        </span>
        <button
          className="btn ghost"
          style={{ marginLeft: 'auto' }}
          data-ui-id="welcome.skip"
          title={reopened ? 'Close (Esc)' : undefined}
          onClick={() => (reopened ? onDone({}) : onDone({ experience: level ?? 'new', mouse }))}
        >
          {reopened ? 'Close' : 'Skip'}
        </button>
        <ThemeToggle theme={prefs.theme} onChange={onTheme} />
      </header>
      <main
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 'var(--space-6)',
          overflow: 'auto',
        }}
      >
        {step === 0 ? (
          <section
            style={{
              width: 'min(880px, 100%)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-8)',
            }}
          >
            <h1
              className="pop"
              style={{
                margin: 0,
                fontFamily: 'var(--font-display)',
                fontSize: 40,
                fontWeight: 600,
                textAlign: 'center',
              }}
            >
              How familiar are you with 3D CAD?
            </h1>
            <div
              role="radiogroup"
              aria-label="Experience level"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                gap: 'var(--space-4)',
              }}
            >
              {LEVELS.map((l, i) => (
                <Card
                  key={l.id}
                  on={level === l.id}
                  first={i === 0 && !level}
                  onPick={() => setLevel(l.id)}
                  onEnter={() => (pro ? setStep(1) : finish())}
                  delay={i}
                  uiId={`welcome.level.${l.id}`}
                >
                  <span style={{ color: 'var(--accenttext)', display: 'flex' }}>
                    <Icon name={l.icon} size={28} />
                  </span>
                  <span style={{ fontWeight: 600, fontSize: 'var(--text-lg)' }}>{l.title}</span>
                  <span style={{ fontSize: 'var(--text-md)', color: 'var(--muted)' }}>
                    {l.desc}
                  </span>
                </Card>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                className="btn cta"
                style={{ height: 44, padding: '0 28px', fontSize: 15 }}
                disabled={!level}
                data-ui-id="welcome.continue"
                onClick={() => (pro ? setStep(1) : finish())}
              >
                Continue
              </button>
            </div>
          </section>
        ) : (
          <section
            style={{
              width: 'min(720px, 100%)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-8)',
            }}
          >
            <h1
              className="pop"
              style={{
                margin: 0,
                fontFamily: 'var(--font-display)',
                fontSize: 40,
                fontWeight: 600,
                textAlign: 'center',
              }}
            >
              Mouse and shortcuts
            </h1>
            <div
              role="radiogroup"
              aria-label="Mouse preset"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: 'var(--space-4)',
              }}
            >
              {PRESETS.map((p, i) => (
                <Card
                  key={p.id}
                  on={mouse === p.id}
                  first={false}
                  onPick={() => setMouse(p.id)}
                  onEnter={finish}
                  delay={i}
                  uiId={`welcome.mouse.${p.id}`}
                >
                  <span style={{ fontWeight: 600, fontSize: 'var(--text-lg)' }}>{p.title}</span>
                  <span style={{ fontSize: 'var(--text-md)', color: 'var(--muted)' }}>
                    {p.desc}
                  </span>
                  <span
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'auto 1fr',
                      gap: 'var(--space-1) var(--space-3)',
                      fontSize: 'var(--text-sm)',
                      marginTop: 'var(--space-2)',
                    }}
                  >
                    <span style={{ color: 'var(--muted)' }}>Orbit</span>
                    <span>{p.orbit}</span>
                    <span style={{ color: 'var(--muted)' }}>Pan</span>
                    <span>{p.pan}</span>
                  </span>
                </Card>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 'var(--space-3)' }}>
              <button
                className="btn"
                style={{ height: 44, padding: '0 20px' }}
                data-ui-id="welcome.back"
                onClick={() => setStep(0)}
              >
                Back
              </button>
              <button
                className="btn cta"
                style={{ height: 44, padding: '0 28px', fontSize: 15 }}
                data-ui-id="welcome.finish"
                onClick={finish}
              >
                Open a blank part
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

/**
 * One choice in a radio group. Only the chosen card (or the first, before a
 * choice) is a tab stop; arrow keys move and choose, Enter goes on.
 */
function Card({
  on,
  first,
  onPick,
  onEnter,
  delay,
  uiId,
  children,
}: {
  on: boolean;
  first: boolean;
  onPick: () => void;
  onEnter: () => void;
  delay: number;
  uiId: string;
  children: React.ReactNode;
}) {
  const stop = on || first;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      data-ui-id={uiId}
      tabIndex={stop ? 0 : -1}
      autoFocus={stop}
      onClick={onPick}
      onKeyDown={(e) => {
        const d =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? 1
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? -1
              : 0;
        if (d) {
          e.preventDefault();
          const all = [
            ...(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
              '[role="radio"]',
            ) ?? []),
          ];
          const next = all[(all.indexOf(e.currentTarget) + d + all.length) % all.length];
          next?.focus();
          next?.click();
        } else if (e.key === 'Enter' && on) {
          e.preventDefault();
          onEnter();
        }
      }}
      className="pop"
      style={{
        animationDelay: `${delay * 50}ms`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 6,
        padding: 20,
        minHeight: 150,
        textAlign: 'left',
        borderRadius: 'var(--radius-lg)',
        border: `1.5px solid ${on ? 'var(--brand-strong)' : 'var(--line)'}`,
        background: on ? 'var(--minttint)' : 'var(--surface)',
      }}
    >
      {children}
    </button>
  );
}
