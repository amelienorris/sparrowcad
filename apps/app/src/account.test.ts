import { expect, it } from 'vitest';
import { hasAccounts } from './account';

it('has accounts only on the hosted copy', () => {
  expect(hasAccounts('sparrowcad.app')).toBe(true);
  for (const host of ['localhost', 'tauri.localhost', 'amelienorris.github.io', ''])
    expect(hasAccounts(host)).toBe(false);
});
