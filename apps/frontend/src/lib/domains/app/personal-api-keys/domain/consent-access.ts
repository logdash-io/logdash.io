import type { AccessRestriction } from './personal-api-key.js';

export type ConsentAccess = Exclude<AccessRestriction, { kind: 'projects' }>;

export function readConsentAccess(form: FormData): ConsentAccess {
  if (form.get('access') === 'all') {
    return { kind: 'all' };
  }

  return {
    kind: 'clusters',
    ids: form.getAll('clusterId').filter((id) => typeof id === 'string'),
  };
}

export function reachesNothing(access: ConsentAccess): boolean {
  return access.kind === 'clusters' && access.ids.length === 0;
}
