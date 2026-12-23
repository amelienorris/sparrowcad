import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, readSpcad, type SparrowDocument } from '@sparrowcad/core';
import {
  BuildError,
  BuildSync,
  RETRY_MS,
  SAVE_AFTER_MS,
  buildsApi,
  type BuildLink,
} from './builds';
import { fromBase64Url } from './share';

const named = (name: string): SparrowDocument => ({ ...createDocument(), name });

describe('BuildSync', () => {
  let update: ReturnType<typeof vi.fn<(l: BuildLink, d: SparrowDocument) => Promise<BuildLink>>>;
  let sync: BuildSync;
  beforeEach(() => {
    vi.useFakeTimers();
    update = vi.fn(async (l: BuildLink) => ({ id: l.id, rev: l.rev + 1 }));
    sync = new BuildSync({ create: async () => ({ id: 'new', rev: 1 }), update });
  });
  afterEach(() => vi.useRealTimers());
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('sends nothing until a build is saved to the account', async () => {
    sync.update(named('a'));
    await wait(SAVE_AFTER_MS * 10);
    expect(update).not.toHaveBeenCalled();
  });

  it('then saves only the newest edit, even while editing goes on', async () => {
    const first = named('a');
    sync.update(first);
    await sync.saveNew(first);
    await wait(SAVE_AFTER_MS * 2);
    expect(update).not.toHaveBeenCalled();
    for (const n of ['b', 'c', 'd']) {
      sync.update(named(n));
      await wait(SAVE_AFTER_MS / 3);
    }
    expect(update.mock.calls.map(([l, d]) => [l.rev, d.name])).toEqual([[1, 'd']]);
    expect(sync.state.link).toEqual({ id: 'new', rev: 2 });
  });

  it('never saves one document over another build', async () => {
    const a = named('a');
    await sync.saveNew(a);
    sync.update(named('a2'));
    sync.detach();
    sync.update(named('something else'));
    await wait(SAVE_AFTER_MS * 2);
    expect(update).not.toHaveBeenCalled();
  });

  it('drops a reply that lands after another build was opened', async () => {
    let reply!: (l: BuildLink) => void;
    update.mockImplementationOnce(() => new Promise((r) => (reply = r)));
    sync.attach({ id: 'one', rev: 1 }, named('old'), false);
    sync.update(named('a'));
    const saving = sync.flush();
    const b = named('b');
    sync.attach({ id: 'two', rev: 5 }, b, true);
    reply({ id: 'one', rev: 2 });
    await saving;
    expect(sync.state).toMatchObject({ link: { id: 'two', rev: 5 }, savedDoc: b });
  });

  it('keeps edits made while a new build is being saved', async () => {
    const a = named('a');
    sync.update(a);
    const saving = sync.saveNew(a);
    sync.update(named('a2'));
    await saving;
    await wait(SAVE_AFTER_MS);
    expect(update.mock.calls.map(([, d]) => d.name)).toEqual(['a2']);
  });

  it('does not follow a build when another document was opened while saving', async () => {
    const saving = sync.saveNew(named('a'));
    sync.detach();
    sync.update(named('b'));
    await saving;
    expect(sync.state.link).toBeNull();
  });

  it('stops at a conflict', async () => {
    update.mockRejectedValue(new BuildError('conflict'));
    sync.attach({ id: 'one', rev: 1 }, named('old'), false);
    sync.update(named('a'));
    await sync.flush();
    sync.update(named('b'));
    await wait(RETRY_MS * 3);
    expect(update).toHaveBeenCalledTimes(1);
    expect(sync.state.problem?.code).toBe('conflict');
  });

  it('tries again after losing the connection', async () => {
    update.mockRejectedValueOnce(new BuildError('offline'));
    sync.attach({ id: 'one', rev: 1 }, named('old'), false);
    sync.update(named('a'));
    await sync.flush();
    expect(sync.state.problem?.code).toBe('offline');
    await wait(RETRY_MS);
    expect(update).toHaveBeenCalledTimes(2);
    expect(sync.state.problem).toBeNull();
  });
});

describe('buildsApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends a readable file without the command log', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ id: 'x', rev: 1 }),
    );
    vi.stubGlobal('fetch', fetch);
    await buildsApi.create(named('Bracket'));
    const body = JSON.parse(fetch.mock.calls[0]![1].body as string) as Record<string, string>;
    const file = readSpcad(fromBase64Url(body.data!));
    expect([body.name, file.doc.name, file.history]).toEqual(['Bracket', 'Bracket', []]);
  });

  it('says what went wrong', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ code: 'full' }, { status: 409 }));
    await expect(buildsApi.list()).rejects.toThrow('Your account is full');
    vi.stubGlobal('fetch', async () => new Response('<html>', { status: 500 }));
    await expect(buildsApi.list()).rejects.toMatchObject({ code: 'other' });
  });
});
