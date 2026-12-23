import {
  OAUTH_PROVIDERS,
  type OAuthProvider,
} from '$lib/domains/auth/domain/oauth-provider';
import { getCookieValue } from '$lib/domains/shared/utils/client-cookies.utils';
import type { Cookies } from '@sveltejs/kit';

const LAST_PROVIDER_COOKIE = 'logdash_last_provider';
const LAST_PROVIDER_MAX_AGE = 60 * 60 * 24 * 365;

export const saveLastProvider = (
  cookies: Cookies,
  provider: OAuthProvider,
): void => {
  cookies.set(LAST_PROVIDER_COOKIE, provider, {
    path: '/',
    maxAge: LAST_PROVIDER_MAX_AGE,
    httpOnly: false,
    sameSite: 'lax',
  });
};

export const readLastProvider = (): OAuthProvider | undefined => {
  if (typeof document === 'undefined') {
    return undefined;
  }

  const stored = getCookieValue(LAST_PROVIDER_COOKIE, document.cookie);

  return OAUTH_PROVIDERS.find((provider) => provider === stored);
};
