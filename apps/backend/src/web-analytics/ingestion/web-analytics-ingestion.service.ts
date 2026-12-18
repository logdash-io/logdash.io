import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { isbot } from 'isbot';
import { createHash, randomBytes } from 'node:crypto';
import { CollectWebEventsBody } from '../core/dto/collect-web-events.body';
import { TrackEventBody } from '../core/dto/track-event.body';
import { WebAnalyticsSiteNormalized } from '../core/entities/web-analytics-site.interface';
import { WebEventClickhouseEntity } from '../core/entities/web-event.clickhouse-entity';
import { WebAnalyticsReadService } from '../read/web-analytics-read.service';
import {
  WebAnalyticsWriteService,
  WEB_ANALYTICS_QUEUE_LOCK,
} from '../write/web-analytics-write.service';
import { WebAnalyticsGeoService } from './web-analytics-geo.service';
import { ClusterReadCachedService } from '../../cluster/read/cluster-read-cached.service';
import { ClusterReadService } from '../../cluster/read/cluster-read.service';
import { ClusterPlanConfig, getClusterPlanConfig } from '../../shared/configs/cluster-plan-configs';
import { RedisService, TtlOverwriteStrategy } from '../../shared/redis/redis.service';
import { WEB_ANALYTICS_LOGGER } from '../../shared/logdash/logdash-tokens';
import { LogdashLogger } from '../../shared/logdash/aggregate-logger';
import { errorMessage } from '../../shared/utils/error-message';
import { ClickhouseUtils } from '../../clickhouse/clickhouse.utils';
import { droppedPropsKey } from '../read/web-analytics-read.service';

const QUEUE_KEY = 'web-analytics:queue';
// ponytail: One flush lock processes up to 1,000 events per second; shard queues by domain above that rate.

const DAY_MS = 86_400_000;
const SESSION_IDLE_SECONDS = 1800;

const PROP_OTHER = '(other)';

const LIMIT_PROPS = `
local now, ttl, limit = tonumber(ARGV[1]), tonumber(ARGV[2]), 500
local function admit(key, member)
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - ttl)
  if not redis.call('ZSCORE', key, member) and redis.call('ZCARD', key) >= limit then return false end
  redis.call('ZADD', key, now, member)
  redis.call('EXPIRE', key, ttl)
  return true
end
local kept = {}
for i = 1, #KEYS - 2 do
  local event, key, value = ARGV[3 * i], ARGV[3 * i + 1], ARGV[3 * i + 2]
  if admit(KEYS[1], key) then
    kept[i] = admit(KEYS[i + 2], value) and 2 or 1
  else
    kept[i] = 0
    redis.call('ZADD', KEYS[2], now, event .. ':' .. key)
    redis.call('ZREMRANGEBYRANK', KEYS[2], 0, -limit - 1)
    redis.call('EXPIRE', KEYS[2], ttl)
  end
end
return kept`;

type Session = {
  id: string;
  startedAt: string;
  referrer: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent?: string;
  clickId: string;
};

