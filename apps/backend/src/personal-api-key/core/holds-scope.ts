import { Action, ACTION_RANK } from './enums/action.enum';
import { ScopeEntry } from './types/scope-entry.type';

export function holdsScope(scopes: ScopeEntry[] | undefined, required: ScopeEntry): boolean {
  const held = scopes?.find(({ resource }) => resource === required.resource)?.action;

  return ACTION_RANK[held ?? Action.None] >= ACTION_RANK[required.action];
}
