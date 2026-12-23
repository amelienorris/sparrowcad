/**
 * Whether this is the copy of the app hosted at sparrowcad.app. Desktop,
 * self-hosted and local copies have no accounts, so they show nothing about them.
 */
export const hasAccounts = (hostname: string): boolean => hostname === 'sparrowcad.app';

/** The account page and leaderboard on the hosted copy. */
export const ACCOUNT_PAGE = '/leaderboard#account';
/** Starts GitHub sign-in; it ends on the account page. */
export const SIGN_IN = '/api/auth/github';
