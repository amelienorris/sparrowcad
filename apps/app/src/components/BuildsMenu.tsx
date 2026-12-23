import { useCallback, useEffect, useRef, useState } from 'react';
import type { SparrowDocument } from '@sparrowcad/core';
import { ACCOUNT_PAGE, SIGN_IN } from '../account';
import { BuildError, buildsApi, type SavedBuild, type SyncState } from '../builds';
import { whenLabel } from '../recovery';
import { Icon } from './Icon';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface BuildsProps {
  doc: SparrowDocument;
  sync: SyncState;
  /** Why the open document can't be saved right now. */
  disabledReason: string | undefined;
  /** Saves the open document as a new build. */
  onSave: () => Promise<void>;
  onOpen: (id: string) => Promise<void>;
  onDeleted: (id: string) => void;
  onSignOut: () => Promise<void>;
}

/**
 * Sign in, save the open build to the account, and open or delete saved ones.
 * Phones list the builds first, since that is what people come back for there.
 */
function BuildsPanel({
  doc,
  sync,
  disabledReason,
  onSave,
  onOpen,
  onDeleted,
  onSignOut,
  phone,
}: BuildsProps & {
  /** Set on phones, where signing in leaves this tab and comes back to it. */
  phone?: { onSignIn: () => Promise<void>; problem: string | null };
}) {
  const [account, setAccount] = useState<Awaited<ReturnType<typeof buildsApi.account>> | null>(
    null,
  );
  const [builds, setBuilds] = useState<SavedBuild[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const me = await buildsApi.account();
      setAccount(me);
      setBuilds(me.user ? await buildsApi.list() : null);
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, []);

  // Sign-in can happen in another tab, so look again when this one is back in front.
  const rev = sync.link?.rev;
  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh, rev]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(message(e));
      if (e instanceof BuildError && e.code === 'signedout') void refresh();
    } finally {
      setBusy(false);
    }
  };

  const conflict = sync.problem?.code === 'conflict';
  const lost = sync.problem?.code === 'missing';
  const following = !!sync.link && !lost && !conflict;

  const save = following ? (
    // On a phone the title and the list already say so.
    !phone && (
      <p className="builds-note" data-ui-id="builds.status">
        {doc.name} saves to your account as you work.
      </p>
    )
  ) : // Touch has no tooltip to say why it's disabled, so phones leave it out.
  phone && disabledReason ? null : (
    <button
      className="btn cta"
      data-ui-id="builds.save"
      disabled={busy || !!disabledReason}
      title={disabledReason}
      onClick={() => void act(onSave)}
    >
      <Icon name="save" /> {conflict ? 'Save mine as a new build' : 'Save this build'}
    </button>
  );
  const list = (
    <>
      {builds && builds.length > 0 && (
        <ul aria-label="Your builds">
          {builds.map((b) => (
            <li key={b.id}>
              {deleting === b.id ? (
                <>
                  <span>Delete {b.name}?</span>
                  <button
                    className="btn ghost builds-problem"
                    data-ui-id={`builds.delete.yes:${b.id}`}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await buildsApi.remove(b.id);
                        onDeleted(b.id);
                        setDeleting(null);
                        await refresh();
                      })
                    }
                  >
                    Delete
                  </button>
                  <button
                    className="btn ghost"
                    data-ui-id={`builds.delete.no:${b.id}`}
                    onClick={() => setDeleting(null)}
                  >
                    Keep
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="btn ghost builds-open"
                    data-ui-id={`builds.open:${b.id}`}
                    disabled={busy || (following && sync.link?.id === b.id)}
                    onClick={() => void act(() => onOpen(b.id))}
                  >
                    <span>{b.name}</span>
                    <small>
                      {following && sync.link?.id === b.id
                        ? 'Open now'
                        : whenLabel(b.savedAt * 1000)}
                    </small>
                  </button>
                  <button
                    className="btn ghost icon"
                    data-ui-id={`builds.delete:${b.id}`}
                    aria-label={`Delete ${b.name}`}
                    title="Delete"
                    onClick={() => setDeleting(b.id)}
                  >
                    <Icon name="trash" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {builds?.length === 0 && <p className="builds-note">No saved builds yet.</p>}
    </>
  );

  return (
    <>
      {error && (
        <p role="alert" data-ui-id="builds.error" className="builds-problem">
          {error}
        </p>
      )}
      {!account ? (
        !error && <p className="builds-note">Loading…</p>
      ) : !account.enabled ? (
        <p className="builds-note">Accounts aren't on yet.</p>
      ) : !account.user ? (
        <>
          <p>Sign in to save builds to your account and open them on any device.</p>
          {phone?.problem && <p className="builds-problem">{phone.problem}</p>}
          {phone ? (
            <button
              className="btn cta"
              data-ui-id="builds.signin"
              disabled={busy}
              onClick={() => void act(phone.onSignIn)}
            >
              Sign in with GitHub
            </button>
          ) : (
            <a
              className="btn cta"
              data-ui-id="builds.signin"
              href={SIGN_IN}
              target="_blank"
              rel="noopener"
            >
              Sign in with GitHub
            </a>
          )}
        </>
      ) : (
        <>
          {sync.problem && <p className="builds-problem">{sync.problem.message}</p>}
          {conflict && (
            <button
              className="btn"
              data-ui-id="builds.newer"
              disabled={busy}
              onClick={() => void act(() => onOpen(sync.link!.id))}
            >
              Open the other version
            </button>
          )}
          {phone ? (
            <>
              {list}
              {save}
            </>
          ) : (
            <>
              {save}
              {list}
            </>
          )}
        </>
      )}
      <div className="builds-foot">
        <a data-ui-id="builds.account" href={ACCOUNT_PAGE} target="_blank" rel="noopener">
          {account?.user ? `${account.user.login} · ` : ''}Account and leaderboard
        </a>
        {account?.user && (
          <button
            className="btn ghost"
            data-ui-id="builds.signout"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await onSignOut();
                await refresh();
              })
            }
          >
            Sign out
          </button>
        )}
      </div>
    </>
  );
}

