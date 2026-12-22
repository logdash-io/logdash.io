import { Inject, Injectable } from '@nestjs/common';
import { AxiosResponse } from 'axios';
import { LogdashLogger } from '../../shared/logdash/aggregate-logger';
import { LogdashMetrics } from '../../shared/logdash/aggregate-metrics';
import { HTTP_PINGS_LOGGER, LOGDASH_METRICS } from '../../shared/logdash/logdash-tokens';
import { Cron } from '@nestjs/schedule';
import { safeHttpRequest } from '../../shared/ssrf/safe-http-request';
import { UnsafeUrlError } from '../../shared/ssrf/safe-url';
import { HttpMonitorNormalized } from 'src/http-monitor/core/entities/http-monitor.interface';
import { HttpMonitorMode } from 'src/http-monitor/core/enums/http-monitor-mode.enum';
import { ClusterTier } from '../../cluster/core/enums/cluster-tier.enum';
import { ClusterReadService } from '../../cluster/read/cluster-read.service';
import { HttpMonitorReadService } from '../../http-monitor/read/http-monitor-read.service';
import { AverageRecorder } from '../../shared/logdash/average-metric-recorder.service';
import { HttpPingEventEmitter } from '../events/http-ping-event.emitter';
import { CreateHttpPingDto } from '../write/dto/create-http-ping.dto';
import { HttpPingWriteService } from '../write/http-ping-write.service';
import { HttpPingPingerDataService } from './http-ping-pinger.data-service';
import { HttpPingCron } from '../core/enums/http-ping-cron.enum';
import { ClusterPlanConfigs } from '../../shared/configs/cluster-plan-configs';
import { errorMessage } from '../../shared/utils/error-message';
import { isRecord } from '../../shared/utils/is-record';
import { RedisService } from '../../shared/redis/redis.service';

interface QueueItem {
  monitor: HttpMonitorNormalized;
  promise: Promise<CreateHttpPingDto>;
}

export const MAX_CONCURRENT_REQUESTS_TOKEN = 'MAX_CONCURRENT_REQUESTS_TOKEN';

const PING_TIMEOUT_MS = 10_000;
const HTML_TITLE_SEARCH_LENGTH = 10_000;

const PROBE_OUTAGE_MIN_UNANSWERED = 5;
const PROBE_OUTAGE_UNANSWERED_SHARE = 0.5;

const UNREACHABLE_HOST_MESSAGE = 'Hostname does not resolve to a public address';
const TIMED_OUT_MESSAGE = `Timed out after ${PING_TIMEOUT_MS / 1000}s`;

const FAILURE_MESSAGES: Record<string, string> = {
  ENOTFOUND: UNREACHABLE_HOST_MESSAGE,
  ENODATA: UNREACHABLE_HOST_MESSAGE,
  ESERVFAIL: UNREACHABLE_HOST_MESSAGE,
  EAI_AGAIN: UNREACHABLE_HOST_MESSAGE,
  ETIMEOUT: 'DNS lookup timed out',
  ETIMEDOUT: TIMED_OUT_MESSAGE,
  ECONNABORTED: TIMED_OUT_MESSAGE,
  ECONNREFUSED: 'Connection refused',
  ECONNRESET: 'Connection reset',
};

@Injectable()
export class HttpPingPingerService {
  constructor(
    private readonly httpMonitorReadService: HttpMonitorReadService,
    private readonly httpPingWriteService: HttpPingWriteService,
    private readonly httpPingEventEmitter: HttpPingEventEmitter,
    @Inject(HTTP_PINGS_LOGGER) private readonly logger: LogdashLogger,
    @Inject(LOGDASH_METRICS) private readonly metrics: LogdashMetrics,
    private readonly averageRecorder: AverageRecorder,
    @Inject(MAX_CONCURRENT_REQUESTS_TOKEN)
    private readonly maxConcurrentRequests: number,
    private readonly httpPingPingerDataService: HttpPingPingerDataService,
    private readonly clusterReadService: ClusterReadService,
    private readonly redisService: RedisService,
  ) {}

  @Cron(HttpPingCron.Every15Seconds)
  private async triggerPingMonitors15s(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    if (!(await this.redisService.claimCronTick('http-ping-pinger:15s', 10_000))) {
      return;
    }

    const tiers = this.getTiersWithFrequency(HttpPingCron.Every15Seconds);
    await this.tryPingMonitors(tiers);
  }

