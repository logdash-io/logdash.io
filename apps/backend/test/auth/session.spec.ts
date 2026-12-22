import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { CreatePersonalApiKeyResponse } from '../../src/personal-api-key/core/dto/create-personal-api-key.response';
import { Action } from '../../src/personal-api-key/core/enums/action.enum';
import { Resource } from '../../src/personal-api-key/core/enums/resource.enum';
import { RedisService } from '../../src/shared/redis/redis.service';
import { TokenResponse } from '../../src/shared/responses/token.response';
import { createTestApp } from '../utils/bootstrap';

describe('Auth (session)', () => {
  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    bootstrap = await createTestApp();
  });

  beforeEach(async () => {
    await bootstrap.methods.beforeEach();
  });

  afterAll(async () => {
    await bootstrap.methods.afterAll();
  });

  const post = (path: string, token: string): request.Test =>
    request(bootstrap.app.getHttpServer()).post(path).set('Authorization', `Bearer ${token}`);

  const readMe = (token: string): request.Test =>
    request(bootstrap.app.getHttpServer()).get('/users/me').set('Authorization', `Bearer ${token}`);

  const renew = async (token: string): Promise<string> => {
    const response = await post('/users/me/token', token);

    expect(response.status).toEqual(201);

    return (response.body as TokenResponse).token;
  };

  const signLegacyToken = (userId: string, issuedSecondsAgo: number): string =>
    bootstrap.app
      .get(JwtService)
      .sign({ id: userId, iat: Math.floor(Date.now() / 1000) - issuedSecondsAgo });

  describe('POST /auth/logout', () => {
    it('revokes the session for the lifetime of the longest token', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupClaimed();

      // when
      const response = await post('/auth/logout', token);

      // then
      expect(response.status).toEqual(204);
      expect((await readMe(token)).status).toEqual(401);

      const client = bootstrap.app.get(RedisService).getClient();
      const keys = await client.keys('revoked-session:*');
      expect(keys).toHaveLength(1);
      expect(await client.ttl(keys[0])).toBeGreaterThan(60 * 60 * 24 * 7 - 60);
    });

    it('revokes every token renewed in the same session', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupClaimed();
      const renewed = await renew(token);
      const renewedAgain = await renew(renewed);
      expect((await readMe(renewedAgain)).status).toEqual(200);

      // when
      await post('/auth/logout', token);

      // then
      expect((await readMe(renewed)).status).toEqual(401);
      expect((await readMe(renewedAgain)).status).toEqual(401);
    });

    it('does not let a revoked session renew', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupClaimed();
      await post('/auth/logout', token);

      // when
      const response = await post('/users/me/token', token);

      // then
      expect(response.status).toEqual(401);
    });

    it('leaves another session of the same user signed in', async () => {
      // given
      const { token, user } = await bootstrap.utils.generalUtils.setupClaimed();
      const otherSession = signLegacyToken(user.id, 10);

      // when
      await post('/auth/logout', token);

      // then
      expect((await readMe(token)).status).toEqual(401);
      expect((await readMe(otherSession)).status).toEqual(200);
    });

    it('accepts, renews and revokes a token issued before sessions had an id', async () => {
      // given
      const { user } = await bootstrap.utils.generalUtils.setupClaimed();
      const legacy = signLegacyToken(user.id, 10);
      const otherLegacy = signLegacyToken(user.id, 20);
      expect((await readMe(legacy)).status).toEqual(200);

      const renewed = await renew(legacy);
      expect((await readMe(renewed)).status).toEqual(200);

      // when
      const response = await post('/auth/logout', renewed);

      // then
      expect(response.status).toEqual(204);
      expect((await readMe(renewed)).status).toEqual(401);
      expect((await readMe(legacy)).status).toEqual(401);
      expect((await readMe(otherLegacy)).status).toEqual(200);
    });

    it('returns 401 without a token', async () => {
      // when
      const response = await request(bootstrap.app.getHttpServer()).post('/auth/logout');

      // then
      expect(response.status).toEqual(401);
    });

    it('forbids a personal api key', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupClaimed();
      const key = await post('/personal-api-keys', token).send({
        label: 'test key',
        scopes: [{ resource: Resource.Account, action: Action.Read }],
        access: { kind: 'all' },
      });
      const { value } = key.body as CreatePersonalApiKeyResponse;
      expect((await readMe(value)).status).toEqual(200);

      // when
      const response = await post('/auth/logout', value);

      // then
      expect(response.status).toEqual(403);
      expect((await readMe(token)).status).toEqual(200);
    });
  });

  it('keeps the public demo open to a revoked session', async () => {
    // given
    const { token } = await bootstrap.utils.generalUtils.setupClaimed();
    const { project } = await bootstrap.utils.demoUtils.setupDemoProject();
    await post('/auth/logout', token);

    // when
    const response = await request(bootstrap.app.getHttpServer())
      .get(`/projects/${project.id}/logs/v2`)
      .set('Authorization', `Bearer ${token}`);

    // then
    expect(response.status).toEqual(200);
  });

  it('does not accept a session when revocations cannot be read', async () => {
    // given
    const { token } = await bootstrap.utils.generalUtils.setupClaimed();
    jest
      .spyOn(bootstrap.app.get(RedisService), 'exists')
      .mockRejectedValueOnce(new Error('redis is down'));

    // when
    const response = await readMe(token);

    // then
    expect(response.status).toEqual(500);
    expect((await readMe(token)).status).toEqual(200);
  });
});
