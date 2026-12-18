import { earn, emptyProgress, finish, type SkillId, type SkillProgress } from '@sparrowcad/core';
import { useCallback, useState } from 'react';

/** Skill progress stays on this device. Nothing is sent anywhere. */
const KEY = 'sparrowcad.skills.v1';

function load(): SkillProgress {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...emptyProgress(), ...(JSON.parse(raw) as SkillProgress) } : emptyProgress();
  } catch {
    return emptyProgress();
  }
}

/** Progress, plus a recorder that returns the skills it newly earned. */
export function useSkills() {
  const [progress, setProgress] = useState<SkillProgress>(load);
  const record = useCallback((ids: Iterable<SkillId>): SkillId[] => {
    // Read the stored copy so two tabs don't undo each other's progress.
    const { progress: next, fresh } = earn(load(), ids, new Date().toISOString().slice(0, 10));
    if (fresh.length) {
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private windows may refuse storage; progress then lasts the session.
      }
      setProgress(next);
    }
    return fresh;
  }, []);
  const complete = useCallback((id: string) => {
    const next = finish(load(), id, new Date().toISOString().slice(0, 10));
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // As above.
    }
    setProgress(next);
  }, []);
  const reset = useCallback(() => {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Nothing stored.
    }
    setProgress(emptyProgress());
  }, []);
  return { progress, record, complete, reset };
}

const ACTIVE = 'sparrowcad.challenge.v1';

/** The challenge under way, kept across reloads. */
export function useActiveChallenge() {
  const [active, setActive] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE);
    } catch {
      return null;
    }
  });
  const set = useCallback((id: string | null) => {
    try {
      if (id) localStorage.setItem(ACTIVE, id);
      else localStorage.removeItem(ACTIVE);
    } catch {
      // Lasts the session.
    }
    setActive(id);
  }, []);
  return [active, set] as const;
}
