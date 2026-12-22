import { RoutePath } from '$lib/domains/shared/route-path';
import {
  is_read_request,
  is_same_origin_request,
} from '$lib/domains/shared/utils/same-site-request.util';

const FORWARDED_REQUEST_HEADERS = ['accept', 'content-type', 'last-event-id'];
const PLAIN_PATH = /^(\/[\w-]+)+$/;
const PROXIED_PATHS = [
  /^\/(clusters|cluster_invites|custom_domains|http_monitors|monitors|notification_channels|projects|public_dashboards)\//,
  /^\/users\/me\/(clusters|cluster_invites)(\/|$)/,
  /^\/notification_channel_setup\/telegram\/chat_info$/,
  /^\/payments\/stripe\/change_paid_plan$/,
];

export const proxyToBackend = async (dto: {
  request: Request;
  token: string | undefined;
  apiBaseUrl: string;
}): Promise<Response> => {
  const { request, token, apiBaseUrl } = dto;

  if (!is_same_origin_request(request)) {
    return reply(403);
  }

  const target = backendUrl(new URL(request.url), apiBaseUrl);

  if (!target) {
    return reply(404);
  }

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers: requestHeaders(request, token),
      redirect: 'manual',
      signal: request.signal,
      ...(!is_read_request(request) && { body: request.body, duplex: 'half' }),
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders(upstream),
    });
  } catch {
    return reply(502);
  }
};

const backendUrl = (url: URL, apiBaseUrl: string): string | null => {
  const path = url.pathname.slice(RoutePath.BACKEND_PROXY.length);

  if (
    !PLAIN_PATH.test(path) ||
    !PROXIED_PATHS.some((proxied) => proxied.test(path))
  ) {
    return null;
  }

  return `${apiBaseUrl.replace(/\/$/, '')}${path}${url.search}`;
};

const requestHeaders = (
  request: Request,
  token: string | undefined,
): Headers => {
  const headers = new Headers();

  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);

    if (value) {
      headers.set(name, value);
    }
  }

  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }

  return headers;
};

const responseHeaders = (upstream: Response): Headers => {
  const headers = new Headers({ 'cache-control': 'no-store' });
  const contentType = upstream.headers.get('content-type');
  const cacheControl = upstream.headers.get('cache-control');

  if (contentType) {
    headers.set('content-type', contentType);
  }

  if (cacheControl?.includes('public')) {
    headers.set('cache-control', cacheControl);
  }

  return headers;
};

const reply = (status: number): Response =>
  new Response(null, { status, headers: { 'cache-control': 'no-store' } });
