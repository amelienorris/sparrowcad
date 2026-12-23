import { expect, it } from 'vitest';
import { accountPageFor } from './account';

it('links to accounts only on the hosted copy', () => {
  expect(accountPageFor('sparrowcad.app')).toBe('/leaderboard#account');
  for (const host of ['localhost', 'tauri.localhost', 'amelienorris.github.io', ''])
    expect(accountPageFor(host)).toBeNull();
});
