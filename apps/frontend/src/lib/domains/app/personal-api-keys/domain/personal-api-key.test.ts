import { expect, test } from '@playwright/test';
import { DEFAULT_SCOPES, RESOURCES } from './personal-api-key';

test('offers each area up to the level the backend grants', () => {
  expect(
    Object.fromEntries(
      RESOURCES.map(({ resource, actions }) => [resource, actions.at(-1)]),
    ),
  ).toEqual({
    logs: 'read',
    metrics: 'read',
    monitors: 'delete',
    projects: 'read',
    clusters: 'write',
    webAnalytics: 'write',
    account: 'read',
  });
});

test('a new key starts with read only', () => {
  expect(new Set(DEFAULT_SCOPES.map(({ action }) => action))).toEqual(
    new Set(['read']),
  );
});
