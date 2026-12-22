import request from 'supertest';
import { ApiKeyEncryptionService } from '../../src/api-key/encryption/api-key-encryption.service';
import {
  ApiKeySerialized,
  ClusterIngestKeySerialized,
} from '../../src/api-key/core/entities/api-key.interface';
import {
  decryptIngestKeyValue,
  encryptIngestKeyValue,
  hashIngestKeyValue,
} from '../../src/api-key/core/ingest-key.encryption';
import { CreateLogBody } from '../../src/log/core/dto/create-log.body';
import { LogLevel } from '../../src/log/core/enums/log-level.enum';
import { APP_LOGGER } from '../../src/shared/logdash/logdash-tokens';
import { LogdashLogger } from '../../src/shared/logdash/aggregate-logger';
import { RedisService } from '../../src/shared/redis/redis.service';
import { createTestApp } from '../utils/bootstrap';

describe('Ingest keys at rest', () => {
  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;

  const LEGACY_VALUE = 'mAbCdEf8GhIjKl2MnOpQr5StUvWx0YzA';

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

  function sendLog(key: string): request.Test {
    const log: CreateLogBody = {
      createdAt: new Date().toISOString(),
      message: 'hello',
      level: LogLevel.Info,
    };

    return request(bootstrap.app.getHttpServer())
      .post('/logs')
      .set('project-api-key', key)
      .send(log);
  }

  function readServiceKeys(projectId: string, token: string): request.Test {
    return request(bootstrap.app.getHttpServer())
      .get(`/projects/${projectId}/api_keys`)
      .set('Authorization', `Bearer ${token}`);
  }

  function readDomainKey(clusterId: string, token: string): request.Test {
    return request(bootstrap.app.getHttpServer())
      .get(`/clusters/${clusterId}/ingest-key`)
      .set('Authorization', `Bearer ${token}`);
  }

  function encryptPlainValues(): Promise<void> {
    return bootstrap.app.get(ApiKeyEncryptionService).encryptPlainValues();
  }

  async function removeCronTicks(): Promise<void> {
    await bootstrap.app.get(RedisService).delPattern('cron-tick:*');
  }

  async function storeLegacyServiceKey(projectId: string): Promise<void> {
    await bootstrap.models.apiKeyModel.deleteMany({ projectId });
    await bootstrap.models.apiKeyModel.create({ projectId, value: LEGACY_VALUE });
  }

  it('stores a new service key without its value and accepts logs with it', async () => {
    // given
    const { project, token, apiKey } = await bootstrap.utils.generalUtils.setupAnonymous();

    // when
    const stored = await bootstrap.models.apiKeyModel.findOne({ projectId: project.id }).lean();
    const [first, second] = [
      await readServiceKeys(project.id, token),
      await readServiceKeys(project.id, token),
    ];

    // then
    expect(stored).not.toHaveProperty('value');
    expect(stored?.valueHash).toBe(hashIngestKeyValue(apiKey.value));
    expect(stored?.encryptedValue).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain(apiKey.value);
    expect((first.body as ApiKeySerialized[])[0].value).toBe(apiKey.value);
    expect(second.body).toEqual(first.body);
    expect((await sendLog(apiKey.value)).status).toBe(201);
  });

  it('stores a new domain key without its value and returns the same key on every read', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();

    // when
    const first = await readDomainKey(cluster.id, token);
    const second = await readDomainKey(cluster.id, token);
    const { value } = first.body as ClusterIngestKeySerialized;
    const stored = await bootstrap.models.apiKeyModel.findOne({ clusterId: cluster.id }).lean();

    // then
    expect(value).toMatch(/^ldi_/);
    expect((second.body as ClusterIngestKeySerialized).value).toBe(value);
    expect(stored).not.toHaveProperty('value');
    expect((await sendLog(value)).status).toBe(201);
  });

  it('accepts a legacy plain key before and after the conversion', async () => {
    // given
    const { project, token } = await bootstrap.utils.generalUtils.setupAnonymous();
    await storeLegacyServiceKey(project.id);

    // when
    const logBefore = await sendLog(LEGACY_VALUE);
    const readBefore = await readServiceKeys(project.id, token);

    await encryptPlainValues();
    await bootstrap.app.get(RedisService).flushAll();

    const logAfter = await sendLog(LEGACY_VALUE);
    const readAfter = await readServiceKeys(project.id, token);
    const stored = await bootstrap.models.apiKeyModel.findOne({ projectId: project.id }).lean();

    // then
    expect([logBefore.status, logAfter.status]).toEqual([201, 201]);
    expect((readBefore.body as ApiKeySerialized[])[0].value).toBe(LEGACY_VALUE);
    expect(readAfter.body).toEqual(readBefore.body);
    expect(stored).not.toHaveProperty('value');
    expect(stored?.valueHash).toBe(hashIngestKeyValue(LEGACY_VALUE));
  });

  it('converts a legacy domain key without replacing it', async () => {
    // given
    const { cluster, token } = await bootstrap.utils.generalUtils.setupAnonymous();
    await bootstrap.models.apiKeyModel.create({ clusterId: cluster.id, value: LEGACY_VALUE });

    // when
    const before = await readDomainKey(cluster.id, token);
    await encryptPlainValues();
    const after = await readDomainKey(cluster.id, token);

    // then
    expect((before.body as ClusterIngestKeySerialized).value).toBe(LEGACY_VALUE);
    expect((after.body as ClusterIngestKeySerialized).value).toBe(LEGACY_VALUE);
    expect(await bootstrap.models.apiKeyModel.countDocuments({ clusterId: cluster.id })).toBe(1);
  });

  it('converts more than one batch when two instances run at once, and changes nothing later', async () => {
    // given
    const values = Array.from({ length: 501 }, (_, index) => `${LEGACY_VALUE}${index}`);
    await bootstrap.models.apiKeyModel.insertMany(
      values.map((value, index) => ({ projectId: `project-${index}`, value })),
    );

    // when
    await Promise.all([encryptPlainValues(), encryptPlainValues()]);
    const converted = await bootstrap.models.apiKeyModel.find().sort({ _id: 1 }).lean();
    await encryptPlainValues();

    // then
    expect(converted.map((key) => decryptIngestKeyValue(key.encryptedValue))).toEqual(values);
    expect(converted.map((key) => key.valueHash)).toEqual(values.map(hashIngestKeyValue));
    expect(converted.filter((key) => 'value' in key)).toEqual([]);
    expect(await bootstrap.models.apiKeyModel.find().sort({ _id: 1 }).lean()).toEqual(converted);
  });

  it('does not convert while the previous container can still serve requests', async () => {
    // given
    const service = bootstrap.app.get(ApiKeyEncryptionService);
    await bootstrap.models.apiKeyModel.create({ projectId: 'project', value: LEGACY_VALUE });
    const uptime = jest.spyOn(process, 'uptime');

    // when
    uptime.mockReturnValue(30);
    await service.runCron();
    const afterBoot = await bootstrap.models.apiKeyModel.countDocuments({ value: LEGACY_VALUE });

    uptime.mockReturnValue(3_600);
    await service.runCron();
    const later = await bootstrap.models.apiKeyModel.countDocuments({ value: LEGACY_VALUE });

    // then
    expect([afterBoot, later]).toEqual([1, 0]);
  });

  it('restores the plain values for a rollback, holds the cron, and converts them again later', async () => {
    // given
    const { apiKey: newKey } = await bootstrap.utils.generalUtils.setupAnonymous();
    const legacy = await bootstrap.utils.generalUtils.setupAnonymous();
    const service = bootstrap.app.get(ApiKeyEncryptionService);
    const { apiKeyModel } = bootstrap.models;
    jest.spyOn(process, 'uptime').mockReturnValue(3_600);
    await storeLegacyServiceKey(legacy.project.id);
    await service.runCron();
    const values = [newKey.value, LEGACY_VALUE];
    const findByPlainValue = (): Promise<unknown[]> =>
      Promise.all(values.map((value) => apiKeyModel.exists({ value })));

    // when
    const converted = await findByPlainValue();
    const first = await service.restorePlainValues();
    const second = await service.restorePlainValues();
    const restored = await findByPlainValue();
    const logs = [await sendLog(newKey.value), await sendLog(LEGACY_VALUE)];

    await removeCronTicks();
    await service.runCron();
    const held = await findByPlainValue();

    await bootstrap.app.get(RedisService).flushAll();
    await service.runCron();
    const convertedAgain = await findByPlainValue();

    // then
    const found = [expect.anything(), expect.anything()];

    expect(converted).toEqual([null, null]);
    expect(first).toEqual({ restored: 2, failed: 0 });
    expect(second).toEqual({ restored: 0, failed: 0 });
    expect(restored).toEqual(found);
    expect(logs.map(({ status }) => status)).toEqual([201, 201]);
    expect(held).toEqual(found);
    expect(convertedAgain).toEqual([null, null]);
    expect((await sendLog(LEGACY_VALUE)).status).toBe(201);
  });

  it('restores more than one batch and counts the keys that it cannot decrypt', async () => {
    // given
    const values = Array.from({ length: 501 }, (_, index) => `${LEGACY_VALUE}${index}`);
    await bootstrap.models.apiKeyModel.insertMany([
      ...values.map((value) => ({ projectId: value, ...encryptIngestKeyValue(value) })),
      { projectId: 'broken', valueHash: 'hash', encryptedValue: 'v1:broken' },
    ]);
    const service = bootstrap.app.get(ApiKeyEncryptionService);

    // when
    const first = await service.restorePlainValues();
    const second = await service.restorePlainValues();

    // then
    expect(first).toEqual({ restored: 501, failed: 1 });
    expect(second).toEqual({ restored: 0, failed: 1 });
    expect(await bootstrap.models.apiKeyModel.distinct('value')).toEqual([...values].sort());
  });

  it('reports a changed ciphertext and still accepts logs with the key', async () => {
    // given
    const { project, token, apiKey } = await bootstrap.utils.generalUtils.setupAnonymous();
    const { encryptedValue } = encryptIngestKeyValue(apiKey.value);
    const last = encryptedValue.at(-2) === 'A' ? 'B' : 'A';
    await bootstrap.models.apiKeyModel.updateOne(
      { projectId: project.id },
      { encryptedValue: `${encryptedValue.slice(0, -2)}${last}${encryptedValue.at(-1)}` },
    );
    const logError = jest.spyOn(bootstrap.app.get<LogdashLogger>(APP_LOGGER), 'error');

    // when
    const read = await readServiceKeys(project.id, token);
    const log = await sendLog(apiKey.value);

    // then
    expect(read.status).toBe(500);
    expect(JSON.stringify(read.body)).not.toContain(apiKey.value);
    expect(logError).toHaveBeenCalledWith(
      'Unhandled request error',
      expect.objectContaining({
        error: 'The ingest key cannot be decrypted: wrong secret or changed ciphertext',
      }),
    );
    expect(log.status).toBe(201);
  });

  it('gives the same value a new ciphertext every time', () => {
    const first = encryptIngestKeyValue(LEGACY_VALUE);
    const second = encryptIngestKeyValue(LEGACY_VALUE);

    expect(first.valueHash).toBe(second.valueHash);
    expect(first.encryptedValue).not.toBe(second.encryptedValue);
    expect(decryptIngestKeyValue(first.encryptedValue)).toBe(LEGACY_VALUE);
    expect(() => decryptIngestKeyValue('v2:unknown')).toThrow(
      'The ingest key has no readable encrypted value',
    );
  });
});
