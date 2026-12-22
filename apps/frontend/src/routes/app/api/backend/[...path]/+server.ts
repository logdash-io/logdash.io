import { proxyToBackend } from '$lib/domains/shared/http/backend-proxy.server';
import { get_access_token } from '$lib/domains/shared/utils/cookies.utils';
import { envConfig } from '$lib/domains/shared/utils/env-config';
import type { RequestHandler } from './$types';

const proxy: RequestHandler = ({ request, cookies }) =>
  proxyToBackend({
    request,
    token: get_access_token(cookies),
    apiBaseUrl: envConfig.apiBaseUrl,
  });

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const DELETE = proxy;
