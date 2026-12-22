import type { Monitor } from './monitor.js';

export function pingUrl(
  apiBaseUrl: string,
  monitor: Pick<Monitor, 'id' | 'pushKey'>,
): string {
  return `${apiBaseUrl}/ping/${monitor.pushKey ?? monitor.id}`;
}
