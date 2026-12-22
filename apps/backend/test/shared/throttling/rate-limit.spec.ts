import { ThrottlerStorage } from '@nestjs/throttler';
import { IncomingHttpHeaders, get } from 'node:http';
import request from 'supertest';
import { AppModule } from '../../../src/app.module';
import { AuthCoreModule } from '../../../src/auth/core/auth-core.module';
import {
  AccountCreationRateLimit,
  BackstopRateLimit,
} from '../../../src/shared/throttling/rate-limit.decorator';
import { ThrottlingModule } from '../../../src/shared/throttling/throttling.module';
import { createTestApp } from '../../utils/bootstrap';

const LOWERED_BACKSTOP = 3;

describe('Rate limit', () => {
  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    bootstrap = await createTestApp();
  });

  beforeEach(async () => {
    await bootstrap.methods.beforeEach();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await bootstrap.methods.afterAll();
  });

  const server = () => bootstrap.app.getHttpServer();

  const lowerBackstop = (): void => {
    const storage = bootstrap.app.get<ThrottlerStorage>(ThrottlerStorage);
    const increment = storage.increment.bind(storage);

    jest
      .spyOn(storage, 'increment')
      .mockImplementation((key, ttl, limit, blockDuration, name) =>
        increment(
          key,
          ttl,
          limit === BackstopRateLimit.limit ? LOWERED_BACKSTOP : limit,
          blockDuration,
          name,
        ),
      );
  };

  const repeat = async (times: number, send: () => request.Test): Promise<number[]> => {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) {
      statuses.push((await send()).status);
    }
    return statuses;
  };

  const readMe = (token: string): request.Test =>
    request(server()).get('/users/me').set('Authorization', `Bearer ${token}`);

  it('limits an authenticated route per user, not per address', async () => {
    // given
    const setupA = await bootstrap.utils.generalUtils.setupAnonymous();
    const setupB = await bootstrap.utils.generalUtils.setupAnonymous();
    lowerBackstop();

    // when
    const statusesA = await repeat(LOWERED_BACKSTOP + 1, () => readMe(setupA.token));
    const otherAddress = await readMe(setupA.token).set('X-Forwarded-For', '203.0.113.7');
    const statusesB = await repeat(1, () => readMe(setupB.token));

    // then
    expect(statusesA).toEqual([200, 200, 200, 429]);
    expect(otherAddress.status).toBe(429);
    expect(statusesB).toEqual([200]);
  });

  it('counts every route handler on its own', async () => {
    // given
    const { token } = await bootstrap.utils.generalUtils.setupAnonymous();
    lowerBackstop();
    await repeat(LOWERED_BACKSTOP + 1, () => readMe(token));

    // when
    const response = await request(server())
      .get('/users/me/clusters')
      .set('Authorization', `Bearer ${token}`);

    // then
    expect(response.status).toBe(200);
  });

  it('limits a public route per address', async () => {
    // given
    const signUp = (address: string): request.Test =>
      request(server()).post('/users/anonymous').set('X-Forwarded-For', address);

    // when
    const statuses = await repeat(AccountCreationRateLimit.limit + 1, () => signUp('203.0.113.7'));
    const otherAddress = await signUp('203.0.113.8');

    // then
    expect(statuses.slice(0, -1)).toEqual(
      Array.from({ length: AccountCreationRateLimit.limit }, () => 201),
    );
    expect(statuses.at(-1)).toBe(429);
    expect(otherAddress.status).toBe(201);
  });

  it('accepts logs and metrics past the limit', async () => {
    // given
    const { apiKey } = await bootstrap.utils.generalUtils.setupAnonymous();
    lowerBackstop();
    const sendLog = (): request.Test =>
      request(server())
        .post('/logs')
        .set('project-api-key', apiKey.value)
        .send({ createdAt: new Date().toISOString(), message: 'hello', level: 'info' });
    const sendMetric = (): request.Test =>
      request(server())
        .put('/metrics')
        .set('project-api-key', apiKey.value)
        .send({ name: 'users', value: 1, operation: 'set' });

    // when
    const logStatuses = await repeat(LOWERED_BACKSTOP + 2, sendLog);
    const metricStatuses = await repeat(LOWERED_BACKSTOP + 2, sendMetric);

    // then
    expect(logStatuses).toEqual([201, 201, 201, 201, 201]);
    expect(metricStatuses).toEqual([200, 200, 200, 200, 200]);
  });

  it.each([
    ['post', '/logs'],
    ['post', '/logs/batch'],
    ['put', '/metrics'],
    ['post', '/web_events'],
    ['post', '/events'],
    ['get', '/health'],
    ['get', '/exposed_config'],
    ['post', '/payments/stripe/webhook'],
    ['post', '/notification_channel_setup/telegram/bot_webhook'],
    ['get', '/custom_domains/check?domain=example.com'],
    ['get', '/public_dashboards/000000000000000000000000/public_data'],
    ['get', '/public_dashboards/000000000000000000000000/badges/status.svg'],
    ['get', '/v1/status_pages/000000000000000000000000'],
  ] as const)('never counts %s %s', async (method, path) => {
    // when
    const response = await request(server())[method](path);

    // then
    expect(response.headers).not.toHaveProperty('x-ratelimit-limit');
  });

  it('counts a stream once per connection', async () => {
    // given
    const { token, project } = await bootstrap.utils.generalUtils.setupAnonymous();
    const url = `${await bootstrap.app.getUrl()}/projects/${project.id}/logs/sse`;
    const connect = (): Promise<IncomingHttpHeaders> =>
      new Promise((resolve, reject) => {
        const stream = get(url, { headers: { Authorization: `Bearer ${token}` } }, (response) => {
          resolve(response.headers);
          stream.destroy();
        });
        stream.on('error', reject);
      });

    // when
    const first = await connect();
    const second = await connect();

    // then
    expect(first['content-type']).toContain('text/event-stream');
    expect(first['x-ratelimit-remaining']).toBe(String(BackstopRateLimit.limit - 1));
    expect(second['x-ratelimit-remaining']).toBe(String(BackstopRateLimit.limit - 2));
  });

  it('runs after the auth guard in the real application', () => {
    const imports = Reflect.getMetadata('imports', AppModule) as unknown[];

    expect(imports).toContain(AuthCoreModule);
    expect(imports.indexOf(ThrottlingModule)).toBeGreaterThan(imports.indexOf(AuthCoreModule));
  });
});
