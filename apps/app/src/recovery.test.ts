import { describe, expect, it } from 'vitest';
import {
  KEEP,
  SPACING_MS,
  placeSnapshot,
  startAction,
  whenLabel,
  type SnapshotMeta,
} from './recovery';

const write = (list: SnapshotMeta[], savedAt: number, session = 'a', features = 3) =>
  placeSnapshot(list, { savedAt, session, features, name: 'Part' });

describe('placeSnapshot', () => {
  it('overwrites the newest slot within a minute, then starts a new one', () => {
    let r = write([], 0);
    r = write(r.list, 20_000);
    r = write(r.list, 50_000);
    expect(r.list).toHaveLength(1);
    expect(r.list[0]!.savedAt).toBe(50_000);
    // Spacing counts from when the slot began, so steady editing still rolls over.
    r = write(r.list, SPACING_MS + 1);
    expect(r.list).toHaveLength(2);
  });

  it(`keeps ${KEEP} and drops the oldest`, () => {
    let r = write([], 0);
    for (let i = 1; i <= KEEP; i++) r = write(r.list, i * SPACING_MS);
    expect(r.list).toHaveLength(KEEP);
    expect(r.drop).toEqual(['snap:0']);
    expect(r.list.map((s) => s.savedAt)).toEqual([5, 4, 3, 2, 1].map((i) => i * SPACING_MS));
  });

  it("never overwrites another session's snapshot", () => {
    const crashed = write([], 0, 'old').list;
    const r = write(crashed, 1_000, 'new');
    expect(r.list).toHaveLength(2);
    expect(r.list.find((s) => s.session === 'old')!.savedAt).toBe(0);
  });
});

describe('startAction', () => {
  const list = [
    ...write([], 0, 'a', 2).list,
    ...write([], 2 * SPACING_MS, 'a', 5).list,
    ...write([], 3 * SPACING_MS, 'a', 0).list,
  ];

  it('restores the newest after a normal close', () => {
    expect(startAction(list, true)).toEqual({ kind: 'restore', key: `snap:${2 * SPACING_MS}` });
  });

  it('offers every non-empty snapshot, newest first, after a crash', () => {
    const a = startAction(list, false);
    expect(a.kind).toBe('offer');
    if (a.kind === 'offer') expect(a.list.map((s) => s.features)).toEqual([5, 2]);
  });

  it('does nothing with no work saved', () => {
    expect(startAction([], false)).toEqual({ kind: 'none' });
  });
});

describe('whenLabel', () => {
  const now = new Date(2026, 11, 18, 15, 0).getTime();
  it('says Yesterday and dates for older saves', () => {
    expect(whenLabel(now - 3_600_000, now)).not.toMatch(/Yesterday|,/);
    expect(whenLabel(now - 86_400_000, now)).toMatch(/^Yesterday /);
    expect(whenLabel(now - 5 * 86_400_000, now)).toMatch(/,/);
  });
});