  @Cron(HttpPingCron.EveryMinute)
  private async triggerPingMonitors1m(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    if (!(await this.redisService.claimCronTick('http-ping-pinger:1m', 50_000))) {
      return;
    }

    const tiers = this.getTiersWithFrequency(HttpPingCron.EveryMinute);
    await this.tryPingMonitors(tiers);
  }

  @Cron(HttpPingCron.Every5Minutes)
  private async triggerPingMonitors5m(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    if (!(await this.redisService.claimCronTick('http-ping-pinger:5m', 240_000))) {
      return;
    }

    const tiers = this.getTiersWithFrequency(HttpPingCron.Every5Minutes);
    await this.tryPingMonitors(tiers);
  }

  @Cron(HttpPingCron.Every15Seconds)
  private async triggerPingUnclaimedMonitors15s(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    if (!(await this.redisService.claimCronTick('http-ping-pinger:unclaimed:15s', 10_000))) {
      return;
    }

    await this.tryPingUnclaimedMonitors();
  }

  private getTiersWithFrequency(frequency: HttpPingCron): ClusterTier[] {
    return Object.values(ClusterTier).filter(
      (tier) => ClusterPlanConfigs[tier].httpMonitors.pingFrequency === frequency,
    );
  }

  public async tryPingMonitors(clusterTiers: ClusterTier[]): Promise<void> {
    try {
      await this.pingClaimedMonitors(clusterTiers);
    } catch (error) {
      this.logger.error('Error processing HTTP pings:', { errorMessage: errorMessage(error) });
    }
  }

  public async tryPingUnclaimedMonitors(): Promise<void> {
    try {
      await this.pingUnclaimedMonitors();
    } catch (error) {
      this.logger.error('Error processing unclaimed HTTP pings:', {
        errorMessage: errorMessage(error),
      });
    }
  }

  private async pingClaimedMonitors(clusterTiers: ClusterTier[]): Promise<void> {
    const startTime = Date.now();
    const queue: QueueItem[] = [];
    const results: CreateHttpPingDto[] = [];

    const clustersIds = await this.clusterReadService.readIdsByTiers(clusterTiers);

    // Only fetch monitors with 'pull' mode
    for await (const monitor of this.httpMonitorReadService.readManyClaimedByClusterIdsCursorWithMode(
      clustersIds,
      HttpMonitorMode.Pull,
    )) {
      if (queue.length >= this.maxConcurrentRequests) {
        const completedItem = await Promise.race(
          queue.map(async (item) => {
            const result = await item.promise;
            return { item, result };
          }),
        );
        queue.splice(queue.indexOf(completedItem.item), 1);
        results.push(completedItem.result);
      }

      queue.push({ monitor, promise: this.pingMonitor(monitor) });
    }

    const remainingResults = await Promise.all(queue.map((item) => item.promise));
    results.push(...remainingResults);

    await this.saveCompletedPings(results);

    const totalDuration = Date.now() - startTime;
    this.averageRecorder.record('httpPingsDurationMs', totalDuration);
    this.metrics.mutateMetric('pingsMade', results.length);
  }

  private async pingUnclaimedMonitors(): Promise<void> {
    const startTime = Date.now();
    const queue: QueueItem[] = [];
    const results: CreateHttpPingDto[] = [];

    // Only fetch unclaimed monitors with 'pull' mode
    for await (const monitor of this.httpMonitorReadService.readManyUnclaimedCursorWithMode(
      HttpMonitorMode.Pull,
    )) {
      if (queue.length >= this.maxConcurrentRequests) {
        const completedItem = await Promise.race(
          queue.map(async (item) => {
            const result = await item.promise;
            return { item, result };
          }),
        );
        queue.splice(queue.indexOf(completedItem.item), 1);
        results.push(completedItem.result);
      }

      queue.push({ monitor, promise: this.pingMonitor(monitor) });
    }

    const remainingResults = await Promise.all(queue.map((item) => item.promise));
    results.push(...remainingResults);

    await this.saveCompletedPings(results);

    const totalDuration = Date.now() - startTime;
    this.averageRecorder.record('unclaimedHttpPingsDurationMs', totalDuration);
    this.metrics.mutateMetric('unclaimedPingsMade', results.length);
  }

