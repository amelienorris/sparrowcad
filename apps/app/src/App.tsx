import { useState } from 'react';
import { flushSync } from 'react-dom';
import { usePrefs, type Prefs } from './prefs';
import { startGeometry } from './geometry';
import { Welcome } from './components/Welcome';
import { Workspace } from './components/Workspace';
import { UpdateBar } from './components/UpdateBar';
let geometry: ReturnType<typeof startGeometry> | undefined;
const getGeometry = () => (geometry ??= startGeometry((m) => console.error('[geometry]', m)));

export function App() {
  const [prefs, setPrefs] = usePrefs();
  const [welcome, setWelcome] = useState(prefs.experience === null);
  // A theme switch crossfades the whole window, viewport included, so nothing
  // changes colour out of step. Without the View Transitions API it is instant.
  const updatePrefs = (p: Partial<Prefs>) => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (p.theme && p.theme !== prefs.theme && document.startViewTransition && !reduce)
      document.startViewTransition(() => flushSync(() => setPrefs(p)));
    else setPrefs(p);
  };

  return (
    <div className={`app ${prefs.theme === 'dark' ? 'dk' : 'lt'}`} style={{ position: 'relative' }}>
      {prefs.experience !== null && (
        <Workspace
          geometry={getGeometry().client}
          engine={getGeometry().engine}
          prefs={prefs}
          onPrefs={updatePrefs}
          onReopenWelcome={() => setWelcome(true)}
        />
      )}
      <UpdateBar />
      {welcome && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 20,
            display: 'flex',
            background: 'var(--ground)',
          }}
        >
          <Welcome
            prefs={prefs}
            onTheme={(theme) => updatePrefs({ theme })}
            onDone={(p) => {
              setPrefs(p);
              setWelcome(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
