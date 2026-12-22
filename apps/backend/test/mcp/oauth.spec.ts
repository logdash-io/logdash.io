import request from 'supertest';
import { createHash, randomBytes } from 'crypto';
import { createTestApp } from '../utils/bootstrap';
import { getEnvConfig } from '../../src/shared/configs/env-configs';
import { AccessRestriction } from '../../src/personal-api-key/core/types/access-restriction.type';
import { RedisService } from '../../src/shared/redis/redis.service';
import { ErrorResponse } from '../utils/error-response';

describe('MCP OAuth', () => {
  let bootstrap: Awaited<ReturnType<typeof createTestApp>>;

  const redirectUri = 'http://127.0.0.1:5555/callback';
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  beforeAll(async () => {
    bootstrap = await createTestApp();
  });
  beforeEach(async () => {
    await bootstrap.methods.beforeEach();
  });
  afterAll(async () => {
    await bootstrap.methods.afterAll();
  });

  const server = (): ReturnType<typeof request> => request(bootstrap.app.getHttpServer());

  async function registerClient(): Promise<string> {
    const response = await server()
      .post('/oauth/register')
      .send({
        client_name: 'Claude Code',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
      });

    expect(response.status).toBe(201);

    return (response.body as { client_id: string }).client_id;
  }

  function authorizeBody(clientId: string, scope = 'webAnalytics:read'): Record<string, string> {
    return {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope,
      state: 'state-1',
    };
  }

  async function startConsent(clientId: string, token: string): Promise<string> {
    const response = await server()
      .post('/oauth/authorize/details')
      .set('Authorization', `Bearer ${token}`)
      .send(authorizeBody(clientId));

    expect(response.status).toBe(200);

    return (response.body as { consentId: string }).consentId;
  }

  function approve(token: string, consentId: string, access?: AccessRestriction): request.Test {
    return server()
      .post('/oauth/authorize/approve')
      .set('Authorization', `Bearer ${token}`)
      .send({ consentId, access });
  }

  async function exchange(clientId: string, approved: request.Response): Promise<string> {
    const { redirectUrl } = approved.body as { redirectUrl: string };
    const response = await server()
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: new URL(redirectUrl).searchParams.get('code'),
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });

    expect(response.status).toBe(200);

    return (response.body as { access_token: string }).access_token;
  }

  async function describeDomain(key: string, clusterId?: string): Promise<string> {
    const response = await server()
      .post('/mcp')
      .set('Authorization', `Bearer ${key}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'describe', arguments: { clusterId } },
      });

    return (response.body as { result: { content: { text: string }[] } }).result.content[0].text;
  }

  function clientTtl(clientId: string): Promise<number> {
    return bootstrap.app.get(RedisService).getClient().ttl(`mcp-oauth:client:${clientId}`);
  }

  it('publishes the protected resource and authorization server metadata', async () => {
    const apiUrl = getEnvConfig().api.url;

    const resource = await server().get('/.well-known/oauth-protected-resource/mcp');
    const resourceBody = resource.body as {
      resource: string;
      authorization_servers: string[];
    };
    expect(resource.status).toBe(200);
    expect(resourceBody.resource).toBe(`${apiUrl}/mcp`);
    expect(resourceBody.authorization_servers).toEqual([apiUrl]);

    const authorizationServer = await server().get('/.well-known/oauth-authorization-server');
    const authorizationServerBody = authorizationServer.body as {
      token_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(authorizationServer.status).toBe(200);
    expect(authorizationServerBody.token_endpoint).toBe(`${apiUrl}/oauth/token`);
    expect(authorizationServerBody.code_challenge_methods_supported).toEqual(['S256']);
    expect((authorizationServer.body as { scopes_supported: string[] }).scopes_supported).toEqual([
      'webAnalytics:read',
      'webAnalytics:write',
      'logs:read',
    ]);
  });

  it('asks consent for logs:read next to the highest web analytics scope', async () => {
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();
    const details = async (scope: string): Promise<request.Response> =>
      server()
        .post('/oauth/authorize/details')
        .set('Authorization', `Bearer ${setup.token}`)
        .send(authorizeBody(clientId, scope));

    expect(
      (
        (await details('webAnalytics:read webAnalytics:write logs:read')).body as {
          scopes: string[];
        }
      ).scopes,
    ).toEqual(['webAnalytics:write', 'logs:read']);
    expect(((await details('logs:read')).body as { scopes: string[] }).scopes).toEqual([
      'logs:read',
    ]);
    expect((await details('logs:write')).status).toBe(400);
    expect((await details('clusters:write')).status).toBe(400);
  });

  it('advertises OAuth on the MCP 401', async () => {
    const response = await server()
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize' });

    expect(response.status).toBe(401);
    expect(String(response.headers['www-authenticate'])).toContain(
      '/.well-known/oauth-protected-resource/mcp',
    );
  });

  it('exchanges an approved authorization code for an MCP token', async () => {
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();
    const consentId = await startConsent(clientId, setup.token);

    const approved = await server()
      .post('/oauth/authorize/approve')
      .set('Authorization', `Bearer ${setup.token}`)
      .send({ consentId });
    expect(approved.status).toBe(200);

    const redirectUrl = new URL((approved.body as { redirectUrl: string }).redirectUrl);
    expect(redirectUrl.searchParams.get('state')).toBe('state-1');
    const code = redirectUrl.searchParams.get('code');
    expect(code).toBeTruthy();

    const token = await server().post('/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    const tokenBody = token.body as { token_type: string; access_token: string };
    expect(token.status).toBe(200);
    expect(tokenBody.token_type).toBe('Bearer');
    expect(tokenBody.access_token).toMatch(/^ldp_/);

    const initialized = await server()
      .post('/mcp')
      .set('Authorization', `Bearer ${tokenBody.access_token}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test' } },
      });
    expect(initialized.status).toBe(200);

    const reuse = await server().post('/oauth/token').type('form').send({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    expect(reuse.status).toBe(400);
    expect((reuse.body as { error: string }).error).toBe('invalid_grant');
  });

  it('rejects a code exchange with the wrong verifier', async () => {
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();
    const consentId = await startConsent(clientId, setup.token);
    const approved = await server()
      .post('/oauth/authorize/approve')
      .set('Authorization', `Bearer ${setup.token}`)
      .send({ consentId });
    const code = new URL((approved.body as { redirectUrl: string }).redirectUrl).searchParams.get(
      'code',
    );

    const token = await server()
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: randomBytes(32).toString('base64url'),
      });

    expect(token.status).toBe(400);
    expect((token.body as { error: string }).error).toBe('invalid_grant');
  });

  it('returns access_denied when the user declines', async () => {
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();
    const consentId = await startConsent(clientId, setup.token);

    const denied = await server()
      .post('/oauth/authorize/deny')
      .set('Authorization', `Bearer ${setup.token}`)
      .send({ consentId });

    expect(denied.status).toBe(200);
    const redirectUrl = new URL((denied.body as { redirectUrl: string }).redirectUrl);
    expect(redirectUrl.searchParams.get('error')).toBe('access_denied');
    expect(redirectUrl.searchParams.get('state')).toBe('state-1');
  });

  it('keeps a registration for one hour until a user approves it, then for 30 days', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();

    // when
    const registered = await clientTtl(clientId);
    const declinedConsentId = await startConsent(clientId, setup.token);
    await server()
      .post('/oauth/authorize/deny')
      .set('Authorization', `Bearer ${setup.token}`)
      .send({ consentId: declinedConsentId });
    const declined = await clientTtl(clientId);
    await approve(setup.token, await startConsent(clientId, setup.token));
    const approved = await clientTtl(clientId);

    // then
    expect(registered).toBeGreaterThan(3_590);
    expect(registered).toBeLessThanOrEqual(3_600);
    expect(declined).toBeLessThanOrEqual(3_600);
    expect(approved).toBeGreaterThan(30 * 86_400 - 10);
    expect(approved).toBeLessThanOrEqual(30 * 86_400);
  });

  it('registers the six redirect URIs of VS Code and refuses larger registrations', async () => {
    // given
    const register = (redirectUris: string[]): request.Test =>
      server().post('/oauth/register').send({ redirect_uris: redirectUris });
    const vsCode = [
      'https://insiders.vscode.dev/redirect',
      'https://vscode.dev/redirect',
      'http://localhost/',
      'http://127.0.0.1/',
      'http://localhost:33418/',
      'http://127.0.0.1:33418/',
    ];

    // when
    const responses = [
      await register(vsCode),
      await register([...vsCode, redirectUri]),
      await register([`https://example.com/${'a'.repeat(512)}`]),
    ];

    // then
    expect(responses.map(({ status }) => status)).toEqual([201, 400, 400]);
  });

  it('limits the token to the domains the user chose', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const second = await bootstrap.utils.projectGroupUtils.storeCluster({
      creatorId: setup.user.id,
    });
    const clientId = await registerClient();
    const access: AccessRestriction = { kind: 'clusters', ids: [setup.cluster.id] };

    // when
    const restricted = await exchange(
      clientId,
      await approve(setup.token, await startConsent(clientId, setup.token), access),
    );
    const unrestricted = await exchange(
      clientId,
      await approve(setup.token, await startConsent(clientId, setup.token)),
    );

    // then
    const [first, last] = await bootstrap.models.personalApiKeyModel.find().sort({ _id: 1 }).lean();
    expect([first.access, last.access]).toEqual([access, { kind: 'all' }]);
    expect(await describeDomain(restricted, setup.cluster.id)).toContain(setup.cluster.id);
    expect(await describeDomain(restricted, second.id)).toBe('This key does not reach that domain');
    expect(await describeDomain(unrestricted, second.id)).toContain(second.id);
  });

  it('refuses domains and services of other users and keeps the consent open', async () => {
    // given
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const stranger = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();
    const consentId = await startConsent(clientId, setup.token);

    // when
    const refused = [
      await approve(setup.token, consentId, {
        kind: 'clusters',
        ids: [setup.cluster.id, stranger.cluster.id],
      }),
      await approve(setup.token, consentId, { kind: 'projects', ids: [stranger.project.id] }),
    ];
    const accepted = await approve(setup.token, consentId, {
      kind: 'projects',
      ids: [setup.project.id],
    });

    // then
    for (const response of refused) {
      expect(response.status).toBe(403);
      expect((response.body as ErrorResponse).message).toBe(
        'You are not a member of every chosen domain or service',
      );
    }
    expect(accepted.status).toBe(200);
  });

  it('rejects a redirect URI that was never registered', async () => {
    const setup = await bootstrap.utils.generalUtils.setupAnonymous();
    const clientId = await registerClient();

    const response = await server()
      .post('/oauth/authorize/details')
      .set('Authorization', `Bearer ${setup.token}`)
      .send({ ...authorizeBody(clientId), redirect_uri: 'https://evil.example/callback' });

    expect(response.status).toBe(400);
  });
});
