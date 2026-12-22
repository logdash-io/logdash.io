import request from 'supertest';
import { createTestApp } from '../utils/bootstrap';
import { ClusterIngestKeySerialized } from '../../src/api-key/core/entities/api-key.interface';
import { CreateLogBody } from '../../src/log/core/dto/create-log.body';
import { LogLevel } from '../../src/log/core/enums/log-level.enum';
import { CreatePersonalApiKeyResponse } from '../../src/personal-api-key/core/dto/create-personal-api-key.response';
import { Action } from '../../src/personal-api-key/core/enums/action.enum';
import { Resource } from '../../src/personal-api-key/core/enums/resource.enum';
import { AccessRestriction } from '../../src/personal-api-key/core/types/access-restriction.type';

describe('GET /clusters/:clusterId/ingest-key', () => {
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

  function readIngestKey(clusterId: string, token: string): request.Test {
    return request(bootstrap.app.getHttpServer())
      .get(`/clusters/${clusterId}/ingest-key`)
      .set('Authorization', `Bearer ${token}`);
  }

  async function createPersonalKey(
    token: string,
    action: Action,
    access: AccessRestriction = { kind: 'all' },
  ): Promise<string> {
    const response = await request(bootstrap.app.getHttpServer())
      .post('/personal-api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({ label: 'key', scopes: [{ resource: Resource.Clusters, action }], access });

    expect(response.status).toBe(201);

    return (response.body as CreatePersonalApiKeyResponse).value;
  }

  it('returns the same key to a session and to a personal key with clusters:write', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();
    const personalKey = await createPersonalKey(token, Action.Write, {
      kind: 'clusters',
      ids: [cluster.id],
    });

    // when
    const viaSession = await readIngestKey(cluster.id, token);
    const viaPersonalKey = await readIngestKey(cluster.id, personalKey);

    // then
    expect([viaSession.status, viaPersonalKey.status]).toEqual([200, 200]);
    expect((viaSession.body as ClusterIngestKeySerialized).value).toMatch(/^ldi_/);
    expect(viaPersonalKey.body).toEqual(viaSession.body);
  });

  it('names the missing scope to a personal key with clusters:read', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();
    const personalKey = await createPersonalKey(token, Action.Read);

    // when
    const response = await readIngestKey(cluster.id, personalKey);

    // then
    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Missing scope clusters:write',
    });
    expect(await bootstrap.models.apiKeyModel.countDocuments({ clusterId: cluster.id })).toBe(0);
  });

  it('refuses a clusters:write key that is restricted to another domain', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();
    const other = await bootstrap.utils.generalUtils.setupAnonymous();
    const personalKey = await createPersonalKey(token, Action.Write, {
      kind: 'clusters',
      ids: [other.cluster.id],
    });

    // when
    const response = await readIngestKey(cluster.id, personalKey);

    // then
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      message: 'Personal API key is not scoped to this domain or service',
    });
  });

  it('returns one domain key on every read, also when the first reads race', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();

    // when
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(bootstrap.app.getHttpServer())
          .get(`/clusters/${cluster.id}/ingest-key`)
          .set('Authorization', `Bearer ${token}`),
      ),
    );

    // then
    const values = responses.map(({ body }) => (body as ClusterIngestKeySerialized).value);

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(values[0]).toMatch(/^ldi_/);
    expect(new Set(values).size).toEqual(1);
  });

  it('gives each domain its own key', async () => {
    // given
    const setupA = await bootstrap.utils.generalUtils.setupAnonymous();
    const setupB = await bootstrap.utils.generalUtils.setupAnonymous();

    // when
    const [responseA, responseB] = await Promise.all([
      request(bootstrap.app.getHttpServer())
        .get(`/clusters/${setupA.cluster.id}/ingest-key`)
        .set('Authorization', `Bearer ${setupA.token}`),
      request(bootstrap.app.getHttpServer())
        .get(`/clusters/${setupB.cluster.id}/ingest-key`)
        .set('Authorization', `Bearer ${setupB.token}`),
    ]);

    // then
    expect((responseA.body as ClusterIngestKeySerialized).value).not.toEqual(
      (responseB.body as ClusterIngestKeySerialized).value,
    );
  });

  it('does not let a user from another domain read the key', async () => {
    // given
    const setupA = await bootstrap.utils.generalUtils.setupAnonymous();
    const setupB = await bootstrap.utils.generalUtils.setupAnonymous();

    // when
    const response = await request(bootstrap.app.getHttpServer())
      .get(`/clusters/${setupA.cluster.id}/ingest-key`)
      .set('Authorization', `Bearer ${setupB.token}`);

    // then
    expect(response.status).toEqual(403);
  });

  it('stops accepting logs once its domain is deleted', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();
    const keyResponse = await request(bootstrap.app.getHttpServer())
      .get(`/clusters/${cluster.id}/ingest-key`)
      .set('Authorization', `Bearer ${token}`);
    const { value } = keyResponse.body as ClusterIngestKeySerialized;

    await request(bootstrap.app.getHttpServer())
      .delete(`/clusters/${cluster.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const log: CreateLogBody = {
      createdAt: new Date().toISOString(),
      message: 'after deletion',
      level: LogLevel.Info,
    };

    // when
    const response = await request(bootstrap.app.getHttpServer())
      .post('/logs')
      .set('project-api-key', value)
      .send(log);

    // then
    expect(response.status).toEqual(401);
  });
});
