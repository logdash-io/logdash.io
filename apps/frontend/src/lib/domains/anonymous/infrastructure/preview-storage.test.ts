import { expect, test } from '@playwright/test';
import {
  clearStoredPreview,
  persistPreview,
  readStoredPreview,
} from './preview-storage';

const KEY = 'logdash_anonymous_preview_v0';
const PREVIEW = {
  clusterId: 'c1',
  clusterName: 'example.com',
  monitorId: 'm1',
  url: 'https://example.com',
  createdAt: 1,
  anonymous: true,
};

const entries = new Map<string, string>();

test.beforeAll(() => {
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    },
  });
});

test.beforeEach(() => entries.clear());

test('drops the token of a preview stored by an older version', () => {
  entries.set(
    KEY,
    JSON.stringify({
      preview: { ...PREVIEW, token: 'session-token' },
      createdAt: 1,
    }),
  );

  expect(readStoredPreview()).toEqual(PREVIEW);
  expect(entries.get(KEY)).not.toContain('session-token');
  expect(readStoredPreview()).toEqual(PREVIEW);
});

test('restores what it stored until it is cleared', () => {
  persistPreview(PREVIEW);
  expect(readStoredPreview()).toEqual(PREVIEW);

  clearStoredPreview();
  expect(readStoredPreview()).toBeNull();
});

test('removes an entry it cannot read', () => {
  for (const broken of ['{', 'null', '{}', '{"preview":{"token":"t"}}']) {
    entries.set(KEY, broken);

    expect(readStoredPreview()).toBeNull();
    expect(entries.has(KEY)).toBe(false);
  }
});
