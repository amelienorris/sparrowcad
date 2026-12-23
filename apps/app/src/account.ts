/**
 * The account page, for the copy of the app hosted at sparrowcad.app. Desktop,
 * self-hosted and local copies have no accounts, so they get null and no link.
 */
export const accountPageFor = (hostname: string): string | null =>
  hostname === 'sparrowcad.app' ? '/leaderboard#account' : null;
