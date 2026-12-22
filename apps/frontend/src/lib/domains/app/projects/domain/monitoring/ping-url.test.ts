import { expect, test } from '@playwright/test';
import { pingUrl } from './ping-url';

test('a push monitor is pinged with its push key', () => {
  expect(
    pingUrl('https://api.example.com', { id: 'monitor-id', pushKey: 'key' }),
  ).toBe('https://api.example.com/ping/key');
});

test('an older push monitor without a push key is pinged with its id', () => {
  expect(pingUrl('https://api.example.com', { id: 'monitor-id' })).toBe(
    'https://api.example.com/ping/monitor-id',
  );
});