@Injectable()
export class WebAnalyticsIngestionService implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    private readonly read: WebAnalyticsReadService,
    private readonly write: WebAnalyticsWriteService,
    private readonly clusters: ClusterReadCachedService,
    private readonly clusterRead: ClusterReadService,
    private readonly redis: RedisService,
    private readonly geo: WebAnalyticsGeoService,
    @Inject(WEB_ANALYTICS_LOGGER) private readonly logger: LogdashLogger,
  ) {}

  public async collect(
    body: CollectWebEventsBody,
    origin: string | undefined,
    userAgent: string,
    ip: string,
  ): Promise<void> {
    const site = await this.read.readSiteCached(body.siteId);
    if (!site) throw new ForbiddenException('Unknown site');
    if (!origin || !/^https?:\/\/[^/]+$/.test(origin) || !URL.canParse(origin))
      throw new ForbiddenException('A browser Origin header is required');
    if (isbot(userAgent)) return;
    const { country, datacenter } = this.geo.lookup(ip);
    if (datacenter) return;
    const config = getClusterPlanConfig(await this.clusters.readTier(site.clusterId)).webAnalytics;
    const now = new Date();
    const sentAt = new Date(body.sentAt);
    await this.enqueue(
      site,
      config,
      `${ip}:${userAgent}`,
      now,
      body.events.flatMap(
        (event) =>
          WebEventClickhouseEntity.fromNormalized(
            event,
            site,
            origin,
            userAgent,
            country,
            config.retentionDays,
            sentAt,
            now,
          ) ?? [],
      ),
    );
  }

  public async track(
    body: TrackEventBody,
    clusterId: string,
    app: string,
    userAgent: string,
    ip: string,
  ): Promise<void> {
    const config = getClusterPlanConfig(await this.clusters.readTier(clusterId)).webAnalytics;
    const site = await this.siteOf(clusterId);
    const now = new Date();
    await this.enqueue(site, config, `${ip}:${userAgent}:${app}`, now, [
      WebEventClickhouseEntity.fromTracked(body, site, app, config.retentionDays, now),
    ]);
  }

  private async siteOf(clusterId: string): Promise<WebAnalyticsSiteNormalized> {
    const key = `web-analytics:cluster-site:${clusterId}`;
    const cached = await this.redis.get(key);
    if (cached !== null) return JSON.parse(cached) as WebAnalyticsSiteNormalized;
    if (!(await this.clusterRead.readById(clusterId)))
      throw new UnauthorizedException('Invalid API key');
    const site = await this.write.ensureSite(clusterId);
    await this.redis.set(key, JSON.stringify(site), 60);
    return site;
  }

  private async enqueue(
    site: WebAnalyticsSiteNormalized,
    config: ClusterPlanConfig['webAnalytics'],
    visitor: string,
    now: Date,
    events: WebEventClickhouseEntity[],
  ): Promise<void> {
    const { rows, sessionKey, session } = await this.sessionize(site.id, visitor, now, events);
    if (!rows.length) return;
    const hour = now.toISOString().slice(0, 13);
    const count = await this.redis.incrementBy(
      `web-analytics:usage:${site.clusterId}:${hour}`,
      rows.length,
      { ttlSeconds: 3600, ttlOverwriteStrategy: TtlOverwriteStrategy.SetOnlyIfNoExpiry },
    );
    if (count > config.rateLimitPerHour)
      throw new HttpException(
        'Web analytics event limit reached for this hour',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    await this.limitProps(site, rows, config.retentionDays, now);
    const accepted = await this.redis
      .getClient()
      .eval(
        "if redis.call('LLEN', KEYS[1]) + #ARGV > 100000 then return 0 end redis.call('RPUSH', KEYS[1], unpack(ARGV)) return 1",
        { keys: [QUEUE_KEY], arguments: rows.map((row) => JSON.stringify(row)) },
      );
    if (!accepted)
      throw new ServiceUnavailableException('Web analytics is busy. Try again shortly');
    await this.redis.set(sessionKey, JSON.stringify(session), SESSION_IDLE_SECONDS);
  }

  private async limitProps(
    site: WebAnalyticsSiteNormalized,
    rows: WebEventClickhouseEntity[],
    retentionDays: number,
    now: Date,
  ): Promise<void> {
    const entries = rows.flatMap((row) => Object.keys(row.props).map((key) => ({ row, key })));
    if (!entries.length) return;
    const kept = (await this.redis.getClient().eval(LIMIT_PROPS, {
      keys: [
        `web-analytics:prop-keys:${site.id}`,
        droppedPropsKey(site.clusterId),
        ...entries.map(({ key }) => `web-analytics:prop-values:${site.id}:${key}`),
      ],
      arguments: [
        String(Math.floor(now.getTime() / 1000)),
        String(retentionDays * 86_400),
        ...entries.flatMap(({ row, key }) => [row.name, key, row.props[key]]),
      ],
    })) as number[];
    entries.forEach(({ row, key }, index) => {
      if (kept[index] === 0) delete row.props[key];
      if (kept[index] === 1) row.props[key] = PROP_OTHER;
    });
  }

  private async sessionize(
    siteId: string,
    visitor: string,
    now: Date,
    events: WebEventClickhouseEntity[],
  ): Promise<{ rows: WebEventClickhouseEntity[]; sessionKey: string; session: Session | null }> {
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const saltKey = (day: number): string =>
      `web-analytics:salt:${new Date(day).toISOString().slice(0, 10)}`;
    const client = this.redis.getClient();
    const candidate = randomBytes(32).toString('hex');
    const [, salt, yesterdaySalt] = await client
      .multi()
      .set(saltKey(today), candidate, {
        condition: 'NX',
        expiration: {
          type: 'EX',
          value: Math.ceil((today + DAY_MS + 30 * 60_000 - now.getTime()) / 1000),
        },
      })
      .get(saltKey(today))
      .get(saltKey(today - DAY_MS))
      .execTyped();
    const hash = (daySalt: string): string =>
      createHash('sha256').update(`${daySalt}:${siteId}:${visitor}`).digest('hex');
    const visitorIds = [hash(salt ?? candidate)];
    if (yesterdaySalt && now.getTime() - today < 30 * 60_000) visitorIds.push(hash(yesterdaySalt));
    const keys = visitorIds.map((id) => `web-analytics:session:${siteId}:${id}`);
    const stored = await client.mGet(keys);
    const live = stored[1] ? 1 : 0;
    let session = stored[live] ? (JSON.parse(stored[live]) as Session) : null;
    const rows: WebEventClickhouseEntity[] = [];
    for (const event of events) {
      const at = ClickhouseUtils.clickhouseDateToJsDate(event.created_at);
      if (!session || at.getTime() - Date.parse(session.startedAt) >= DAY_MS) {
        if (event.name === 'pageleave') continue;
        const fresh: Session = {
          id: session
            ? createHash('sha256').update(session.id).digest('hex')
            : randomBytes(32).toString('hex'),
          startedAt: at.toISOString(),
          referrer: event.referrer,
          utmSource: event.utm_source,
          utmMedium: event.utm_medium,
          utmCampaign: event.utm_campaign,
          utmTerm: event.utm_term,
          utmContent: event.utm_content,
          clickId: event.click_id,
        };
        if (session) session = fresh;
        else {
          const [, claimed] = await client
            .multi()
            .set(keys[live], JSON.stringify(fresh), {
              condition: 'NX',
              expiration: { type: 'EX', value: SESSION_IDLE_SECONDS },
            })
            .get(keys[live])
            .execTyped();
          session = claimed ? (JSON.parse(claimed) as Session) : fresh;
        }
      }
      rows.push({
        ...event,
        visitor_id: visitorIds[live],
        session_id: session.id,
        referrer: session.referrer,
        utm_source: session.utmSource,
        utm_medium: session.utmMedium,
        utm_campaign: session.utmCampaign,
        utm_term: session.utmTerm,
        utm_content: session.utmContent ?? '',
        click_id: session.clickId,
      });
    }
    return { rows, sessionKey: keys[live], session };
  }

  @Cron(CronExpression.EVERY_SECOND, { waitForCompletion: true })
  public async runCron(): Promise<void> {
    try {
      await this.processQueue();
    } catch (error) {
      this.logger.error('Failed to flush web events', { error: errorMessage(error) });
    }
  }

  public async processQueue(): Promise<void> {
    const client = this.redis.getClient();
    await this.write.withQueueLock(async (lock) => {
      const pending = await client.lRange(QUEUE_KEY, 0, 999);
      if (!pending.length) return;
      const rows = pending.flatMap((entry) => this.parseQueued(entry));
      const sites = await this.read.readExistingSiteIds([
        ...new Set(rows.map((row) => row.site_id)),
      ]);
      const valid = rows.filter((row) => sites.has(row.site_id));
      const written = await this.write.insertEvents(valid);
      if (written < valid.length)
        this.logger.error('ClickHouse skipped unreadable web events', {
          skipped: valid.length - written,
        });
      await client.eval(
        "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('LTRIM', KEYS[2], ARGV[2], -1) return 1 end return 0",
        { keys: [WEB_ANALYTICS_QUEUE_LOCK, QUEUE_KEY], arguments: [lock, String(pending.length)] },
      );
    });
  }

  private parseQueued(entry: string): WebEventClickhouseEntity[] {
    let row: WebEventClickhouseEntity | null;
    try {
      row = JSON.parse(entry) as WebEventClickhouseEntity | null;
    } catch {
      row = null;
    }
    if (typeof row?.site_id === 'string' && /^[0-9a-f]{24}$/.test(row.site_id)) return [row];
    this.logger.error('Skipped unreadable queued web event', { sample: entry.slice(0, 200) });
    return [];
  }

  public async onApplicationBootstrap(): Promise<void> {
    await this.deleteWeeklySalts();
  }

  // ponytail: deletes the weekly salts #284 introduced, at startup and every minute, because the old container
  // recreates this week's salt until the zero-downtime deploy stops it. Remove after 2026-11-09.
  @Cron(CronExpression.EVERY_MINUTE)
  public async deleteWeeklySalts(): Promise<void> {
    const now = new Date();
    const monday = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - ((now.getUTCDay() + 6) % 7),
    );
    try {
      await this.redis
        .getClient()
        .del(
          [monday, monday - 7 * DAY_MS].map(
            (start) => `web-analytics:salt:week:${new Date(start).toISOString().slice(0, 10)}`,
          ),
        );
    } catch (error) {
      this.logger.error('Failed to delete weekly visitor salts', { error: errorMessage(error) });
    }
  }

  public async onApplicationShutdown(): Promise<void> {
    await this.runCron();
  }
}
