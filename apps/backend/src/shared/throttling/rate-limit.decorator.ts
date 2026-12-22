import { seconds, SkipThrottle, Throttle } from '@nestjs/throttler';

/**
 * `RateLimitGuard` limits every route to `BackstopRateLimit`. The decorators
 * here lower that budget for abuse-prone routes, or lift it with `NoRateLimit`.
 * Each budget is per route handler, and per user when the request is
 * authenticated, else per IP.
 */

/**
 * The app reads the history of every metric tile once a minute in each open
 * tab, and Pro allows 50 projects with 30 metrics each. That is 1500 calls a
 * minute to one handler, so this leaves room for two tabs.
 */
export const BackstopRateLimit = { limit: 3000, ttl: seconds(60) };
export const AccountCreationRateLimit = { limit: 10, ttl: seconds(60) };
export const CliPollingRateLimit = { limit: 30, ttl: seconds(60) };
export const OauthExchangeRateLimit = { limit: 300, ttl: seconds(60) };
export const MonitorCreationRateLimit = { limit: 20, ttl: seconds(60) };
export const MonitorProbeRateLimit = { limit: 30, ttl: seconds(60) };
export const PushPingRateLimit = { limit: 300, ttl: seconds(60) };
export const FaviconRateLimit = { limit: 300, ttl: seconds(60) };
export const FeedbackRateLimit = { limit: 20, ttl: seconds(60) };

/**
 * No limit at all. For log, metric and web event ingest, which must never be
 * limited here, for machine callers (health check, Stripe, Telegram, the
 * reverse proxy) and for public reads that a shared server or image proxy makes
 * for many visitors, where a per-IP budget is a cap on the whole product.
 */
export function NoRateLimit() {
  return SkipThrottle();
}

/**
 * 10 requests per minute per IP. For public endpoints that create users or
 * issue tokens (anonymous signup, MCP client registration, CLI authorization
 * start).
 */
export function ThrottleAccountCreation() {
  return Throttle({ default: AccountCreationRateLimit });
}

/**
 * 30 requests per minute per IP. For endpoints polled by the CLI while it waits
 * for a device authorization to be approved.
 */
export function ThrottleCliPolling() {
  return Throttle({ default: CliPollingRateLimit });
}

/**
 * 300 requests per minute, in practice service wide rather than per user.
 *
 * The OAuth login/claim routes are only ever called server to server by the
 * SvelteKit BFF, which does not forward the browser's address, so every user's
 * sign in shares the BFF egress IP and any per-IP budget here is really a cap on
 * the whole product. This one is sized as a crude service wide backstop, not as
 * per user abuse protection - these routes also require a provider issued
 * authorization code, which cannot be minted in bulk. Per user limiting for
 * sign in belongs at the BFF, where the client address is known.
 */
export function ThrottleOauthExchange() {
  return Throttle({ default: OauthExchangeRateLimit });
}

/**
 * 20 requests per minute per user. For monitor creation. Sized well above what
 * a person can do by hand and well below what a script needs to be worth
 * writing.
 */
export function ThrottleMonitorCreation() {
  return Throttle({ default: MonitorCreationRateLimit });
}

/**
 * 30 requests per minute per user. For the monitor url probe, which the app
 * calls while someone types or edits a monitor url, debounced, so a person
 * stays far below it. Each call makes a handful of outbound requests, so the
 * budget also caps how much traffic one user can make us send elsewhere.
 */
export function ThrottleMonitorProbe() {
  return Throttle({ default: MonitorProbeRateLimit });
}

/**
 * 300 requests per minute per IP. For the public push monitor ping, called by
 * customers' jobs. A push monitor must ping inside every check window (15
 * seconds on Pro), so a heartbeat every 10 seconds fits around 50 monitors
 * behind one NAT address while stopping a single machine
 * from flooding the route with made up ids.
 */
export function ThrottlePushPing() {
  return Throttle({ default: PushPingRateLimit });
}

/**
 * 300 requests per minute per IP. For the public favicon route, which the app
 * loads straight from the browser for every domain and referrer it lists. The
 * browser caches answers for a day, so a person stays far below it, while one
 * address cannot make us crawl hundreds of sites a minute.
 */
export function ThrottleFavicon() {
  return Throttle({ default: FaviconRateLimit });
}

/**
 * 20 requests per minute per user. Each request posts to the team Telegram
 * chat, which accepts about 20 messages a minute, so one noisy user can fill the
 * chat but cannot use up the budget of the others.
 */
export function ThrottleFeedback() {
  return Throttle({ default: FeedbackRateLimit });
}
