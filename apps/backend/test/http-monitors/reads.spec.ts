import request from 'supertest';
import { createTestApp } from '../utils/bootstrap';
import { HttpMonitorStatus } from '../../src/http-monitor/status/enum/http-monitor-status.enum';
import { HttpMonitorStatusService } from '../../src/http-monitor/status/http-monitor-status.service';
import { HttpMonitorSerialized } from '../../src/http-monitor/core/entities/http-monitor.interface';
import { HttpMonitorMode } from '../../src/http-monitor/core/enums/http-monitor-mode.enum';
import { CreatePersonalApiKeyResponse } from '../../src/personal-api-key/core/dto/create-personal-api-key.response';
import { Action } from '../../src/personal-api-key/core/enums/action.enum';
import { Resource } from '../../src/personal-api-key/core/enums/resource.enum';
import { getEnvConfig } from '../../src/shared/configs/env-configs';
import { RedisService } from '../../src/shared/redis/redis.service';
import { UserTier } from '../../src/user/core/enum/user-tier.enum';

describe('HttpMonitorCoreController (reads)', () => {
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

  describe('push key', () => {
    async function setupPushMonitor() {
      const setup = await bootstrap.utils.generalUtils.setupClaimed({ userTier: UserTier.Pro });
      const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setup.token,
        projectId: setup.project.id,
        mode: HttpMonitorMode.Push,
      });

      return { ...setup, monitor };
    }

    it('is in every owner response of a push monitor', async () => {
      // given
      const { cluster, project, token, monitor } = await setupPushMonitor();

      // when
      const responses = await Promise.all(
        [`/clusters/${cluster.id}/http_monitors`, `/projects/${project.id}/http_monitors`].map(
          (path) =>
            request(bootstrap.app.getHttpServer())
              .get(path)
              .set('Authorization', `Bearer ${token}`),
        ),
      );

      // then
      expect(monitor.pushKey).toEqual(expect.any(String));
      expect(
        responses.map(({ body }) => (body as HttpMonitorSerialized[]).map((item) => item.pushKey)),
      ).toEqual([[monitor.pushKey], [monitor.pushKey]]);
    });

    it.each([
      { action: Action.Read, isVisible: false },
      { action: Action.Write, isVisible: true },
    ])(
      'is visible to a personal key with monitors:$action: $isVisible',
      async ({ action, isVisible }) => {
        // given
        const { cluster, project, token, monitor } = await setupPushMonitor();
        const keyResponse = await request(bootstrap.app.getHttpServer())
          .post('/personal-api-keys')
          .set('Authorization', `Bearer ${token}`)
          .send({
            label: 'key',
            scopes: [{ resource: Resource.Monitors, action }],
            access: { kind: 'all' },
          });
        const { value } = keyResponse.body as CreatePersonalApiKeyResponse;

        // when
        const responses = await Promise.all(
          [`/clusters/${cluster.id}/http_monitors`, `/projects/${project.id}/http_monitors`].map(
            (path) =>
              request(bootstrap.app.getHttpServer())
                .get(path)
                .set('Authorization', `Bearer ${value}`),
          ),
        );

        // then
        for (const { status, body } of responses) {
          expect(status).toBe(200);
          expect(body).toHaveLength(1);
          expect((body as HttpMonitorSerialized[])[0].id).toBe(monitor.id);
          expect((body as HttpMonitorSerialized[])[0].pushKey).toBe(
            isVisible ? monitor.pushKey : undefined,
          );
        }
      },
    );

    it('is absent from a pull monitor', async () => {
      // given
      const { token, project } = await bootstrap.utils.generalUtils.setupAnonymous();

      // when
      const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token,
        projectId: project.id,
      });

      // then
      expect(monitor.pushKey).toBeUndefined();
      expect(
        await bootstrap.models.httpMonitorModel.findById(monitor.id).lean(),
      ).not.toHaveProperty('pushKey');
    });

    it('is not in the status page, badge or dashboard responses', async () => {
      // given
      const { cluster, token, monitor } = await setupPushMonitor();
      const dashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
        clusterId: cluster.id,
        token,
        httpMonitorsIds: [monitor.id],
      });

      // when
      const responses = await Promise.all(
        [
          `/v1/status_pages/${dashboard.id}`,
          `/public_dashboards/${dashboard.id}/badges/${monitor.badgeKey}.svg?style=card`,
          `/public_dashboards/${dashboard.id}/public_data?period=24h`,
          `/public_dashboards/${dashboard.id}/data?period=24h`,
          `/public_dashboards/${dashboard.id}`,
        ].map((path) =>
          request(bootstrap.app.getHttpServer())
            .get(path)
            .set('Authorization', `Bearer ${token}`)
            .buffer(true)
            .parse((response, callback) => {
              let text = '';
              response.on('data', (chunk) => (text += chunk));
              response.on('end', () => callback(null, text));
            }),
        ),
      );

      // then
      expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
      for (const { body } of responses) {
        expect(body).not.toContain(monitor.pushKey);
        expect(body).not.toContain('pushKey');
      }
    });

    it('is not in the public demo response, also with a session', async () => {
      // given
      const { token } = await bootstrap.utils.generalUtils.setupAnonymous();
      const { clusterId } = getEnvConfig().demo;
      await bootstrap.models.httpMonitorModel.create({
        clusterId,
        name: 'demo',
        mode: HttpMonitorMode.Push,
        claimed: true,
        pushKey: 'demo-push-key',
      });

      // when
      const withSession = await request(bootstrap.app.getHttpServer())
        .get(`/clusters/${clusterId}/http_monitors`)
        .set('Authorization', `Bearer ${token}`);
      await bootstrap.app.get(RedisService).flushAll();
      const withoutSession = await request(bootstrap.app.getHttpServer()).get(
        `/clusters/${clusterId}/http_monitors`,
      );

      // then
      for (const { status, body, text } of [withSession, withoutSession]) {
        expect(status).toBe(200);
        expect(body).toHaveLength(1);
        expect(text).not.toContain('demo-push-key');
      }
    });
  });

  describe('GET /projects/:projectId/http_monitors', () => {
    it('reads project monitors', async () => {
      // given
      const setupA = await bootstrap.utils.generalUtils.setupAnonymous();
      const setupB = await bootstrap.utils.generalUtils.setupAnonymous();

      await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setupA.token,
        projectId: setupA.project.id,
        name: 'name 1',
      });
      await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setupB.token,
        projectId: setupB.project.id,
        name: 'name 1',
      });

      // when
      const response = await request(bootstrap.app.getHttpServer())
        .get(`/projects/${setupA.project.id}/http_monitors`)
        .set('Authorization', `Bearer ${setupA.token}`);

      // then
      expect(response.body).toHaveLength(1);
    });

    it('denies access for non-cluster member', async () => {
      // given
      const { project } = await bootstrap.utils.generalUtils.setupAnonymous();
      const { token: otherUserToken } = await bootstrap.utils.generalUtils.setupAnonymous();

      // when
      const response = await request(bootstrap.app.getHttpServer())
        .get(`/projects/${project.id}/http_monitors`)
        .set('Authorization', `Bearer ${otherUserToken}`);

      // then
      expect(response.status).toBe(403);
    });

    it('includes statuses in the response', async () => {
      // given
      const setupA = await bootstrap.utils.generalUtils.setupAnonymous();

      const monitor = await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token: setupA.token,
        projectId: setupA.project.id,
        name: 'name 1',
      });

      // when
      const responseA = await request(bootstrap.app.getHttpServer())
        .get(`/projects/${setupA.project.id}/http_monitors`)
        .set('Authorization', `Bearer ${setupA.token}`);

      // then
      expect(responseA.body).toHaveLength(1);
      expect((responseA.body as HttpMonitorSerialized[])[0].lastStatus).toBe(
        HttpMonitorStatus.Unknown,
      );

      // and when
      const statusService = bootstrap.app.get(HttpMonitorStatusService);
      await statusService.setStatus(monitor.id, {
        status: HttpMonitorStatus.Up,
        statusCode: '200',
      });

      // and when
      const responseB = await request(bootstrap.app.getHttpServer())
        .get(`/projects/${setupA.project.id}/http_monitors`)
        .set('Authorization', `Bearer ${setupA.token}`);

      // then
      const monitorsB = responseB.body as HttpMonitorSerialized[];
      expect(monitorsB).toHaveLength(1);
      expect(monitorsB[0].lastStatus).toBe(HttpMonitorStatus.Up);
      expect(monitorsB[0].lastStatusCode).toBe(200);
    });
  });

  describe('GET /clusters/:clusterId/http_monitors', () => {
    it('reads cluster monitors', async () => {
      // given
      const { cluster, token, project, user } = await bootstrap.utils.generalUtils.setupAnonymous();

      const anotherProject = await bootstrap.utils.projectUtils.createDefaultProject({
        clusterId: cluster.id,
        userId: user.id,
      });

      await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token,
        projectId: project.id,
        name: 'name 1',
      });

      await bootstrap.utils.httpMonitorsUtils.createClaimedHttpMonitor({
        token,
        projectId: anotherProject.id,
        name: 'name 2',
      });

      // when
      const response = await request(bootstrap.app.getHttpServer())
        .get(`/clusters/${cluster.id}/http_monitors`)
        .set('Authorization', `Bearer ${token}`);

      // then
      const monitors = response.body as HttpMonitorSerialized[];
      expect(monitors).toHaveLength(2);
      expect(monitors.some((monitor) => monitor.projectId === project.id)).toBe(true);
      expect(monitors.some((monitor) => monitor.projectId === anotherProject.id)).toBe(true);
    });

    it('denies access for non-cluster member', async () => {
      // given
      const { cluster } = await bootstrap.utils.generalUtils.setupAnonymous();
      const { token: otherUserToken } = await bootstrap.utils.generalUtils.setupAnonymous();

      // when
      const response = await request(bootstrap.app.getHttpServer())
        .get(`/clusters/${cluster.id}/http_monitors`)
        .set('Authorization', `Bearer ${otherUserToken}`);

      // then
      expect(response.status).toBe(403);
    });
  });
});
