import type { Theme } from '../prefs';

/** Sun/moon switch: the knob rolls across and turns as the theme changes. */
export function ThemeToggle({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const dark = theme === 'dark';
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button
      type="button"
      data-ui-id="header.theme"
      onClick={() => onChange(dark ? 'light' : 'dark')}
      aria-label={label}
      title={label}
      style={{
        flex: 'none',
        position: 'relative',
        width: 60,
        height: 32,
        padding: 0,
        borderRadius: 999,
        border: '1.5px solid var(--chip)',
        background: 'var(--soft3)',
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 2.5,
          left: 3,
          width: 24,
          height: 24,
          transform: dark ? 'translateX(27px) rotate(360deg)' : 'none',
          transition: 'transform .6s cubic-bezier(.65,0,.35,1)',
        }}
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: dark ? 0 : 1,
            transition: 'opacity .35s ease',
          }}
        >
          <circle cx="12" cy="12" r="5" fill="#E3B505" />
          <g stroke="#E3B505" strokeWidth="2" strokeLinecap="round">
            <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5" />
          </g>
        </svg>
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: dark ? 1 : 0,
            transition: 'opacity .35s ease',
          }}
        >
          <path d="M15.5 3.5a8.5 8.5 0 1 0 5 13.2A7 7 0 0 1 15.5 3.5z" fill="#5FB4DA" />
        </svg>
      </span>
    </button>
  );
}

export function Logo({ theme, size = 34 }: { theme: Theme; size?: number }) {
  const src = theme === 'dark' ? './sparrowcad-logo-white.png' : './sparrowcad-logo-navy.png';
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      style={{ display: 'block', objectFit: 'contain' }}
    />
  );
}
