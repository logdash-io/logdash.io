import { expect, test } from '@playwright/test';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { proxyToBackend } from './backend-proxy.server';

const APP = 'https://app.test';
const PREFIX = `${APP}/app/api/backend`;

type Received = { request: IncomingMessage; body: string };

let server: Server;
let apiBaseUrl: string;
let received: Received[];
let respond: (response: ServerResponse) => void;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const entry = { request, body: '' };

    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (entry.body += chunk));
    request.on('end', () => {
      received.push(entry);
      respond(response);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  apiBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.beforeEach(() => {
  received = [];
  respond = (response) => response.end('{}');
});

test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const send = (path: string, init: RequestInit = {}): Promise<Response> =>
  proxyToBackend({
    request: new Request(`${PREFIX}${path}`, init),
    token: 'session-token',
    apiBaseUrl,
  });

const write = (
  headers: Record<string, string>,
  method = 'POST',
): Promise<Response> =>
  send('/clusters/1/http_monitors', {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: '{"name":"a"}',
  });

const SAME_ORIGIN = { origin: APP, 'sec-fetch-site': 'same-origin' };

test('passes method, query, body, status and content type through', async () => {
  respond = (response) =>
    response
      .writeHead(422, {
        'content-type': 'application/json',
        'set-cookie': 'a=b',
        'x-internal': '1',
      })
      .end('{"message":"no"}');

  const response = await send('/clusters/1/http_monitors?limit=2&a=%2F', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...SAME_ORIGIN },
    body: '{"name":"a"}',
  });

  expect(response.status).toBe(422);
  expect(await response.text()).toBe('{"message":"no"}');
  expect(Object.fromEntries(response.headers)).toEqual({
    'cache-control': 'no-store',
    'content-type': 'application/json',
  });
  expect(received[0].request.method).toBe('PUT');
  expect(received[0].request.url).toBe(
    '/clusters/1/http_monitors?limit=2&a=%2F',
  );
  expect(received[0].body).toBe('{"name":"a"}');
});

test('forwards only listed request headers and the bearer token', async () => {
  await send('/clusters/1/logs/sse', {
    headers: {
      accept: 'text/event-stream',
      authorization: 'Bearer from-the-page',
      cookie: 'logdash_access_token_v0=session-token',
      'last-event-id': '7',
      'x-forwarded-for': '1.1.1.1',
    },
  });

  const { headers } = received[0].request;

  expect(headers.accept).toBe('text/event-stream');
  expect(headers['last-event-id']).toBe('7');
  expect(headers.authorization).toBe('Bearer session-token');
  expect(headers.cookie).toBeUndefined();
  expect(headers['x-forwarded-for']).toBeUndefined();
});

test('keeps a public cache policy and hides a private one', async () => {
  respond = (response) =>
    response.writeHead(200, { 'cache-control': 'public, max-age=60' }).end();
  expect((await send('/monitors/1')).headers.get('cache-control')).toBe(
    'public, max-age=60',
  );

  respond = (response) =>
    response.writeHead(200, { 'cache-control': 'max-age=60' }).end();
  expect((await send('/monitors/1')).headers.get('cache-control')).toBe(
    'no-store',
  );
});

test('answers a redirect without following it or naming its target', async () => {
  respond = (response) =>
    response.writeHead(302, { location: 'https://evil.test' }).end();

  const response = await send('/clusters/1');

  expect(response.headers.get('location')).toBeNull();
  expect(received).toHaveLength(1);
});

for (const path of [
  '//evil.test/clusters/1',
  '/clusters//evil.test',
  '/clusters/%2e%2e/auth/github/login',
  '/clusters/..%2fauth%2fgithub%2flogin',
  '/clusters/%252e%252e/users',
  '/clusters/%5c%5cevil.test',
  '/clusters/1%00',
  '/https://evil.test/clusters/1',
  '/@evil.test/clusters/1',
  '/../../../../clusters/1',
  '/clusters/../auth/github/login',
  '',
  '/',
]) {
  test(`refuses the path "${path}"`, async () => {
    expect((await send(path)).status).toBe(404);
    expect(received).toEqual([]);
  });
}

for (const path of [
  '/auth/github/login',
  '/auth/google/login',
  '/auth/github/claim',
  '/auth/google/claim',
  '/AUTH/github/login',
  '/auth/cli/token',
  '/users/anonymous',
  '/Users/Anonymous',
  '/users/me/token',
  '/users/me/clusters_token',
  '/oauth/token',
  '/personal-api-keys',
]) {
  test(`refuses the token route ${path}`, async () => {
    const response = await send(path, {
      method: 'POST',
      headers: SAME_ORIGIN,
    });

    expect(response.status).toBe(404);
    expect(received).toEqual([]);
  });
}

for (const [name, headers] of Object.entries<Record<string, string>>({
  'no origin': { 'sec-fetch-site': 'same-origin' },
  'a null origin': { ...SAME_ORIGIN, origin: 'null' },
  'a sibling subdomain': {
    origin: 'https://status.app.test',
    'sec-fetch-site': 'same-site',
  },
  'a sibling that claims same-origin': {
    ...SAME_ORIGIN,
    origin: 'https://status.app.test',
  },
  'another scheme': { ...SAME_ORIGIN, origin: 'http://app.test' },
  'a cross-site fetch': { origin: APP, 'sec-fetch-site': 'cross-site' },
  'no fetch metadata': { origin: APP },
})) {
  test(`refuses a write with ${name}`, async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      expect((await write(headers, method)).status).toBe(403);
    }

    expect(received).toEqual([]);
  });
}

test('accepts a same-origin write', async () => {
  expect((await write(SAME_ORIGIN)).status).toBe(200);
});

test('reads need a same-origin, typed or unlabelled request', async () => {
  const read = async (site?: string): Promise<number> =>
    (
      await send('/clusters/1', {
        headers: site ? { 'sec-fetch-site': site } : {},
      })
    ).status;

  expect(await read()).toBe(200);
  expect(await read('none')).toBe(200);
  expect(await read('same-origin')).toBe(200);
  expect(await read('same-site')).toBe(403);
  expect(await read('cross-site')).toBe(403);
});

test('answers 502 when the backend is down', async () => {
  const response = await proxyToBackend({
    request: new Request(`${PREFIX}/clusters/1`),
    token: undefined,
    apiBaseUrl: 'http://127.0.0.1:1',
  });

  expect(response.status).toBe(502);
});

test('streams events as they come and closes the backend on disconnect', async () => {
  let stream!: ServerResponse;

  respond = (response) => {
    stream = response;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(': keep-alive\n\n');
  };

  const page = new AbortController();
  const response = await send('/clusters/1/logs/sse', { signal: page.signal });
  const reader = response.body!.getReader();
  const next = async (): Promise<string> =>
    new TextDecoder().decode((await reader.read()).value);

  expect(response.headers.get('content-type')).toBe('text/event-stream');
  expect(await next()).toBe(': keep-alive\n\n');

  stream.write('data: 1\n\n');
  expect(await next()).toBe('data: 1\n\n');

  const closed = new Promise<void>((resolve) => stream.on('close', resolve));

  page.abort();
  await closed;
  expect(stream.writableFinished).toBe(false);
});
