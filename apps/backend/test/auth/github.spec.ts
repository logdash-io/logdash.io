import request from 'supertest';
import { Types } from 'mongoose';
import { createTestApp } from '../utils/bootstrap';
import { AccountClaimStatus } from '../../src/user/core/enum/account-claim-status.enum';
import nock from 'nock';
import { TokenResponse } from '../../src/shared/responses/token.response';
import { AuthMethod } from '../../src/user/core/enum/auth-method.enum';
import { AuditLogUserAction } from '../../src/audit-log/core/enums/audit-log-actions.enum';
import { ErrorResponse } from '../utils/error-response';
import { UserSerialized } from '../../src/user/core/entities/user.interface';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuthEvents } from '../../src/auth/events/auth-events.enum';
import { UserRegisteredEvent } from '../../src/auth/events/definitions/user-registered.event';
import { ClusterRole } from '../../src/cluster/core/enums/cluster-role.enum';

describe('Auth (anonymous)', () => {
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

  it('reclaims the cluster if user was already registered', async () => {
    // given
    const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();
    const alreadyRegistered = await bootstrap.utils.generalUtils.setupClaimed({
      email: 'primary@test.com',
    });

    // when
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'access_token=some-token&');

    nock('https://api.github.com')
      .get('/user/emails')
      .reply(200, [
        {
          email: 'secondary@test.com',
          primary: false,
        },
        {
          email: 'primary@test.com',
          primary: true,
          verified: true,
        },
      ]);
    nock('https://api.github.com')
      .get('/user')
      .reply(200, { avatar_url: 'https://some-avatar.com' });

    await request(bootstrap.app.getHttpServer()).post('/auth/github/claim').send({
      githubCode: 'whatever',
      accessToken: anonymous.token,
    });

    // then
    const tempUserAfterClaim = await bootstrap.models.userModel.findOne({
      _id: new Types.ObjectId(anonymous.user.id),
    });

    const clusterAfterClaim = await bootstrap.models.clusterModel.findOne({
      _id: new Types.ObjectId(anonymous.cluster.id),
    });

    expect(tempUserAfterClaim).toBeNull();
    expect(clusterAfterClaim?.creatorId.toString()).toEqual(alreadyRegistered.user.id);
    expect(clusterAfterClaim?.roles).toEqual({ [alreadyRegistered.user.id]: 'creator' });
  });

  it('logs existing user in', async () => {
    // given
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'access_token=some-token&');

    nock('https://api.github.com')
      .get('/user/emails')
      .reply(200, [
        {
          email: 'secondary@test.com',
          primary: false,
        },
        {
          email: 'test@test.com',
          primary: true,
          verified: true,
        },
      ]);

    nock('https://api.github.com')
      .get('/user')
      .reply(200, { avatar_url: 'https://some-avatar.com' });

    const existingUser = await bootstrap.utils.generalUtils.setupClaimed({
      email: 'test@test.com',
    });

    // when
    const loginResponse = await request(bootstrap.app.getHttpServer())
      .post('/auth/github/login')
      .send({
        githubCode: 'whatever',
      });

    // then
    expect((loginResponse.body as TokenResponse).token).toBeDefined();
    await bootstrap.utils.auditLogUtils.assertAuditLog({
      userId: existingUser.user.id,
      action: AuditLogUserAction.GithubLogin,
    });
  });

  it('creates new user with consents given up front by an older client', async () => {
    // given
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'access_token=some-token&');

    nock('https://api.github.com')
      .get('/user/emails')
      .reply(200, [
        {
          email: 'secondary@test.com',
          primary: false,
        },
        {
          email: 'primary@test.com',
          primary: true,
          verified: true,
        },
      ]);

    nock('https://api.github.com')
      .get('/user')
      .reply(200, { avatar_url: 'https://some-avatar.com' });

    // when
    const loginResponse = await request(bootstrap.app.getHttpServer())
      .post('/auth/github/login')
      .send({
        githubCode: 'whatever',
        termsAccepted: true,
        emailAccepted: true,
      });

    // then
    expect((loginResponse.body as TokenResponse).token).toBeDefined();
    expect(await bootstrap.models.userModel.findOne()).toMatchObject({
      email: 'primary@test.com',
      accountClaimStatus: AccountClaimStatus.Claimed,
      authMethod: AuthMethod.Github,
      avatarUrl: 'https://some-avatar.com',
      marketingConsent: true,
    });

    const me = await request(bootstrap.app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${(loginResponse.body as TokenResponse).token}`);

    const user = me.body as UserSerialized;
    expect(user.termsAcceptedAt).toEqual(expect.any(String));
    expect(user.onboardingCompletedAt).toEqual(user.termsAcceptedAt);
  });

  it('does not log user in when github primary email is not verified', async () => {
    // given
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'access_token=some-token&');

    nock('https://api.github.com')
      .get('/user/emails')
      .reply(200, [
        {
          email: 'test@test.com',
          primary: true,
          verified: false,
        },
      ]);

    await bootstrap.utils.generalUtils.setupClaimed({
      email: 'test@test.com',
    });

    // when
    const loginResponse = await request(bootstrap.app.getHttpServer())
      .post('/auth/github/login')
      .send({
        githubCode: 'whatever',
      });

    // then
    expect(loginResponse.status).toEqual(401);
    expect((loginResponse.body as ErrorResponse).message).toEqual(
      'Github primary email is not verified',
    );
  });

  it('does not log user in when account was created with another auth method', async () => {
    // given
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'access_token=some-token&');

    nock('https://api.github.com')
      .get('/user/emails')
      .reply(200, [
        {
          email: 'test@test.com',
          primary: true,
          verified: true,
        },
      ]);

    const existingUser = await bootstrap.utils.generalUtils.setupClaimed({
      email: 'test@test.com',
    });

    await bootstrap.models.userModel.updateOne(
      { _id: new Types.ObjectId(existingUser.user.id) },
      { authMethod: AuthMethod.Google },
    );

    // when
    const loginResponse = await request(bootstrap.app.getHttpServer())
      .post('/auth/github/login')
      .send({
        githubCode: 'whatever',
      });

    // then
    expect(loginResponse.status).toEqual(401);
    expect((loginResponse.body as ErrorResponse).message).toEqual(
      'Account was created with a different sign in method',
    );
  });

  it('throws unauthorized when github rejects the code', async () => {
    // given
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'error=bad_verification_code&error_description=whatever');

    // when
    const loginResponse = await request(bootstrap.app.getHttpServer())
      .post('/auth/github/login')
      .send({
        githubCode: 'whatever',
        termsAccepted: true,
      });

    // then
    expect(loginResponse.status).toEqual(401);
    expect((loginResponse.body as ErrorResponse).message).toEqual(
      'Github code exchange failed: bad_verification_code',
    );
  });

  it('creates new user without consents so they are asked after sign in', async () => {
    // given
    nock('https://github.com')
      .post('/login/oauth/access_token')
      .query(true)
      .reply(200, 'access_token=some-token&');

    nock('https://api.github.com')
      .get('/user/emails')
      .reply(200, [
        {
          email: 'secondary@test.com',
          primary: false,
        },
        {
          email: 'primary@test.com',
          primary: true,
          verified: true,
        },
      ]);
    nock('https://api.github.com')
      .get('/user')
      .reply(200, { avatar_url: 'https://some-avatar.com' });

    const registeredEvents: UserRegisteredEvent[] = [];
    const eventEmitter = bootstrap.app.get(EventEmitter2);
    const listener = (event: UserRegisteredEvent): void => {
      registeredEvents.push(event);
    };
    eventEmitter.on(AuthEvents.UserRegistered, listener);

    // when
    const loginResponse = await request(bootstrap.app.getHttpServer())
      .post('/auth/github/login')
      .send({
        githubCode: 'whatever',
      });

    eventEmitter.off(AuthEvents.UserRegistered, listener);

    // then
    expect(loginResponse.status).toEqual(201);

    const me = await request(bootstrap.app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${(loginResponse.body as TokenResponse).token}`);

    expect(me.body).toMatchObject({
      email: 'primary@test.com',
      accountClaimStatus: AccountClaimStatus.Claimed,
      termsAcceptedAt: null,
      onboardingCompletedAt: null,
    });
    expect((await bootstrap.models.userModel.findOne())?.marketingConsent).toEqual(false);
    expect(registeredEvents).toEqual([
      expect.objectContaining({ email: 'primary@test.com', emailAccepted: false }),
    ]);
  });

  describe('POST /auth/github/claim', () => {
    const claim = async (accessToken: string, email: string): Promise<request.Response> => {
      nock('https://github.com')
        .post('/login/oauth/access_token')
        .query(true)
        .reply(200, 'access_token=some-token&');

      nock('https://api.github.com')
        .get('/user/emails')
        .reply(200, [{ email, primary: true, verified: true }]);

      nock('https://api.github.com')
        .get('/user')
        .reply(200, { avatar_url: 'https://some-avatar.com' });

      return request(bootstrap.app.getHttpServer())
        .post('/auth/github/claim')
        .send({ githubCode: 'whatever', accessToken });
    };

    const get = (path: string, token: string): request.Test =>
      request(bootstrap.app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);

    const setAuthMethod = async (userId: string, authMethod: AuthMethod): Promise<void> => {
      await bootstrap.models.userModel.updateOne(
        { _id: new Types.ObjectId(userId) },
        { authMethod },
      );
    };

    it('does not claim into an account created with another auth method', async () => {
      // given
      const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();
      const victim = await bootstrap.utils.generalUtils.setupClaimed();
      await setAuthMethod(victim.user.id, AuthMethod.Google);

      // when
      const response = await claim(anonymous.token, victim.user.email);

      // then
      expect(response.status).toEqual(401);
      expect((response.body as ErrorResponse).message).toEqual(
        'Account was created with a different sign in method',
      );
      expect(await bootstrap.models.userModel.findById(anonymous.user.id)).not.toBeNull();
      expect(
        (await bootstrap.models.clusterModel.findById(anonymous.cluster.id))?.creatorId,
      ).toEqual(anonymous.user.id);
      expect((await get('/users/me', anonymous.token)).status).toEqual(200);
    });

    it('claims into an account created with the same auth method', async () => {
      // given
      const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();
      const existing = await bootstrap.utils.generalUtils.setupClaimed();
      await setAuthMethod(existing.user.id, AuthMethod.Github);

      // when
      const response = await claim(anonymous.token, existing.user.email);

      // then
      expect(response.status).toEqual(201);
      expect(
        (await bootstrap.models.clusterModel.findById(anonymous.cluster.id))?.creatorId,
      ).toEqual(existing.user.id);
    });

    it('claims into a legacy account without an auth method and stores the method', async () => {
      // given
      const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();
      const legacy = await bootstrap.utils.generalUtils.setupClaimed();

      // when
      const response = await claim(anonymous.token, legacy.user.email);

      // then
      expect(response.status).toEqual(201);
      expect((await bootstrap.models.userModel.findById(legacy.user.id))?.authMethod).toEqual(
        AuthMethod.Github,
      );
    });

    it('does not merge a caller whose account is already claimed', async () => {
      // given
      const caller = await bootstrap.utils.generalUtils.setupClaimed();
      const existing = await bootstrap.utils.generalUtils.setupClaimed();

      // when
      const response = await claim(caller.token, existing.user.email);

      // then
      expect(response.status).toEqual(400);
      expect((response.body as ErrorResponse).message).toEqual('User already claimed');
      expect(await bootstrap.models.userModel.findById(caller.user.id)).not.toBeNull();
      expect((await bootstrap.models.clusterModel.findById(caller.cluster.id))?.creatorId).toEqual(
        caller.user.id,
      );
      expect(
        (await bootstrap.models.userModel.findById(existing.user.id))?.authMethod,
      ).toBeUndefined();
    });

    it('signs in a caller who is already logged in to the same account', async () => {
      // given
      const { token, user } = await bootstrap.utils.generalUtils.setupClaimed();

      // when
      const response = await claim(token, user.email);

      // then
      expect(response.status).toEqual(201);

      const me = await get('/users/me', (response.body as TokenResponse).token);
      expect((me.body as UserSerialized).id).toEqual(user.id);
    });

    it('keeps the other members of the claimed cluster', async () => {
      // given
      const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();
      const member = await bootstrap.utils.generalUtils.setupAnonymous();
      const existing = await bootstrap.utils.generalUtils.setupClaimed();
      await bootstrap.utils.projectGroupUtils.addRole({
        clusterId: anonymous.cluster.id,
        userId: member.user.id,
        role: ClusterRole.Write,
      });

      const invitesPath = `/clusters/${anonymous.cluster.id}/cluster_invites`;
      const existingUserBeforeClaim = await get(invitesPath, existing.token);

      // when
      await claim(anonymous.token, existing.user.email);

      // then
      const cluster = await bootstrap.models.clusterModel.findById(anonymous.cluster.id);
      expect(cluster?.creatorId).toEqual(existing.user.id);
      expect(cluster?.roles).toEqual({
        [existing.user.id]: ClusterRole.Creator,
        [member.user.id]: ClusterRole.Write,
      });

      expect(existingUserBeforeClaim.status).toEqual(403);
      expect((await get(invitesPath, existing.token)).status).toEqual(200);
      expect((await get(invitesPath, member.token)).status).toEqual(200);
    });

    it('revokes the anonymous session after a claim into an existing account', async () => {
      // given
      const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();
      const existing = await bootstrap.utils.generalUtils.setupClaimed();

      // when
      const response = await claim(anonymous.token, existing.user.email);

      // then
      expect((await get('/users/me', (response.body as TokenResponse).token)).status).toEqual(200);
      expect((await get('/users/me', anonymous.token)).status).toEqual(401);
      expect((await claim(anonymous.token, existing.user.email)).status).toEqual(401);
    });

    it('revokes the anonymous session after a claim into a new account', async () => {
      // given
      const anonymous = await bootstrap.utils.generalUtils.setupAnonymous();

      // when
      const response = await claim(anonymous.token, 'primary@test.com');

      // then
      const me = await get('/users/me', (response.body as TokenResponse).token);
      expect((me.body as UserSerialized).id).toEqual(anonymous.user.id);
      expect((await get('/users/me', anonymous.token)).status).toEqual(401);
    });
  });
});
