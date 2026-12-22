import { expect, test } from '@playwright/test';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { revokeSession } from './revoke-session.server';

let server: Server | undefined;

const listen = async (listener: RequestListener): Promise<string> => {
  const started = createServer(listener);

  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));

  return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
};

test.afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

test('revokes the session with its own token', async () => {
  let seen: (string | undefined)[] = [];
  const apiBaseUrl = await listen((request, response) => {
    seen = [request.method, request.url, request.headers.authorization];
    response.writeHead(204).end();
  });

  expect(await revokeSession('session-token', apiBaseUrl)).toBe(true);
  expect(seen).toEqual(['POST', '/auth/logout', 'Bearer session-token']);
});

test('gives up on a refusal, a silent backend and no backend', async () => {
  const refusing = await listen((_, response) => response.writeHead(500).end());
  expect(await revokeSession('session-token', refusing)).toBe(false);
  server?.close();

  const silent = await listen(() => undefined);
  expect(await revokeSession('session-token', silent)).toBe(false);

  expect(await revokeSession('session-token', 'http://127.0.0.1:1')).toBe(
    false,
  );
});
