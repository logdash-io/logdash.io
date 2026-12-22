import { UserTier } from '../../src/user/core/enum/user-tier.enum';
import { createTestApp } from '../utils/bootstrap';
import { HttpPingPushService } from '../../src/http-ping/push/http-ping-push.service';
import { HttpPingPingerService } from '../../src/http-ping/pinger/http-ping-pinger.service';
import { HttpMonitorMode } from '../../src/http-monitor/core/enums/http-monitor-mode.enum';
import { RedisService } from '../../src/shared/redis/redis.service';
import {
  HttpMonitorNormalized,
  HttpMonitorSerialized,
} from '../../src/http-monitor/core/entities/http-monitor.interface';
import { ClusterTier } from '../../src/cluster/core/enums/cluster-tier.enum';
import request from 'supertest';
import { Types } from 'mongoose';
import { PushPingRateLimit } from '../../src/shared/throttling/rate-limit.decorator';

describe('Http Ping Push (writes)', () => {
  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;
  let pushService: HttpPingPushService;

  beforeAll(async () => {
    bootstrap = await createTestApp();
    pushService = bootstrap.app.get(HttpPingPushService);
  });

  beforeEach(async () => {
    await bootstrap.methods.clearDatabase();
  });

  afterAll(async () => {
    await bootstrap.methods.afterAll();
  });

  it('creates successful ping when push record exists', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setup.token,
      projectId: setup.project.id,
      mode: HttpMonitorMode.Push,
    });

    // when
    await request(bootstrap.app.getHttpServer()).post(`/ping/${monitor.pushKey}`);
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const pings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitor.id,
    });
    expect(pings.length).toBe(1);
    expect(pings[0]).toMatchObject({
      statusCode: 200,
      responseTimeMs: 0,
      message: undefined,
    });
  });

  it('does not record a check when a single ping targets a push monitor', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setup.token,
      projectId: setup.project.id,
      mode: HttpMonitorMode.Push,
    });

    // when
    await bootstrap.app.get(HttpPingPingerService).pingSingleMonitor(monitor.id);

    // then
    const pings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitor.id,
    });
    expect(pings).toHaveLength(0);
  });

  it('creates failed ping when no push record exists', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setup.token,
      projectId: setup.project.id,
      mode: HttpMonitorMode.Push,
    });

    // when
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const pings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitor.id,
    });
    expect(pings.length).toBe(1);
    expect(pings[0]).toMatchObject({
      statusCode: 0,
      responseTimeMs: 0,
      message: 'Did not receive call for this time range',
    });
  });

  it('processes multiple push monitors correctly', async () => {
    // given
    const setupA = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const setupB = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const monitorA = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setupA.token,
      projectId: setupA.project.id,
      mode: HttpMonitorMode.Push,
    });
    const monitorB = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setupB.token,
      projectId: setupB.project.id,
      mode: HttpMonitorMode.Push,
    });

    // when
    await request(bootstrap.app.getHttpServer()).post(`/ping/${monitorA.pushKey}`);
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const pingsA = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitorA.id,
    });
    const pingsB = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitorB.id,
    });
    expect(pingsA.length).toBe(1);
    expect(pingsA[0].statusCode).toBe(200);
    expect(pingsB.length).toBe(1);
    expect(pingsB[0].statusCode).toBe(0);
  });

  it('deletes push record after processing', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setup.token,
      projectId: setup.project.id,
      mode: HttpMonitorMode.Push,
    });

    // when
    await request(bootstrap.app.getHttpServer()).post(`/ping/${monitor.pushKey}`);
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const pings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitor.id,
    });
    expect(pings.length).toBe(1);
    expect(pings[0].statusCode).toBe(200);

    const redisService = bootstrap.app.get(RedisService);
    const key = `http-ping-push:${monitor.id}`;
    const record = await redisService.get(key);
    expect(record).toBeNull();
  });

  it('handles large number of push monitors', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const monitors: HttpMonitorNormalized[] = [];
    for (let i = 0; i < 100; i++) {
      const monitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
      });
      monitors.push(monitor);
    }

    for (let i = 0; i < 50; i++) {
      await request(bootstrap.app.getHttpServer()).post(`/ping/${monitors[i].id}`);
    }

    // when
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
    expect(allPings.length).toBe(100);
    const successfulPings = allPings.filter((ping) => ping.statusCode === 200);
    const failedPings = allPings.filter((ping) => ping.statusCode === 0);
    expect(successfulPings.length).toBe(50);
    expect(failedPings.length).toBe(50);
  }, 30000);

  it('processes only push monitors, not pull monitors', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Pro,
    });
    const pushMonitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setup.token,
      projectId: setup.project.id,
      mode: HttpMonitorMode.Push,
    });
    const pullMonitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
      projectId: setup.project.id,
      mode: HttpMonitorMode.Pull,
      claimed: true,
    });

    // when
    await request(bootstrap.app.getHttpServer()).post(`/ping/${pushMonitor.pushKey}`);
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const pushPings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: pushMonitor.id,
    });
    const pullPings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: pullMonitor.id,
    });
    expect(pushPings.length).toBe(1);
    expect(pullPings.length).toBe(0);
  });

  it('handles empty push monitor list gracefully', async () => {
    // when
    await pushService.checkPushMonitors(Object.values(ClusterTier));

    // then
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
    expect(allPings.length).toBe(0);
  });

  describe('POST /ping/:pushKey', () => {
    const ping = (pushKey: string) =>
      request(bootstrap.app.getHttpServer()).post(`/ping/${pushKey}`);

    const readRecord = (httpMonitorId: string) =>
      bootstrap.app.get(RedisService).get(`http-ping-push:${httpMonitorId}`);

    const updateMode = async (
      httpMonitorId: string,
      token: string,
      mode: HttpMonitorMode,
    ): Promise<HttpMonitorSerialized> => {
      const response = await request(bootstrap.app.getHttpServer())
        .put(`/http_monitors/${httpMonitorId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ mode })
        .expect(200);

      return response.body as HttpMonitorSerialized;
    };

    it('accepts only the push key of a new monitor', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous({ userTier: UserTier.Pro });
      const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setup.token,
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
      });

      // when
      const byId = await ping(monitor.id);
      const recordAfterId = await readRecord(monitor.id);
      const byPushKey = await ping(monitor.pushKey!);
      const byIdAfterRecord = await ping(monitor.id);

      // then
      expect(Buffer.from(monitor.pushKey!, 'base64url')).toHaveLength(16);
      expect(byId.status).toBe(404);
      expect(recordAfterId).toBeNull();
      expect(byPushKey.status).toBe(201);
      expect(await readRecord(monitor.id)).not.toBeNull();
      expect(byIdAfterRecord.status).toBe(404);
    });

    it('keeps the record for five minutes from the first ping', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous();
      const monitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
      });
      const redis = bootstrap.app.get(RedisService).getClient();

      // when
      await ping(monitor.id);
      const ttl = await redis.ttl(`http-ping-push:${monitor.id}`);
      await redis.expire(`http-ping-push:${monitor.id}`, 100);
      await ping(monitor.id);

      // then
      expect(ttl).toBeGreaterThan(290);
      expect(ttl).toBeLessThanOrEqual(300);
      expect(await redis.ttl(`http-ping-push:${monitor.id}`)).toBeLessThanOrEqual(100);
    });

    it('keeps accepting the id of a legacy push monitor, also after an update', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous({ userTier: UserTier.Pro });
      const monitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
        claimed: true,
      });

      // when
      const updated = await updateMode(monitor.id, setup.token, HttpMonitorMode.Push);
      const response = await ping(monitor.id);

      // then
      expect(updated.pushKey).toBeUndefined();
      expect(response.status).toBe(201);
      expect(await readRecord(monitor.id)).not.toBeNull();
    });

    it('gives a monitor a push key when it changes to push mode and keeps it later', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous({ userTier: UserTier.Pro });
      const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setup.token,
        projectId: setup.project.id,
        mode: HttpMonitorMode.Pull,
      });

      // when
      const pushed = await updateMode(monitor.id, setup.token, HttpMonitorMode.Push);
      const [byId, byPushKey] = [await ping(monitor.id), await ping(pushed.pushKey!)];
      await updateMode(monitor.id, setup.token, HttpMonitorMode.Pull);
      const whilePulling = await ping(pushed.pushKey!);
      const pushedAgain = await updateMode(monitor.id, setup.token, HttpMonitorMode.Push);

      // then
      expect(monitor.pushKey).toBeUndefined();
      expect(pushed.pushKey).toEqual(expect.any(String));
      expect([byId.status, byPushKey.status, whilePulling.status]).toEqual([404, 201, 404]);
      expect(pushedAgain.pushKey).toBe(pushed.pushKey);
    });

    it('answers the same for an unknown key, a pull monitor and a monitor with a push key', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous({ userTier: UserTier.Pro });
      const pullMonitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: setup.project.id,
        mode: HttpMonitorMode.Pull,
      });
      const pushMonitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setup.token,
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
      });

      // when
      const responses = [
        await ping(new Types.ObjectId().toString()),
        await ping('AAAAAAAAAAAAAAAAAAAAAA'),
        await ping('x'.repeat(1000)),
        await ping(pullMonitor.id),
        await ping(pushMonitor.id),
      ];

      // then
      expect(responses.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
      expect(new Set(responses.map(({ text }) => text)).size).toBe(1);
    });

    it('stores nothing for an unknown monitor', async () => {
      // given
      const httpMonitorId = new Types.ObjectId().toString();

      // when
      const response = await ping(httpMonitorId);

      // then
      expect(response.status).toBe(404);
      expect(
        await bootstrap.app.get(RedisService).get(`http-ping-push:${httpMonitorId}`),
      ).toBeNull();
    });

    it('stores nothing for a pull monitor', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous();
      const monitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: setup.project.id,
        mode: HttpMonitorMode.Pull,
      });

      // when
      const response = await ping(monitor.id);

      // then
      expect(response.status).toBe(404);
      expect(await bootstrap.app.get(RedisService).get(`http-ping-push:${monitor.id}`)).toBeNull();
    });

    it('refuses pings over the per-address budget', async () => {
      // given
      const setup = await bootstrap.utils.generalUtils.setupAnonymous();
      const monitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
      });

      // when
      const statuses: number[] = [];
      for (let i = 0; i <= PushPingRateLimit.limit; i++) {
        statuses.push((await ping(monitor.id)).status);
      }

      // then
      expect(statuses.slice(0, -1).every((status) => status === 201)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
    });
  });
});
