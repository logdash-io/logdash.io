import { LookupFunction } from 'node:net';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import axios, { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import { VettedAddress, assertPublicUrl } from './safe-url';

const MAX_REDIRECTS = 5;
const REDIRECT_STATUS_CODES = [301, 302, 303, 307, 308];

/**
 * One deadline for the whole redirect chain, body download included. A per hop
 * timeout would let a hostile endpoint hold a worker for MAX_REDIRECTS + 1
 * timeout windows by answering slowly with a redirect every time, and axios'
 * own `timeout` only fires on an idle socket, so a body trickled one byte at a
 * time would never hit it. The deadline is an abort signal instead.
 */
const DEFAULT_TOTAL_TIMEOUT_MS = 30_000;

/**
 * Hard cap on the response body we are willing to buffer, applied to every hop.
 * Not overridable by callers - the url is user supplied, so the peer must not be
 * able to decide how much memory we allocate for it.
 */
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

/**
 * The only headers kept when a redirect leaves the origin the request was aimed
 * at. Webhook channels let users configure arbitrary headers, which commonly
 * carry a token for the receiver under any name; replaying them to whatever host
 * answers with a `Location` would hand that token to a third party.
 */
const CROSS_ORIGIN_HEADERS = ['accept', 'content-type', 'user-agent'];

const defaultValidateStatus = (status: number): boolean => status >= 200 && status < 300;

type HeadersRecord = Record<string, unknown>;

function filterHeaders(
  headers: AxiosRequestConfig['headers'],
  shouldDrop: (lowercaseName: string) => boolean,
): AxiosRequestConfig['headers'] {
  if (!headers) {
    return headers;
  }

  const entries = Object.entries(headers as HeadersRecord).filter(
    ([name]) => !shouldDrop(name.toLowerCase()),
  );

  return Object.fromEntries(entries) as AxiosRequestConfig['headers'];
}

/**
 * Mirrors what `follow-redirects` does for us when axios handles redirects
 * itself: 303 always becomes a bodyless GET, and 301/302 do the same for POST.
 */
function downgradesToGet(status: number, method: string): boolean {
  if (status === 303) return method !== 'GET' && method !== 'HEAD';
  if (status === 301 || status === 302) return method === 'POST';

  return false;
}

/**
 * A `lookup` that resolves every hostname to the addresses the ssrf guard
 * already vetted, instead of asking dns a second time. Passed to the connection
 * agent so the socket goes to one of those addresses while the `Host` header and
 * TLS SNI keep the original hostname.
 */
function pinnedLookup(addresses: VettedAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    const candidates =
      options.family === 4 || options.family === 6
        ? addresses.filter((entry) => entry.family === options.family)
        : addresses;

    if (candidates.length === 0) {
      callback(new Error(`No vetted address for the requested family ${options.family}`), '');
      return;
    }

    if (options.all) {
      callback(null, candidates);
    } else {
      callback(null, candidates[0].address, candidates[0].family);
    }
  };
}

/**
 * axios wrapper for user supplied urls. Redirects are never followed by axios
 * itself, every hop is resolved and re-checked against the ssrf guard before
 * the request is made, so a 302 into the private network is rejected.
 */
export async function safeHttpRequest(
  config: AxiosRequestConfig & { url: string },
): Promise<AxiosResponse> {
  const validateStatus =
    config.validateStatus === undefined ? defaultValidateStatus : config.validateStatus;

  const { timeout, signal: callerSignal, ...requestConfig } = config;
  const totalTimeoutMs = timeout || DEFAULT_TOTAL_TIMEOUT_MS;
  const deadline = AbortSignal.timeout(totalTimeoutMs);
  const signal = callerSignal ? AbortSignal.any([deadline, callerSignal as AbortSignal]) : deadline;
  const timedOut = (): AxiosError =>
    new AxiosError(
      `Request to ${config.url} timed out after ${totalTimeoutMs}ms`,
      AxiosError.ETIMEDOUT,
    );

  let currentUrl = config.url;
  let method = (config.method ?? 'GET').toString().toUpperCase();
  let headers = config.headers;
  let data: unknown = config.data;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (deadline.aborted) {
      throw timedOut();
    }

    const { addresses } = await assertPublicUrl(currentUrl);
    const lookup = pinnedLookup(addresses);
    const httpAgent = new HttpAgent({ lookup });
    const httpsAgent = new HttpsAgent({ lookup });

    let response: AxiosResponse;
    try {
      response = await axios.request({
        ...requestConfig,
        url: currentUrl,
        method,
        headers,
        data,
        // everything below is deliberately after the spread so a caller cannot
        // weaken the guarantees this wrapper exists to provide
        httpAgent,
        httpsAgent,
        signal,
        maxRedirects: 0,
        maxContentLength: MAX_RESPONSE_BYTES,
        maxBodyLength: MAX_RESPONSE_BYTES,
        validateStatus: () => true,
      });
    } catch (error) {
      throw deadline.aborted ? timedOut() : error;
    } finally {
      httpAgent.destroy();
      httpsAgent.destroy();
    }

    const location = response.headers?.location as string | undefined;

    if (REDIRECT_STATUS_CODES.includes(response.status) && location) {
      const nextUrl = new URL(location, currentUrl);
      const crossOrigin = nextUrl.origin !== new URL(currentUrl).origin;

      if (crossOrigin) {
        headers = filterHeaders(headers, (name) => !CROSS_ORIGIN_HEADERS.includes(name));
      }

      if (downgradesToGet(response.status, method)) {
        method = 'GET';
        data = undefined;
        headers = filterHeaders(headers, (name) => name.startsWith('content-'));
      }

      currentUrl = nextUrl.toString();
      continue;
    }

    if (validateStatus && !validateStatus(response.status)) {
      throw new AxiosError(
        `Request failed with status code ${response.status}`,
        response.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
        response.config,
        response.request,
        response,
      );
    }

    return response;
  }

  throw new Error(`Blocked request to ${config.url}: exceeded ${MAX_REDIRECTS} redirects`);
}
