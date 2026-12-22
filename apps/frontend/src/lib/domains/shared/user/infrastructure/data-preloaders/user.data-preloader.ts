import type { DataPreloader } from '$lib/domains/shared/data-preloader/data-preloader';
import { logdashAPI } from '$lib/domains/shared/logdash.api.server';
import { renewSessionIfNeeded } from '$lib/domains/auth/infrastructure/renew-session.server';
import { envConfig } from '$lib/domains/shared/utils/env-config';
import { tokenMaxAge } from '$lib/domains/shared/utils/jwt.utils';
import {
  clear_access_token,
  get_access_token,
  save_access_token,
} from '$lib/domains/shared/utils/cookies.utils';
import {
  isHttpError,
  isRedirect,
  redirect,
  type ServerLoadEvent,
} from '@sveltejs/kit';
import type { User } from '$lib/domains/shared/user/domain/user';

type SessionData = { user: User; sessionExpiresAt: number | null };

const EXPIRED_SESSION_STATUSES = [401, 404];

const isExpiredSession = (error: unknown): boolean => {
  if (isRedirect(error)) {
    return true;
  }

  if (isHttpError(error)) {
    return EXPIRED_SESSION_STATUSES.includes(error.status);
  }

  return error instanceof Error && error.message.startsWith('Unauthorized');
};

export class UserDataPreloader implements DataPreloader<SessionData> {
  async preload({
    cookies,
    isDataRequest,
  }: ServerLoadEvent): Promise<SessionData> {
    const access_token = get_access_token(cookies);

    if (!access_token) {
      return redirect(302, '/app/auth');
    }

    try {
      const user = await logdashAPI.get_me(access_token);
      const maxAge = tokenMaxAge(access_token);

      if (maxAge && !isDataRequest) {
        save_access_token(cookies, access_token, { maxAge });
      }

      await renewSessionIfNeeded(
        cookies,
        access_token,
        user,
        envConfig.apiBaseUrl,
      );

      return {
        user,
        sessionExpiresAt: maxAge ? Date.now() + maxAge * 1000 : null,
      };
    } catch (error) {
      if (!isExpiredSession(error)) {
        throw error;
      }

      clear_access_token(cookies);

      return redirect(302, '/app/auth?expired=1');
    }
  }
}
