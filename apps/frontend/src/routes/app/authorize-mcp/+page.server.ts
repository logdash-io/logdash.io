import {
  fail,
  redirect,
  type ActionFailure,
  type ServerLoadEvent,
} from '@sveltejs/kit';
import type { Cluster } from '$lib/domains/app/clusters/domain/cluster.js';
import {
  reachesNothing,
  readConsentAccess,
  type ConsentAccess,
} from '$lib/domains/app/personal-api-keys/domain/consent-access.js';
import { readSessionUser } from '$lib/domains/auth/infrastructure/read-session-user.server';
import {
  needsOnboarding,
  onboardingUrl,
} from '$lib/domains/onboarding/application/needs-onboarding';
import { get_access_token } from '$lib/domains/shared/utils/cookies.utils.js';
import { envConfig } from '$lib/domains/shared/utils/env-config';
import { match } from 'ts-pattern';
import type { RequestEvent } from './$types';

type Consent = {
  consentId: string;
  clientName: string;
  redirectHost: string;
  scopes: string[];
  expiresAt: string;
};

type ConsentDomain = Pick<Cluster, 'id' | 'name'>;

type ConsentFailure = { error: string; access: ConsentAccess };

type SessionEvent = Pick<RequestEvent, 'cookies' | 'url'>;

const INVALID_REQUEST =
  'This authorization request is invalid or has expired. Start again from your coding agent.';

const EXPIRED_REQUEST = 'This request expired. Check it and answer again.';

const NO_DOMAIN_CHOSEN = 'Choose at least one domain, or all domains.';

const DOMAIN_REFUSED =
  'You no longer have access to one of the chosen domains. Choose again.';

async function requireAccessToken(event: SessionEvent): Promise<string> {
  const nextUrl = `${event.url.pathname}${event.url.search}`;
  const accessToken = get_access_token(event.cookies);

  if (!accessToken) {
    redirect(302, `/app/auth?next_url=${encodeURIComponent(nextUrl)}`);
  }

  const session = await readSessionUser(accessToken);

  if (session.kind === 'unauthorized' || session.kind === 'not-found') {
    redirect(302, `/app/auth?next_url=${encodeURIComponent(nextUrl)}`);
  }

  if (session.kind === 'ok' && needsOnboarding(session.user)) {
    redirect(302, onboardingUrl(nextUrl));
  }

  return accessToken;
}

export const load = async (
  event: ServerLoadEvent,
): Promise<{
  consent: Consent | null;
  domains: ConsentDomain[];
  error: string | null;
}> => {
  const accessToken = await requireAccessToken(event);

  try {
    const [response, domains] = await Promise.all([
      fetch(`${envConfig.apiBaseUrl}/oauth/authorize/details`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(Object.fromEntries(event.url.searchParams)),
      }),
      readDomains(accessToken),
    ]);

    if (!response.ok) {
      return { consent: null, domains: [], error: INVALID_REQUEST };
    }

    return {
      consent: (await response.json()) as Consent,
      domains,
      error: null,
    };
  } catch {
    return {
      consent: null,
      domains: [],
      error: 'We could not reach Logdash. Try again in a moment.',
    };
  }
};

async function readDomains(accessToken: string): Promise<ConsentDomain[]> {
  const response = await fetch(`${envConfig.apiBaseUrl}/users/me/clusters`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Reading the domains answered ${response.status}`);
  }

  return ((await response.json()) as Cluster[]).map(({ id, name }) => ({
    id,
    name,
  }));
}

async function proxyConsent(
  event: RequestEvent,
  path: 'approve' | 'deny',
): Promise<ActionFailure<ConsentFailure>> {
  const accessToken = await requireAccessToken(event);
  const form = await event.request.formData();
  const consentId = form.get('consentId');
  const access = readConsentAccess(form);

  if (typeof consentId !== 'string') {
    return fail(400, { error: INVALID_REQUEST, access });
  }

  if (path === 'approve' && reachesNothing(access)) {
    return fail(400, { error: NO_DOMAIN_CHOSEN, access });
  }

  const isNarrowed = path === 'approve' && access.kind === 'clusters';

  const response = await fetch(
    `${envConfig.apiBaseUrl}/oauth/authorize/${path}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ consentId, ...(isNarrowed && { access }) }),
    },
  );

  if (!response.ok) {
    return fail(response.status, {
      error: match(response.status)
        .with(403, () => (isNarrowed ? DOMAIN_REFUSED : INVALID_REQUEST))
        .with(410, () => EXPIRED_REQUEST)
        .otherwise(() => INVALID_REQUEST),
      access,
    });
  }

  const payload = (await response.json()) as { redirectUrl: string };

  redirect(303, payload.redirectUrl);
}

export const actions = {
  approve: async (event: RequestEvent) => proxyConsent(event, 'approve'),
  deny: async (event: RequestEvent) => proxyConsent(event, 'deny'),
};
