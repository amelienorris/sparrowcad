import { useState } from 'react';
import { usePrefs } from './prefs';
import { startGeometry } from './geometry';
import { Welcome } from './components/Welcome';
import { Workspace } from './components/Workspace';
let geometry: ReturnType<typeof startGeometry> | undefined;
const getGeometry = () => (geometry ??= startGeometry((m) => console.error('[geometry]', m)));

export function App() {
  const [prefs, setPrefs] = usePrefs();
  const [welcome, setWelcome] = useState(prefs.experience === null);

  return (
    <div className={`app ${prefs.theme === 'dark' ? 'dk' : 'lt'}`} style={{ position: 'relative' }}>
      {prefs.experience !== null && (
        <Workspace
          geometry={getGeometry().client}
          engine={getGeometry().engine}
          prefs={prefs}
          onPrefs={setPrefs}
          onReopenWelcome={() => setWelcome(true)}
        />
      )}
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
            onTheme={(theme) => setPrefs({ theme })}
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