/** The account button in the full editor's header, with the panel under it. */
export function BuildsMenu({
  open,
  onToggle,
  ...panel
}: BuildsProps & { open: boolean; onToggle: (open: boolean) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) onToggle(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onToggle(false);
      root.current?.querySelector('button')?.focus();
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onToggle]);

  return (
    <div ref={root} style={{ position: 'relative' }}>
      <button
        className="btn ghost icon"
        data-ui-id="header.account"
        aria-label="Account and saved builds"
        title="Account and saved builds"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onToggle(!open)}
      >
        <Icon name="account" size={20} />
      </button>
      {open && (
        <div role="dialog" aria-label="Saved builds" data-ui-id="builds" className="pop builds">
          <BuildsPanel {...panel} />
        </div>
      )}
    </div>
  );
}

/** The same panel as a sheet from the bottom of a phone's screen. */
export function BuildsSheet({
  onClose,
  onSignIn,
  problem,
  ...panel
}: BuildsProps & {
  onClose: () => void;
  onSignIn: () => Promise<void>;
  /** Why the last sign-in didn't work. */
  problem: string | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A modal dialog keeps focus inside, and Escape or Android's Back closes it.
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-label="Saved builds"
      data-ui-id="builds"
      className="builds builds-sheet"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div>
        <header>
          <h2>Your builds</h2>
          <button
            className="btn ghost icon"
            data-ui-id="builds.close"
            aria-label="Close"
            onClick={() => ref.current?.close()}
          >
            <Icon name="close" />
          </button>
        </header>
        <BuildsPanel {...panel} phone={{ onSignIn, problem }} />
      </div>
    </dialog>
  );
}
