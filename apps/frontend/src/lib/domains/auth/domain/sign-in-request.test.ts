import { expect, test } from '@playwright/test';
import { readSignInRequest } from './sign-in-request';

const read = (query: string): ReturnType<typeof readSignInRequest> =>
  readSignInRequest(new URLSearchParams(query));

test('a plain link logs in and opens the dashboard', () => {
  expect(read('')).toEqual({
    flow: 'login',
    nextUrl: '/app/domains',
    tier: undefined,
  });
});

test('a claim keeps its plan and the page it came from', () => {
  expect(read('flow=claim&tier=pro')).toEqual({
    flow: 'claim',
    nextUrl: '/app/domains?claimed=1',
    tier: 'pro',
  });
  expect(
    read('flow=claim&next_url=%2Fapp%2Fdomains%2F1%2Fmetrics%3Fclaimed%3D1')
      .nextUrl,
  ).toBe('/app/domains/1/metrics?claimed=1');
});

test('values a stranger put in the link fall back', () => {
  expect(read('next_url=%2F%2Fevil.example').nextUrl).toBe('/app/domains');
  expect(read('next_url=javascript%3Aalert(1)').nextUrl).toBe('/app/domains');
  expect(read('tier=admin&flow=other')).toEqual({
    flow: 'login',
    nextUrl: '/app/domains',
    tier: undefined,
  });
});
