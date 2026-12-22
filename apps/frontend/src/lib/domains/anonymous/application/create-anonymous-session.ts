import { AnonymousStartError } from '../domain/anonymous-preview';
import { clusterNameFromUrl } from '$lib/domains/shared/utils/address-names';
import { anonymousSessionService } from '../infrastructure/anonymous-session.service';
import { sessionService } from '../infrastructure/session.service';

export type AnonymousSession = {
  clusterId: string;
  clusterName: string;
  anonymous: boolean;
};

export const hasClaimedAccount = async (): Promise<boolean> => {
  const { user } = await sessionService.probeSession();

  return !!user && user.accountClaimStatus !== 'anonymous';
};

export const ensureAnonymousSession = async (
  firstUrl: string,
): Promise<AnonymousSession> => {
  const clusterName = clusterNameFromUrl(firstUrl);
  const session = await sessionService.probeSession();

  if (session.unavailable) {
    throw AnonymousStartError.fromStatus();
  }

  if (session.user) {
    const clusters = await anonymousSessionService.listClusters();
    const cluster = clusters[0];

    if (!cluster) {
      throw new Error('The signed in user has no cluster');
    }

    return {
      clusterId: cluster.id,
      clusterName: cluster.name,
      anonymous: session.user.accountClaimStatus === 'anonymous',
    };
  }

  const { token, ...cluster } =
    await anonymousSessionService.createAnonymousUser(await clusterName);

  await sessionService.installSession(token);

  return { ...cluster, anonymous: true };
};
