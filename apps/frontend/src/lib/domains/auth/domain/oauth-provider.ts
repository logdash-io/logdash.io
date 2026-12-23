import { match } from 'ts-pattern';

export const OAUTH_PROVIDERS = ['github', 'google'] as const;

export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export function oauthProviderName(provider: OAuthProvider): string {
  return match(provider)
    .with('github', () => 'GitHub')
    .with('google', () => 'Google')
    .exhaustive();
}
