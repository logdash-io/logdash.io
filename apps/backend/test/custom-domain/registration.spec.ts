import { createTestApp } from '../utils/bootstrap';
import { CustomDomainStatus } from '../../src/custom-domain/core/enums/custom-domain-status.enum';
import { CustomDomainRegistrationService } from '../../src/custom-domain/registration/custom-domain-registration.service';
import { UserTier } from '../../src/user/core/enum/user-tier.enum';
import { getEnvConfig } from '../../src/shared/configs/env-configs';
import { WebhookHttpMethod } from '../../src/notification-channel/core/types/webhook-options.type';
import { assertPublicUrl, UnsafeUrlError } from '../../src/shared/ssrf/safe-url';
import { CUSTOM_DNS_LOGGER } from '../../src/shared/logdash/logdash-tokens';
import { LogdashLogger } from '../../src/shared/logdash/aggregate-logger';
import { waitFor } from '../utils/wait-for';
import nock from 'nock';

jest.mock('../../src/shared/ssrf/safe-url', () => ({
  ...jest.requireActual<typeof import('../../src/shared/ssrf/safe-url')>(
    '../../src/shared/ssrf/safe-url',
  ),
  assertPublicUrl: jest.fn(),
}));

const assertPublicUrlMock = assertPublicUrl as jest.MockedFunction<typeof assertPublicUrl>;

/** Domains this suite verifies, and which the service therefore pings. */
const PINGED_HOSTS = ['example.com', 'domain1.com', 'domain2.com'];

