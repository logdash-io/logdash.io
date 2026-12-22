import { expect, test } from '@playwright/test';
import { reachesNothing, readConsentAccess } from './consent-access';

const formOf = (...entries: [string, string | Blob][]): FormData => {
  const form = new FormData();

  for (const [name, value] of entries) {
    form.append(name, value);
  }

  return form;
};

test('all domains ignores domains that were checked before', () => {
  const access = readConsentAccess(
    formOf(['access', 'all'], ['clusterId', 'a']),
  );

  expect(access).toEqual({ kind: 'all' });
  expect(reachesNothing(access)).toBe(false);
});

test('selected domains keeps every checked domain', () => {
  const access = readConsentAccess(
    formOf(['access', 'clusters'], ['clusterId', 'a'], ['clusterId', 'b']),
  );

  expect(access).toEqual({ kind: 'clusters', ids: ['a', 'b'] });
  expect(reachesNothing(access)).toBe(false);
});

test('no checked domain never falls back to all domains', () => {
  for (const form of [
    formOf(['access', 'clusters']),
    formOf(['access', 'clusters'], ['clusterId', new Blob(['a'])]),
    formOf(['access', 'everything']),
    formOf(),
  ]) {
    const access = readConsentAccess(form);

    expect(access).toEqual({ kind: 'clusters', ids: [] });
    expect(reachesNothing(access)).toBe(true);
  }
});
