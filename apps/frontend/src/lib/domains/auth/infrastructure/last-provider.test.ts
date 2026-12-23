import { expect, test } from '@playwright/test';
import type { Cookies } from '@sveltejs/kit';
import { readLastProvider, saveLastProvider } from './last-provider';

test.afterEach(() => {
  Reflect.deleteProperty(globalThis, 'document');
});

test('saves the provider where the card can read it on every page', () => {
  const saved: unknown[] = [];

  saveLastProvider(
    {
      set: (...cookie: unknown[]) => saved.push(cookie),
    } as unknown as Cookies,
    'google',
  );

  expect(saved).toEqual([
    [
      'logdash_last_provider',
      'google',
      expect.objectContaining({ path: '/', httpOnly: false }),
    ],
  ]);
});

test('reads only a provider it knows', () => {
  expect(readLastProvider()).toBeUndefined();

  setCookies('theme=dark; logdash_last_provider=google');
  expect(readLastProvider()).toBe('google');

  setCookies('logdash_last_provider=unknown');
  expect(readLastProvider()).toBeUndefined();
});

function setCookies(cookie: string): void {
  Object.assign(globalThis, { document: { cookie } });
}
