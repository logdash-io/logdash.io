import { trialTier } from '$lib/domains/shared/payment-plans.const';
import type { UserTier } from '$lib/domains/shared/types';
import { safe_redirect_path } from '$lib/domains/shared/utils/safe-redirect.util';

export type SignInRequest = {
  flow: 'login' | 'claim';
  nextUrl: string;
  tier?: UserTier;
};

const SIGNED_IN_URL = '/app/domains';
const CLAIMED_URL = '/app/domains?claimed=1';

export const signInTitle = ({ flow }: SignInRequest): string =>
  flow === 'claim' ? 'Keep your dashboard' : 'Welcome back';

export const readSignInRequest = (params: URLSearchParams): SignInRequest => {
  const flow = params.get('flow') === 'claim' ? 'claim' : 'login';

  return {
    flow,
    nextUrl: safe_redirect_path(
      params.get('next_url'),
      flow === 'claim' ? CLAIMED_URL : SIGNED_IN_URL,
    ),
    tier: trialTier(params.get('tier')),
  };
};