describe('CustomDomainRegistrationService', () => {
  jest.setTimeout(15000);

  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;
  let registrationService: CustomDomainRegistrationService;

  beforeAll(async () => {
    bootstrap = await createTestApp();
    registrationService = bootstrap.app.get(CustomDomainRegistrationService);
  });

  beforeEach(async () => {
    await bootstrap.methods.beforeEach();
    bootstrap.utils.customDomainUtils.resetDnsMock();
    assertPublicUrlMock.mockReset().mockImplementation((rawUrl: string) =>
      Promise.resolve({
        url: new URL(rawUrl),
        addresses: [{ address: '93.184.215.14', family: 4 as const }],
      }),
    );
    // A verified domain is pinged over the network (fire and forget). Block just
    // those hosts - without it the suite issues real requests to example.com,
    // which is slow and leaks "cannot log after tests are done" into the
    // suites that follow. Everything else (mongo/redis/clickhouse) stays open.
    nock.disableNetConnect();
    nock.enableNetConnect((host) => !PINGED_HOSTS.some((pinged) => host.startsWith(pinged)));
  });

  afterAll(async () => {
    nock.enableNetConnect();
    await bootstrap.methods.afterAll();
  });

  it('verifies domain with correct CNAME record', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 0,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    const messages: nock.Body[] = [];

    bootstrap.utils.webhookUtils.setUpWebhookListenerWithMethod({
      webhookUrl: 'https://example.com',
      method: WebhookHttpMethod.GET,
      onMessage: (message) => {
        messages.push(message);
      },
    });

    // when
    await registrationService.verifyDomains();

    // then
    const updatedDomain =
      await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
        token,
        publicDashboardId: publicDashboard.id,
      });

    expect(updatedDomain.status).toBe(CustomDomainStatus.Verified);
    expect(updatedDomain.attemptCount).toBe(1);
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('example.com')).toBe(1);
    await waitFor(
      () => Promise.resolve(messages.length),
      (count) => count > 0,
    );
    expect(messages.length).toBe(1);
  });

  it('does not ping a verified domain that resolves to a private address', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 0,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    assertPublicUrlMock.mockRejectedValue(new UnsafeUrlError('resolves to private address'));
    const warn = jest.spyOn(bootstrap.app.get<LogdashLogger>(CUSTOM_DNS_LOGGER), 'warn');
    const ping = nock('https://example.com').get('/').reply(200);

    // when
    await registrationService.verifyDomains();
    await waitFor(
      () => Promise.resolve(warn.mock.calls.length + Number(ping.isDone())),
      (count) => count > 0,
    );

    // then
    const updatedDomain =
      await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
        token,
        publicDashboardId: publicDashboard.id,
      });

    expect(updatedDomain.status).toBe(CustomDomainStatus.Verified);
    expect(ping.isDone()).toBe(false);
    expect(warn).toHaveBeenCalledWith('Pinging domain failed', {
      domain: 'example.com',
      error: 'resolves to private address',
    });
  });

  it('increments attempt count when DNS check fails', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 999,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    // when
    await registrationService.verifyDomains();

    // then
    const updatedDomain =
      await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
        token,
        publicDashboardId: publicDashboard.id,
      });

    expect(updatedDomain.status).toBe(CustomDomainStatus.Verifying);
    expect(updatedDomain.attemptCount).toBe(1);
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('example.com')).toBe(1);
  });

  it('marks domain as failed after maximum attempts', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    const customDomain = await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });
    await bootstrap.models.customDomainModel.updateOne(
      { _id: customDomain.id },
      { attemptCount: 57 },
    );

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 999,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    // when
    for (let i = 0; i < 4; i++) {
      await registrationService.verifyDomains();
    }

    // then
    const updatedDomain =
      await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
        token,
        publicDashboardId: publicDashboard.id,
      });

    expect(updatedDomain.status).toBe(CustomDomainStatus.Failed);
    expect(updatedDomain.attemptCount).toBe(60);
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('example.com')).toBe(2);
  });

  it('eventually succeeds after multiple failed attempts', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 5,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    // when
    for (let i = 0; i < 6; i++) {
      await registrationService.verifyDomains();
    }

    // then
    const updatedDomain =
      await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
        token,
        publicDashboardId: publicDashboard.id,
      });

    expect(updatedDomain.status).toBe(CustomDomainStatus.Verified);
    expect(updatedDomain.attemptCount).toBe(6);
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('example.com')).toBe(6);
  });

  it('fails verification when CNAME points to wrong target', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 0,
      targetCname: 'wrong.target.com',
    });

    // when
    await registrationService.verifyDomains();

    // then
    const updatedDomain =
      await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
        token,
        publicDashboardId: publicDashboard.id,
      });

    expect(updatedDomain.status).toBe(CustomDomainStatus.Verifying);
    expect(updatedDomain.attemptCount).toBe(1);
  });

  it('skips domains that are already verified', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });

    // First verify the domain
    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 0,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    await registrationService.verifyDomains();

    // Reset mock call count
    bootstrap.utils.customDomainUtils.resetDnsMock();
    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 0,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    // when - run verification again
    await registrationService.verifyDomains();

    // then - should not make any DNS calls
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('example.com')).toBe(0);
  });

  it('skips domains that have failed', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'test dashboard',
    });

    const customDomain = await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'example.com',
      publicDashboardId: publicDashboard.id,
    });
    await bootstrap.models.customDomainModel.updateOne(
      { _id: customDomain.id },
      { status: CustomDomainStatus.Failed },
    );

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'example.com',
      failCount: 999,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    // when - run verification again
    await registrationService.verifyDomains();

    // then - should not make any DNS calls
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('example.com')).toBe(0);
  });

  it('processes multiple domains independently', async () => {
    // given
    const { token, cluster } = await bootstrap.utils.generalUtils.setupClaimed({
      userTier: UserTier.Pro,
    });

    const publicDashboard1 = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'dashboard 1',
    });

    const publicDashboard2 = await bootstrap.utils.publicDashboardUtils.createPublicDashboard({
      clusterId: cluster.id,
      token,
      name: 'dashboard 2',
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'domain1.com',
      publicDashboardId: publicDashboard1.id,
    });

    await bootstrap.utils.customDomainUtils.createCustomDomain({
      token,
      domain: 'domain2.com',
      publicDashboardId: publicDashboard2.id,
    });

    // Configure first domain to succeed, second to fail
    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'domain1.com',
      failCount: 0,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    bootstrap.utils.customDomainUtils.configureDomainMock({
      domain: 'domain2.com',
      failCount: 999,
      targetCname: getEnvConfig().customDomain.targetCname,
    });

    // when
    await registrationService.verifyDomains();

    // then
    const domain1 = await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
      token,
      publicDashboardId: publicDashboard1.id,
    });

    const domain2 = await bootstrap.utils.customDomainUtils.getCustomDomainByPublicDashboardId({
      token,
      publicDashboardId: publicDashboard2.id,
    });

    expect(domain1.status).toBe(CustomDomainStatus.Verified);
    expect(domain2.status).toBe(CustomDomainStatus.Verifying);
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('domain1.com')).toBe(1);
    expect(bootstrap.utils.customDomainUtils.getDnsCallCount('domain2.com')).toBe(1);
  });
});
