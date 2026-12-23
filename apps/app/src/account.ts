/**
 * Whether this is the copy of the app hosted at sparrowcad.app. Desktop,
 * self-hosted and local copies have no accounts, so they show nothing about them.
 */
export const hasAccounts = (hostname: string): boolean => hostname === 'sparrowcad.app';

/** The account page and leaderboard on the hosted copy. */
export const ACCOUNT_PAGE = '/leaderboard#account';
/** Starts GitHub sign-in; it ends on the account page. */
export const SIGN_IN = '/api/auth/github';
/** The same, but it comes back to the editor with `?signin=` and how it went. */
export const SIGN_IN_AND_RETURN = '/api/auth/github?from=editor';

const SIGN_IN_PROBLEMS: Record<string, string> = {
  off: "Sign-in isn't on yet.",
  expired: 'That sign-in ran out of time. Try again.',
  cancelled: 'Sign-in was cancelled.',
  failed: "GitHub sign-in didn't work. Try again.",
};

/** How a sign-in that came back to the editor went, or null when there was none. */
export function signInResult(search: string): { problem: string | null } | null {
  const result = new URLSearchParams(search).get('signin');
  return result === null ? null : { problem: SIGN_IN_PROBLEMS[result] ?? null };
}
