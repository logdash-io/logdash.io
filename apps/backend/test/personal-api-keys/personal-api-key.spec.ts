import request from 'supertest';
import { Types } from 'mongoose';
import { createTestApp } from '../utils/bootstrap';
import { Action } from '../../src/personal-api-key/core/enums/action.enum';
import { Resource } from '../../src/personal-api-key/core/enums/resource.enum';
import { CreatePersonalApiKeyResponse } from '../../src/personal-api-key/core/dto/create-personal-api-key.response';
import { WhoamiResponse } from '../../src/personal-api-key/core/dto/whoami.response';
import { PersonalApiKeySerialized } from '../../src/personal-api-key/core/entities/personal-api-key.interface';

describe('Personal API keys (CRUD under JWT)', () => {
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

  const createBody = () => ({
    label: 'My CLI key',
    scopes: [
      { resource: Resource.Logs, action: Action.Read },
      { resource: Resource.Metrics, action: Action.Read },
    ],
    access: { kind: 'all' },
  });

  describe('happy path create -> list -> whoami -> revoke', () => {
    it('creates a key returning the plaintext value once, then lists/whoami/revokes it', async () => {
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();

      // create
      const createResponse = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`)
        .send(createBody());

      expect(createResponse.status).toBe(201);
      const created = createResponse.body as CreatePersonalApiKeyResponse;
      expect(typeof created.value).toBe('string');
      expect(created.value.startsWith('ldp_')).toBe(true);
      expect(created.prefix).toBe(created.value.slice(0, 12));
      expect(created.prefix.startsWith('ldp_')).toBe(true);
      expect(created.id).toBeDefined();
      expect(created.label).toBe('My CLI key');
      expect(created.scopes).toHaveLength(2);

      const keyId = created.id;
      const prefix = created.prefix;

      // list
      const listResponse = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`);

      expect(listResponse.status).toBe(200);
      const keys = listResponse.body as PersonalApiKeySerialized[];
      expect(keys).toHaveLength(1);
      expect(keys[0].id).toBe(keyId);
      expect(keys[0].prefix).toBe(prefix);

      // whoami (JWT) returns identity
      const whoamiResponse = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys/whoami')
        .set('Authorization', `Bearer ${token}`);

      expect(whoamiResponse.status).toBe(200);
      const whoami = whoamiResponse.body as WhoamiResponse;
      expect(whoami.userId).toBeDefined();
      expect(whoami.access).toEqual({ kind: 'all' });
      // JWT is implicitly all-access
      expect(Array.isArray(whoami.scopes)).toBe(true);
      expect(whoami.scopes.length).toBeGreaterThan(0);

      // revoke
      const deleteResponse = await request(bootstrap.app.getHttpServer())
        .delete(`/personal-api-keys/${keyId}`)
        .set('Authorization', `Bearer ${token}`);

      expect(deleteResponse.status).toBe(204);
    });
  });

  describe('create validation', () => {
    it.each([
      [
        'a scope above its max grant',
        { scopes: [{ resource: Resource.Logs, action: Action.Write }] },
      ],
      [
        'a domain scope above its max grant',
        { scopes: [{ resource: Resource.Clusters, action: Action.Delete }] },
      ],
      ['a removed resource', { scopes: [{ resource: 'payments', action: Action.Read }] }],
      ['an expiry in the past', { expiresAt: new Date(Date.now() - 60_000).toISOString() }],
      ['a domain restriction with no domains', { access: { kind: 'clusters', ids: [] } }],
      ['a service restriction with no services', { access: { kind: 'projects', ids: [] } }],
    ])('returns 400 for %s', async (_label, override) => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();

      // when
      const response = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`)
        .send({ ...createBody(), ...override });

      // then
      expect(response.status).toBe(400);
      expect(await bootstrap.models.personalApiKeyModel.countDocuments()).toBe(0);
    });

    it('creates a monitors delete key with no expiry', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();
      const scopes = [{ resource: Resource.Monitors, action: Action.Delete }];

      // when
      const response = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`)
        .send({ ...createBody(), scopes });

      // then
      expect(response.status).toBe(201);
      const stored = await bootstrap.models.personalApiKeyModel.findOne().lean();
      expect(stored!.scopes).toEqual(scopes);
      expect(stored!.expiresAt).toBeUndefined();
    });
  });

  describe('create response secrecy', () => {
    it('returns value only on create; list never returns value or hash', async () => {
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();

      const createResponse = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`)
        .send(createBody());

      expect(createResponse.body).toHaveProperty('value');
      expect(createResponse.body).not.toHaveProperty('hash');

      const listResponse = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`);

      for (const key of listResponse.body as PersonalApiKeySerialized[]) {
        expect(key).not.toHaveProperty('value');
        expect(key).not.toHaveProperty('hash');
      }
    });
  });

  describe('whoami identity (JWT)', () => {
    it('returns the authenticated user id under a session token', async () => {
      const { token, user } = await bootstrap.utils.generalUtils.setupAnonymous();

      const whoamiResponse = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys/whoami')
        .set('Authorization', `Bearer ${token}`);

      expect(whoamiResponse.status).toBe(200);
      expect((whoamiResponse.body as WhoamiResponse).userId).toBe(user.id);
    });
  });

  describe('ownership', () => {
    it('returns 403/404 when a non-owner tries to revoke a key', async () => {
      const owner = await bootstrap.utils.generalUtils.setupAnonymous();
      const other = await bootstrap.utils.generalUtils.setupAnonymous();

      const createResponse = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${owner.token}`)
        .send(createBody());

      const keyId = (createResponse.body as CreatePersonalApiKeyResponse).id;

      const deleteResponse = await request(bootstrap.app.getHttpServer())
        .delete(`/personal-api-keys/${keyId}`)
        .set('Authorization', `Bearer ${other.token}`);

      expect([403, 404]).toContain(deleteResponse.status);

      // the key still belongs to the owner and is still listed for them
      const ownerList = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys')
        .set('Authorization', `Bearer ${owner.token}`);

      const ownerKeys = ownerList.body as PersonalApiKeySerialized[];
      expect(ownerKeys).toHaveLength(1);
      expect(ownerKeys[0].id).toBe(keyId);
    });

    it('returns 404 when revoking a non-existent key', async () => {
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();

      const deleteResponse = await request(bootstrap.app.getHttpServer())
        .delete(`/personal-api-keys/${new Types.ObjectId().toString()}`)
        .set('Authorization', `Bearer ${token}`);

      expect(deleteResponse.status).toBe(404);
    });
  });

  describe('revoked keys are excluded from list', () => {
    it('does not return a revoked key in the list', async () => {
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();

      const createResponse = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`)
        .send(createBody());

      const keyId = (createResponse.body as CreatePersonalApiKeyResponse).id;

      await request(bootstrap.app.getHttpServer())
        .delete(`/personal-api-keys/${keyId}`)
        .set('Authorization', `Bearer ${token}`);

      const listResponse = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`);

      expect(listResponse.status).toBe(200);
      expect(listResponse.body).toHaveLength(0);
    });

    it('rejects a revoked key right away, even when it was used just before', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();

      const createResponse = await request(bootstrap.app.getHttpServer())
        .post('/personal-api-keys')
        .set('Authorization', `Bearer ${token}`)
        .send(createBody());

      const created = createResponse.body as CreatePersonalApiKeyResponse;

      const whoamiBeforeRevoke = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys/whoami')
        .set('Authorization', `Bearer ${created.value}`);

      expect(whoamiBeforeRevoke.status).toBe(200);

      // when
      await request(bootstrap.app.getHttpServer())
        .delete(`/personal-api-keys/${created.id}`)
        .set('Authorization', `Bearer ${token}`);

      // then
      const whoamiAfterRevoke = await request(bootstrap.app.getHttpServer())
        .get('/personal-api-keys/whoami')
        .set('Authorization', `Bearer ${created.value}`);

      expect(whoamiAfterRevoke.status).toBe(401);
    });
  });

  describe('authentication', () => {
    it('rejects unauthenticated requests', async () => {
      const response = await request(bootstrap.app.getHttpServer()).get('/personal-api-keys');

      expect(response.status).toBe(401);
    });
  });
});
