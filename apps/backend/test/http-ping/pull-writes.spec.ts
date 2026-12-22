import { expect } from '@jest/globals';
import { Resolver } from 'node:dns/promises';
import nock from 'nock';
import { createTestApp } from '../utils/bootstrap';
import { URL_STUB } from '../utils/http-monitor-utils';
import { HttpPingPingerService } from '../../src/http-ping/pinger/http-ping-pinger.service';
import { ClusterTier } from '../../src/cluster/core/enums/cluster-tier.enum';
import { UserTier } from '../../src/user/core/enum/user-tier.enum';
import { HttpMonitorMode } from '../../src/http-monitor/core/enums/http-monitor-mode.enum';
import { HttpPingNormalized } from '../../src/http-ping/core/entities/http-ping.interface';

describe('Http Ping (writes)', () => {
  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;
  let schedulerService: HttpPingPingerService;

  beforeAll(async () => {
    bootstrap = await createTestApp();
    schedulerService = bootstrap.app.get(HttpPingPingerService);
    nock(URL_STUB).persist().get('/').reply(200, 'ok');
  });

  beforeEach(async () => {
    await bootstrap.methods.clearDatabase();
  });

  afterAll(async () => {
    // nock interceptors are global and survive across spec files when jest runs
    // in band, so make sure this suite does not leak its mocks into the next one.
    nock.cleanAll();
    await bootstrap.methods.afterAll();
  });

  it('stores pings for multiple monitors', async () => {
    // given
    const setupA = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    const setupB = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    const monitorA = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setupA.token,
      projectId: setupA.project.id,
    });
    const monitorB = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setupB.token,
      projectId: setupB.project.id,
    });

    // when
    await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);
    await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

    // then
    const pingsA = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitorA.id,
    });
    const pingsB = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitorB.id,
    });
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
    expect(pingsA.length).toBe(2);
    expect(pingsB.length).toBe(2);
    expect(allPings.length).toBe(4);
  });

  it('handles pings for a large number of monitors', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    for (let i = 0; i < 1000; i++) {
      await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        token: setup.token,
        projectId: setup.project.id,
        claimed: true,
      });
    }

    // when
    await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

    // then
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
    expect(allPings.length).toBe(1000);
  }, 30000);

  it('handles pings for large number of monitors', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });

    await Promise.all(
      Array.from({ length: 1000 }, () =>
        bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
          clusterId: setup.cluster.id,
          claimed: true,
        }),
      ),
    );

    // when
    await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

    // then
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
    expect(allPings.length).toBe(1000);
  }, 30000);

  it('stores pings with failed status code', async () => {
    // given
    const { token, project } = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    // The pinger runs every url through the ssrf guard, which resolves the
    // hostname before the request is made, so nock alone is not enough - the
    // host has to be a real, publicly resolvable one. example.net is reserved
    // for documentation (RFC 2606) and resolves to a public address.
    const anotherUrl = 'https://example.net';
    const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token,
      projectId: project.id,
      url: anotherUrl,
    });
    nock(anotherUrl).persist().get('/').delay(10).reply(403);

    // when
    await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

    // then
    const pings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitor.id,
    });
    expect(pings.length).toBe(1);
    expect(pings[0]).toMatchObject({
      statusCode: 403,
      responseTimeMs: expect.any(Number),
      message: 'Forbidden',
    });
  });

  it('does not ping monitors for users with other tier', async () => {
    // given
    const setupA = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.Free,
    });
    const setupB = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    const monitorA = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setupA.token,
      projectId: setupA.project.id,
    });
    const monitorB = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token: setupB.token,
      projectId: setupB.project.id,
    });

    // when
    await schedulerService.tryPingMonitors([ClusterTier.Free]);

    // then
    const pingsA = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitorA.id,
    });
    const pingsB = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: monitorB.id,
    });
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
    expect(pingsA.length).toBe(1);
    expect(pingsB.length).toBe(0);
    expect(allPings.length).toBe(1);
  });

  it('writes nothing when every monitor is claimed', async () => {
    // given
    const { token, project } = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token,
      projectId: project.id,
    });

    // when
    await schedulerService.tryPingUnclaimedMonitors();

    // then
    expect(await bootstrap.utils.httpPingUtils.getAllPings()).toHaveLength(0);
  });

  it('pings unclaimed pull monitors of every project and skips unclaimed push monitors', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });
    const otherProject = await bootstrap.utils.projectUtils.createDefaultProject({
      userId: setup.user.id,
      clusterId: setup.cluster.id,
    });

    const unclaimedPullMonitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
      projectId: setup.project.id,
      name: 'Unclaimed pull monitor',
      url: URL_STUB,
    });
    const unclaimedPullMonitorInOtherProject =
      await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: otherProject.id,
        name: 'Unclaimed pull monitor in another project',
        url: URL_STUB,
      });
    const unclaimedPushMonitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
      projectId: setup.project.id,
      name: 'Unclaimed push monitor',
      url: URL_STUB,
      mode: HttpMonitorMode.Push,
    });

    // when
    await schedulerService.tryPingUnclaimedMonitors();

    // then
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();

    expect(allPings.map((ping) => ping.httpMonitorId).sort()).toEqual(
      [unclaimedPullMonitor.id, unclaimedPullMonitorInOtherProject.id].sort(),
    );
    expect(
      await bootstrap.utils.httpPingUtils.getMonitorPings({
        httpMonitorId: unclaimedPushMonitor.id,
      }),
    ).toHaveLength(0);
  });

  it('pings unclaimed monitors with dedicated method', async () => {
    // given
    const { token, project } = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });

    const claimedMonitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token,
      projectId: project.id,
    });

    const unclaimedMonitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
      projectId: project.id,
      name: 'Unclaimed Monitor',
      url: URL_STUB,
    });

    // when
    await schedulerService.tryPingUnclaimedMonitors();

    // then
    const claimedMonitorPings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: claimedMonitor.id,
    });
    const unclaimedMonitorPings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: unclaimedMonitor.id,
    });
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();

    expect(claimedMonitorPings.length).toBe(0);
    expect(unclaimedMonitorPings.length).toBe(1);
    expect(allPings.length).toBe(1);

    // Verify only the unclaimed monitor was pinged
    expect(allPings[0].httpMonitorId).toBe(unclaimedMonitor.id);
  });

  it('does not ping unclaimed monitors when using claimed monitor method', async () => {
    // given
    const { token, project } = await bootstrap.utils.generalUtils.setupAnonymous({
      userTier: UserTier.EarlyBird,
    });

    const claimedMonitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
      token,
      projectId: project.id,
    });

    const unclaimedMonitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
      projectId: project.id,
      name: 'Unclaimed Monitor',
      url: URL_STUB,
    });

    // when
    await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

    // then
    const claimedMonitorPings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: claimedMonitor.id,
    });
    const unclaimedMonitorPings = await bootstrap.utils.httpPingUtils.getMonitorPings({
      httpMonitorId: unclaimedMonitor.id,
    });
    const allPings = await bootstrap.utils.httpPingUtils.getAllPings();

    expect(claimedMonitorPings.length).toBe(1);
    expect(unclaimedMonitorPings.length).toBe(0);
    expect(allPings.length).toBe(1);

    // Verify the ping was created for the claimed monitor only
    expect(allPings[0].httpMonitorId).toBe(claimedMonitor.id);
  });

  describe('when many monitors get no response at once', () => {
    async function storeMonitors(dto: {
      clusterId: string;
      answering: number;
      unanswered: number;
    }): Promise<void> {
      for (let i = 0; i < dto.unanswered; i++) {
        const url = `https://example.org/unanswered-${i}`;
        nock('https://example.org')
          .get(`/unanswered-${i}`)
          .replyWithError(Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }));
        await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
          clusterId: dto.clusterId,
          url,
          claimed: true,
        });
      }

      for (let i = 0; i < dto.answering; i++) {
        await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
          clusterId: dto.clusterId,
          url: URL_STUB,
          claimed: true,
        });
      }
    }

    it('drops the unanswered pings when most monitors fail, since the outage is ours', async () => {
      // given
      const { cluster } = await bootstrap.utils.generalUtils.setupAnonymous({
        userTier: UserTier.EarlyBird,
      });
      await storeMonitors({ clusterId: cluster.id, unanswered: 6, answering: 2 });

      // when
      await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

      // then
      const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
      expect(allPings.length).toBe(2);
      expect(allPings.every((ping) => ping.statusCode === 200)).toBe(true);
    });

    it('keeps the unanswered pings when most monitors answer', async () => {
      // given
      const { cluster } = await bootstrap.utils.generalUtils.setupAnonymous({
        userTier: UserTier.EarlyBird,
      });
      await storeMonitors({ clusterId: cluster.id, unanswered: 5, answering: 6 });

      // when
      await schedulerService.tryPingMonitors([ClusterTier.EarlyBird]);

      // then
      const allPings = await bootstrap.utils.httpPingUtils.getAllPings();
      expect(allPings.length).toBe(11);
      expect(allPings.filter((ping) => ping.statusCode === 0).length).toBe(5);
    });
  });

  describe('when the request never gets a response', () => {
    async function pingOnce(url: string): Promise<HttpPingNormalized> {
      const { project } = await bootstrap.utils.generalUtils.setupAnonymous();
      const monitor = await bootstrap.utils.httpMonitorsUtils.storeHttpMonitor({
        projectId: project.id,
        url,
        claimed: true,
      });

      await schedulerService.pingSingleMonitor(monitor.id);

      const [ping] = await bootstrap.utils.httpPingUtils.getMonitorPings({
        httpMonitorId: monitor.id,
      });
      return ping;
    }

    it('describes blocked and unresolvable hosts the same way, without the address', async () => {
      // given
      const notFound = Object.assign(new Error('queryA ENOTFOUND missing.invalid'), {
        code: 'ENOTFOUND',
      });
      const resolve4 = jest.spyOn(Resolver.prototype, 'resolve4').mockRejectedValue(notFound);
      const resolve6 = jest.spyOn(Resolver.prototype, 'resolve6').mockRejectedValue(notFound);

      // when
      const blockedPing = await pingOnce('http://10.1.2.3/');
      const missingPing = await pingOnce('https://missing.invalid/');
      resolve4.mockRestore();
      resolve6.mockRestore();

      // then
      expect(blockedPing).toMatchObject({
        statusCode: 0,
        message: 'Hostname does not resolve to a public address',
      });
      expect(missingPing.message).toBe(blockedPing.message);
      expect(blockedPing.message).not.toContain('10.1.2.3');
    });

    it('names the network failure instead of passing on the raw error', async () => {
      // given
      const url = 'https://example.org';
      nock(url)
        .get('/')
        .replyWithError(
          Object.assign(new Error('connect ECONNREFUSED 10.9.9.9:443'), { code: 'ECONNREFUSED' }),
        );

      // when
      const ping = await pingOnce(url);

      // then
      expect(ping).toMatchObject({ statusCode: 0, message: 'Connection refused' });
    });
  });
});
