import { expect, it } from 'vitest';
import { hasAccounts, signInResult } from './account';

it('has accounts only on the hosted copy', () => {
  expect(hasAccounts('sparrowcad.app')).toBe(true);
  for (const host of ['localhost', 'tauri.localhost', 'amelienorris.github.io', ''])
    expect(hasAccounts(host)).toBe(false);
});

it('reads how a sign-in went', () => {
  expect(signInResult('')).toBeNull();
  expect(signInResult('?signin=ok')).toEqual({ problem: null });
  expect(signInResult('?signin=cancelled')?.problem).toContain('cancelled');
});
