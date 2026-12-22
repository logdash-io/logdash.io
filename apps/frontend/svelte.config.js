import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadEnv } from 'vite';

const { VITE_API_BASE_URL } = loadEnv(
  process.env.NODE_ENV ?? 'production',
  import.meta.dirname,
  'VITE_',
);
const apiOrigins = /** @type {`https://${string}.${string}`[]} */ (
  VITE_API_BASE_URL ? [new URL(VITE_API_BASE_URL).origin] : []
);

/** @type {(source: string) => `sha256-${string}`} */
const sha256 = (source) =>
  `sha256-${createHash('sha256').update(source).digest('base64')}`;

const appHtml = readFileSync(
  new URL('./src/app.html', import.meta.url),
  'utf8',
);
const appHtmlScriptHashes = [
  ...appHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
].map(([, source]) => sha256(source));

const SVELTE_REPLAYED_EVENT_HANDLER = 'this.__e=event';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  // Consult https://svelte.dev/docs/kit/integrations
  // for more information about preprocessors
  preprocess: vitePreprocess(),

  kit: {
    adapter: adapter({
      platformProxy: {
        remoteBindings: process.env.REMOTE_BINDINGS === 'true',
      },
    }),
    csp: {
      mode: 'auto',
      directives: {
        'default-src': ['self'],
        'script-src': ['self', ...appHtmlScriptHashes],
        'script-src-attr': [
          'unsafe-hashes',
          sha256(SVELTE_REPLAYED_EVENT_HANDLER),
        ],
        'style-src': ['self', 'unsafe-inline'],
        'img-src': ['self', 'data:', 'https:', ...apiOrigins],
        'font-src': ['self'],
        'connect-src': ['self', ...apiOrigins],
        'frame-src': ['none'],
        'worker-src': ['none'],
        'object-src': ['none'],
        'base-uri': ['self'],
        'form-action': ['self'],
        'frame-ancestors': ['none'],
        'upgrade-insecure-requests':
          apiOrigins[0]?.startsWith('https:') ?? false,
      },
    },
    prerender: {
      origin: 'https://logdash.io',
    },
    paths: {
      relative: false,
      base: process.env.NODE_ENV === 'production' ? '' : '',
    },
    typescript: {
      config: (config) => ({
        ...config,
        include: [...config.include, '../*.ts', '../e2e/**/*.ts'],
      }),
    },
  },
  compilerOptions: {
    warningFilter: (warning) =>
      !warning.filename?.includes('node_modules') &&
      !warning.code.startsWith('a11y'),
  },
};

export default config;
