import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import config from '../svelte.config.js';

const directives = config.kit?.csp?.directives ?? {};
const sha256 = (source: string): string =>
  `sha256-${createHash('sha256').update(source).digest('base64')}`;

test('allows the inline script of app.html by its hash only', () => {
  const html = readFileSync(new URL('./app.html', import.meta.url), 'utf8');
  const scripts = html.split('<script').slice(1);

  expect(scripts).toHaveLength(1);

  const source = scripts[0].slice(1, scripts[0].indexOf('</script>'));

  expect(directives['script-src']).toEqual(['self', sha256(source)]);
});

test('allows the inline handler that Svelte renders for load and error events', () => {
  const { js } = compile('<img src="/a.png" alt="" onload={() => {}} />', {
    generate: 'server',
  });
  const handler = js.code.match(/onload="([^"]+)"/)?.[1] ?? '';

  expect(directives['script-src-attr']).toEqual([
    'unsafe-hashes',
    sha256(handler),
  ]);
});
