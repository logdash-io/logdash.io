import type { Cluster } from '$lib/domains/app/clusters/domain/cluster';
import type { HttpPing } from '$lib/domains/app/projects/domain/monitoring/http-ping';
import type {
  PingBucket,
  PingBucketPeriod,
  PingBucketsResponse,
} from '$lib/domains/app/projects/domain/monitoring/ping-bucket';
import { MonitorMode } from '$lib/domains/app/projects/domain/monitoring/monitor-mode';
import type { Monitor } from '$lib/domains/app/projects/domain/monitoring/monitor';
import {
  httpClient,
  publicHttpClient,
} from '$lib/domains/shared/http/http-client';

const PINGS_LIMIT = 30;

export type AnonymousUserDto = {
  token: string;
  clusterId: string;
  clusterName: string;
};

export type DemoTargetDto = {
  clusterId: string;
  projectId: string;
};

type CreateAnonymousUserResponseDto = {
  token: string;
  cluster: { id: string; name: string };
};

export class AnonymousSessionService {
  public async createAnonymousUser(
    clusterName?: string,
  ): Promise<AnonymousUserDto> {
    const response =
      await publicHttpClient.post<CreateAnonymousUserResponseDto>(
        '/users/anonymous',
        { clusterName },
      );

    return {
      token: response.token,
      clusterId: response.cluster.id,
      clusterName: response.cluster.name,
    };
  }

  public createMonitor(
    clusterId: string,
    dto: { name: string; url: string },
  ): Promise<Monitor> {
    return httpClient.post<Monitor>(`/clusters/${clusterId}/http_monitors`, {
      name: dto.name,
      url: dto.url,
      mode: MonitorMode.PULL,
    });
  }

  public claimMonitor(monitorId: string): Promise<void> {
    return httpClient.post<void>(`/http_monitors/${monitorId}/claim`, {});
  }

  public readPings(clusterId: string, monitorId: string): Promise<HttpPing[]> {
    return httpClient.get<HttpPing[]>(
      `/clusters/${clusterId}/monitors/${monitorId}/http_pings`,
      {
        params: { limit: PINGS_LIMIT },
      },
    );
  }

  public async readHistory(
    monitorId: string,
    period: PingBucketPeriod,
  ): Promise<(PingBucket | null)[]> {
    const response = await httpClient.get<PingBucketsResponse>(
      `/monitors/${monitorId}/http_ping_buckets`,
      {
        params: { period },
      },
    );

    return response.buckets.reverse();
  }

  public listClusters(): Promise<Cluster[]> {
    return httpClient.get<Cluster[]>('/users/me/clusters');
  }

  public readDemo(): Promise<DemoTargetDto> {
    return publicHttpClient.get<DemoTargetDto>('/demo');
  }

  public readDemoMonitors(clusterId: string): Promise<Monitor[]> {
    return publicHttpClient.get<Monitor[]>(
      `/clusters/${clusterId}/http_monitors`,
    );
  }

  public async readDemoHistory(
    clusterId: string,
    monitorId: string,
  ): Promise<(PingBucket | null)[]> {
    const response = await publicHttpClient.get<PingBucketsResponse>(
      `/clusters/${clusterId}/monitors/${monitorId}/http_ping_buckets`,
      { params: { period: '90h' } },
    );

    return response.buckets.reverse();
  }

  public readDemoPings(
    clusterId: string,
    monitorId: string,
  ): Promise<HttpPing[]> {
    return publicHttpClient.get<HttpPing[]>(
      `/clusters/${clusterId}/monitors/${monitorId}/http_pings`,
      { params: { limit: PINGS_LIMIT } },
    );
  }
}

export const anonymousSessionService = new AnonymousSessionService();
