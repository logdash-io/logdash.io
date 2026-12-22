import { expect, test } from '@playwright/test';
import type { Cookies } from '@sveltejs/kit';
import { save_access_token } from './cookies.utils';

test('the session cookie is out of reach of page scripts', () => {
  const calls: Parameters<Cookies['set']>[] = [];
  const cookies = {
    set: (...call: Parameters<Cookies['set']>) => calls.push(call),
  } as unknown as Cookies;

  save_access_token(cookies, 'session-token', { maxAge: 60 });

  const [name, value, options] = calls[0];

  expect([name, value]).toEqual(['logdash_access_token_v0', 'session-token']);
  expect(options).toEqual({
    path: '/app',
    maxAge: 60,
    httpOnly: true,
    sameSite: 'lax',
  });
});
