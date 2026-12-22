import { revokeSession } from '$lib/domains/auth/infrastructure/revoke-session.server';
import { bffLogger } from '$lib/domains/shared/bff-logger.server';
import {
  ACCESS_TOKEN_COOKIE_NAME,
  ACCESS_TOKEN_COOKIE_PATH,
  API_KEY_COOKIE_NAME,
  PROJECT_ID_COOKIE_NAME,
  get_access_token,
} from '$lib/domains/shared/utils/cookies.utils';
import { envConfig } from '$lib/domains/shared/utils/env-config';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ cookies }) => {
  const token = get_access_token(cookies);

  if (token && !(await revokeSession(token, envConfig.apiBaseUrl))) {
    bffLogger().warn('logout could not revoke the session');
  }

  cookies.delete(PROJECT_ID_COOKIE_NAME, {
    path: '/',
  });
  cookies.delete(API_KEY_COOKIE_NAME, {
    path: '/',
  });
  cookies.delete(ACCESS_TOKEN_COOKIE_NAME, {
    path: ACCESS_TOKEN_COOKIE_PATH,
  });
  // sessions issued before the token cookie was scoped to /app
  cookies.delete(ACCESS_TOKEN_COOKIE_NAME, {
    path: '/',
  });

  return new Response(null, { status: 204 });
};