  public async pingSingleMonitor(httpMonitorId: string): Promise<void> {
    const monitor = await this.httpMonitorReadService.readById(httpMonitorId);

    if (!monitor || monitor.mode === HttpMonitorMode.Push) {
      return;
    }

    const ping = await this.pingMonitor(monitor);
    await this.saveCompletedPings([ping]);
  }

  private async pingMonitor(monitor: HttpMonitorNormalized): Promise<CreateHttpPingDto> {
    const startTime = Date.now();
    try {
      const response = await this.makeHttpRequest(monitor.url!);
      return this.createPingResult(monitor, response, startTime);
    } catch (error) {
      return this.createPingResult(monitor, null, startTime, error);
    }
  }

  private async makeHttpRequest(url: string): Promise<AxiosResponse<unknown>> {
    // the url is re-validated here, and on every redirect hop, because dns
    // answers can change between monitor creation and the actual ping
    return safeHttpRequest({
      url,
      method: 'GET',
      timeout: PING_TIMEOUT_MS,
      validateStatus: () => true,
    });
  }

  private createPingResult(
    monitor: HttpMonitorNormalized,
    response: AxiosResponse<unknown> | null,
    startTime: number,
    error?: unknown,
  ): CreateHttpPingDto {
    const isError = response === null || response.status < 200 || response.status >= 400;
    const message = response ? this.describeResponse(response) : this.describeFailure(error);

    return {
      httpMonitorId: monitor.id,
      statusCode: response?.status ?? 0,
      responseTimeMs: this.calculateResponseTime(startTime),
      message: isError ? message.substring(0, 1000) : undefined,
    };
  }

  private describeResponse(response: AxiosResponse<unknown>): string {
    const contentType = response.headers['content-type'] as string | undefined;
    const body = contentType?.includes('html')
      ? this.readHtmlTitle(response.data)
      : this.stringifyBody(response.data);

    return body || response.statusText || 'Unknown error';
  }

  private readHtmlTitle(html: unknown): string | undefined {
    if (typeof html !== 'string') {
      return undefined;
    }

    const title = /<title[^>]*>([^<]*)</i.exec(html.substring(0, HTML_TITLE_SEARCH_LENGTH))?.[1];

    return title?.replace(/\s+/g, ' ').trim();
  }

  private stringifyBody(body: unknown): string | undefined {
    if (typeof body === 'string') {
      return body.substring(0, 1000);
    }

    try {
      return JSON.stringify(body);
    } catch {
      return undefined;
    }
  }

  private describeFailure(error: unknown): string {
    if (error instanceof UnsafeUrlError) {
      return UNREACHABLE_HOST_MESSAGE;
    }

    const code = isRecord(error) && typeof error.code === 'string' ? error.code : undefined;

    if (!code) {
      return 'Request failed';
    }

    return FAILURE_MESSAGES[code] ?? `Request failed (${code})`;
  }

  private calculateResponseTime(startTime: number): number {
    return Number((Date.now() - startTime).toFixed(2));
  }

  private dropProbeOutage(pings: CreateHttpPingDto[]): CreateHttpPingDto[] {
    const unanswered = pings.filter((ping) => ping.statusCode === 0).length;

    if (
      unanswered < PROBE_OUTAGE_MIN_UNANSWERED ||
      unanswered < pings.length * PROBE_OUTAGE_UNANSWERED_SHARE
    ) {
      return pings;
    }

    this.logger.error('Most monitors got no response at once, dropping them as our own outage', {
      pings: pings.length,
      unanswered,
    });

    return pings.filter((ping) => ping.statusCode !== 0);
  }

  private async saveCompletedPings(completedPings: CreateHttpPingDto[]): Promise<void> {
    const pings = this.dropProbeOutage(completedPings);

    if (pings.length === 0) return;

    const savedPings = await this.httpPingWriteService.createMany(pings);

    const clusterIds = await this.httpPingPingerDataService.readClusterIdsByMonitorIds(
      savedPings.map((ping) => ping.httpMonitorId),
    );

    for (const ping of savedPings) {
      this.httpPingEventEmitter.emitHttpPingCreatedEvent({
        ...ping,
        clusterId: clusterIds[ping.httpMonitorId],
      });
    }
  }
}
