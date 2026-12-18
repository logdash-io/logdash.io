import { BadRequestException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { ClusterReadService } from '../../cluster/read/cluster-read.service';
import { ClusterNormalized } from '../../cluster/core/entities/cluster.interface';
import { projectTierFromClusterTier } from '../../cluster/core/enums/cluster-tier.enum';
import { LogLevel } from '../../log/core/enums/log-level.enum';
import { LogReadDirection } from '../../log/core/enums/log-read-direction.enum';
import { LogReadService } from '../../log/read/log-read.service';
import { ProjectNormalized } from '../../project/core/entities/project.interface';
import { ProjectReadService } from '../../project/read/project-read.service';
import { RequestUser } from '../../auth/core/types/authenticated-request.type';
import { Action, ACTION_RANK } from '../../personal-api-key/core/enums/action.enum';
import { Resource } from '../../personal-api-key/core/enums/resource.enum';
import { getClusterPlanConfig } from '../../shared/configs/cluster-plan-configs';
import { getProjectPlanConfig } from '../../shared/configs/project-plan-configs';
import { EVENT_NAME, PROP_KEY } from '../../web-analytics/core/dto/collect-web-events.body';
import {
  ReadWebAnalyticsQuery,
  WEB_ANALYTICS_BREAKDOWNS,
  WEB_ANALYTICS_FILTER_DIMENSIONS,
  WebAnalyticsGranularity,
} from '../../web-analytics/core/dto/read-web-analytics.query';
import {
  MAX_WEB_ANALYTICS_INSIGHT_LABEL,
  MAX_WEB_ANALYTICS_INSIGHT_TABS,
  MAX_WEB_ANALYTICS_INSIGHTS,
  normalizeWebAnalyticsInsight,
  WEB_ANALYTICS_INSIGHT_BUCKETS,
  WebAnalyticsFunnelLayout,
  WebAnalyticsFunnelMode,
  WebAnalyticsInsightBody,
  WebAnalyticsInsightConfig,
  WebAnalyticsInsightMeasure,
  WebAnalyticsInsightOperator,
  WebAnalyticsInsightType,
  WEB_ANALYTICS_GRID,
} from '../../web-analytics/core/dto/web-analytics-insight.body';
import { MAX_WEB_ANALYTICS_VIEWS } from '../../web-analytics/core/dto/web-analytics-views.body';
import {
  WebAnalyticsInsightResult,
  WebAnalyticsInsightStep,
} from '../../web-analytics/core/dto/web-analytics-insight.response';
import { WebAnalyticsInsightReadService } from '../../web-analytics/read/web-analytics-insight-read.service';
import { WebAnalyticsReadService } from '../../web-analytics/read/web-analytics-read.service';
import { WebAnalyticsWriteService } from '../../web-analytics/write/web-analytics-write.service';
import {
  McpBreakdownArgs,
  McpClusterArgs,
  McpCohortTableArgs,
  McpCreateInsightArgs,
  McpDescribeArgs,
  McpDistributionArgs,
  McpEventsFunnelArgs,
  McpInsightIdArgs,
  McpLogsSearchArgs,
  McpPersonFunnelArgs,
  McpRangeArgs,
  McpReorderInsightsArgs,
  McpRetentionArgs,
  McpRunInsightArgs,
  McpSetViewsArgs,
  McpTrendArgs,
  McpUpdateInsightArgs,
} from './dto/mcp-tool.args';

export type McpToolContent = { content: { type: 'text'; text: string }[]; isError?: boolean };

export type McpToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
};

type McpContext = { user: RequestUser; member: ClusterNormalized[]; reach: ClusterNormalized[] };

type McpTool = McpToolDefinition & {
  resources: Resource[];
  action: Action;
  call: (plain: unknown, context: McpContext) => Promise<unknown>;
};

type McpCluster = { id: string; retentionDays: number };

type McpProject = ProjectNormalized & { retentionHours: number };

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const CLUSTER_ID = {
  type: 'string',
  pattern: '^[a-f0-9]{24}$',
  description: 'The domain id from describe',
};

const INSIGHT_ID = { type: 'string', pattern: '^[a-f0-9]{24}$', description: 'From list_insights' };

const DAYS = {
  type: 'integer',
  minimum: 1,
  maximum: 365,
  default: 30,
  description: 'The last N days, cut to the retention of the plan',
};

const TZ = {
  type: 'string',
  default: 'UTC',
  description: 'IANA time zone that days and buckets follow, such as Europe/Warsaw',
};

const FILTER = {
  type: 'array',
  maxItems: 10,
  items: {
    type: 'string',
    pattern: `^(${WEB_ANALYTICS_FILTER_DIMENSIONS.join('|')}|prop\\.[a-z][a-z0-9_]{0,39}):.+$`,
  },
  description:
    'dimension:value filters, all must match, such as channel:Reddit, source:reddit, campaign:r_sveltejs, page:/pricing, goal:signup or prop.plan:pro',
};

const PROPERTY_FILTERS = {
  type: 'array',
  maxItems: 5,
  items: object(
    {
      key: { type: 'string', pattern: PROP_KEY.source },
      op: { type: 'string', enum: Object.values(WebAnalyticsInsightOperator) },
      value: { type: 'string', minLength: 1, maxLength: 100 },
    },
    ['key', 'op', 'value'],
  ),
  description:
    'Event property filters. gt, gte, lt and lte compare numbers when the value is a number, and text otherwise, so YYYY-MM-DD dates compare in order',
};

const BUCKET = { type: 'string', enum: [...WEB_ANALYTICS_INSIGHT_BUCKETS] };

const MEASURE = { type: 'string', enum: Object.values(WebAnalyticsInsightMeasure) };

const TREND_MEASURE =
  'Trends: events (default) counts the events of each line. people counts the distinct users who sent them, by the userId of the event, so a daily, a weekly and a monthly line give daily, weekly and monthly active users. Events without a userId do not count.';

const DISTRIBUTION_MEASURE =
  'Distributions: people bins how many distinct days each person sent the event in the window, such as an L30 chart from a daily event; property is then not needed. Events without a userId do not count.';

const LINE = {
  label: {
    type: 'string',
    minLength: 1,
    maxLength: MAX_WEB_ANALYTICS_INSIGHT_LABEL,
    description: 'Trends only: the name of the line, the event name by default',
  },
  bucket: {
    ...BUCKET,
    description:
      'Trends only: the bucket this line counts per, the bucket of the insight by default. Lines with different buckets share a day axis and a line repeats its count on each day of its bucket',
  },
};

const events = (
  minItems: number,
  maxItems: number,
  description: string,
  lines = false,
): Record<string, unknown> => ({
  type: 'array',
  minItems,
  maxItems,
  items: object(
    {
      name: { type: 'string', pattern: EVENT_NAME.source },
      filters: PROPERTY_FILTERS,
      ...(lines ? LINE : {}),
    },
    ['name'],
  ),
  description,
});

const STEPS = {
  type: 'array',
  minItems: 2,
  maxItems: 8,
  items: { type: 'string', pattern: '^(page|goal):.+$', maxLength: 1100 },
  description: 'Each step is page:<path> or goal:<event name>, such as ["page:/", "goal:signup"]',
};

const CHART = {
  type: {
    type: 'string',
    enum: Object.values(WebAnalyticsInsightType).filter(
      (type) => type !== WebAnalyticsInsightType.Tabs,
    ),
  },
  title: { type: 'string', minLength: 1, maxLength: 80 },
  days: DAYS,
  mode: {
    type: 'string',
    enum: Object.values(WebAnalyticsFunnelMode),
    description:
      'Funnels only. events (default) counts the events of each step and needs events; people follows each visitor through steps',
  },
  layout: {
    type: 'string',
    enum: Object.values(WebAnalyticsFunnelLayout),
    description:
      'Funnels only. columns (default) draws a bar per step with the drop between bars; rows lists the steps and fits long names in a narrow card',
  },
  steps: { ...STEPS, description: `People funnels only. ${STEPS.description}` },
  events: events(
    0,
    8,
    'Events funnel steps (2 to 8), trend series (1 to 5), the one distribution event, or the cohort start event then up to 7 later events',
    true,
  ),
  filters: { ...PROPERTY_FILTERS, description: 'Property filters every event must match' },
  bucket: {
    ...BUCKET,
    description:
      'Trends: the bucket of every line that has none of its own, day by default. Cohorts: the row size, week by default',
  },
  measure: { ...MEASURE, description: `${TREND_MEASURE} ${DISTRIBUTION_MEASURE}` },
  property: {
    type: 'string',
    pattern: PROP_KEY.source,
    description:
      'Distributions of events: the numeric property. Cohorts: the YYYY-MM-DD property naming the cohort, cohort by default',
  },
  binSize: {
    type: 'number',
    exclusiveMinimum: 0,
    maximum: 1_000_000_000,
    description: 'Distributions only: the width of a bar, 1 by default',
  },
};

const HEX_ID = '^[a-f0-9]{24}$';

const PLACEMENT = {
  view: {
    type: ['string', 'null'],
    pattern: HEX_ID,
    description:
      'The id of a view, from list_insights or set_views. Omit to keep the stored view, null to clear it. A card without a view shows in the first view',
  },
  hidden: {
    type: ['boolean', 'null'],
    description:
      'Hide the card from the dashboard. Omit to keep the stored value, null to clear it',
  },
  grid: {
    ...object(
      {
        x: {
          type: 'integer',
          minimum: 0,
          maximum: WEB_ANALYTICS_GRID.columns - 1,
          description: 'The first column of the card, from 0',
        },
        y: {
          type: 'integer',
          minimum: 0,
          maximum: WEB_ANALYTICS_GRID.maxY,
          description: 'The first row of the card, from 0',
        },
        w: {
          type: 'integer',
          minimum: WEB_ANALYTICS_GRID.minW,
          maximum: WEB_ANALYTICS_GRID.columns,
          description: 'The columns the card spans. x + w is at most 12',
        },
        h: {
          type: 'integer',
          minimum: WEB_ANALYTICS_GRID.minH,
          maximum: WEB_ANALYTICS_GRID.maxH,
          description: 'The rows the card spans',
        },
      },
      ['x', 'y', 'w', 'h'],
    ),
    type: ['object', 'null'],
    description:
      'Where the card sits on the dashboard grid. The grid has 12 columns: x and w count columns. y and h count rows of 40px. Cards float up to fill empty space, so y only orders the cards in a column. Omit grid to keep the stored value, null to clear it. A card without a grid goes at the end of its view with the default size of its type',
  },
};

const INSIGHT = {
  ...CHART,
  type: {
    type: 'string',
    enum: Object.values(WebAnalyticsInsightType),
    description:
      'tabs makes one card that holds 2 to 6 full chart configs in tabs, each tab title is the tab label',
  },
  ...PLACEMENT,
  tabs: {
    type: 'array',
    minItems: 2,
    maxItems: MAX_WEB_ANALYTICS_INSIGHT_TABS,
    items: object(CHART, ['type', 'title']),
    description:
      'Tabs cards only: 2 to 6 full chart configs, never tabs or placement. The title of a tab is its label, and the card title is the title of the insight',
  },
};

const VIEW_ID = { type: 'string', pattern: HEX_ID };

const READ_ONLY = { readOnlyHint: true };

const formatJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'number' && !Number.isInteger(item) ? Math.round(item * 10) / 10 : item,
  );

const percent = (part: number, whole: number): number | null =>
  whole ? (part / whole) * 100 : null;

const validationMessages = (errors: ValidationError[], path = ''): string[] =>
  errors.flatMap((error) => {
    const at = path ? `${path}.${error.property}` : error.property;
    return [
      ...Object.values(error.constraints ?? {}).map((message) =>
        message.replace(error.property, at),
      ),
      ...validationMessages(error.children ?? [], at),
    ];
  });

@Injectable()
export class McpToolsService {
  private readonly tools: McpTool[] = [
    this.tool({
      name: 'describe',
      title: 'Describe domains and projects',
      description:
        'Start here. With the webAnalytics:read scope, lists the domains this key reaches with their site origins, goals, saved insight count and plan retention, and for each site the custom event names with counts and property keys in the range, plus droppedProperties: keys sent in the range but not stored because the site already holds 500 property keys. With the logs:read scope, lists the projects whose logs this key reaches with their ids, domains and log retention.',
      resources: [Resource.WebAnalytics, Resource.Logs],
      action: Action.Read,
      args: McpDescribeArgs,
      inputSchema: object({
        clusterId: { ...CLUSTER_ID, description: 'Only this domain' },
        days: DAYS,
      }),
      run: (args, context) => this.describe(args, context),
    }),
    this.tool({
      name: 'overview',
      title: 'Traffic overview',
      description:
        'Visits, people, pageviews, sessions, bounce rate, session length and conversion to the saved goals (null with none saved) with the previous period, visits over time, the top 5 of every breakdown, each saved goal with its conversion, and the top 5 other custom events.',
      action: Action.Read,
      args: McpRangeArgs,
      inputSchema: object({ clusterId: CLUSTER_ID, days: DAYS, tz: TZ, filter: FILTER }, [
        'clusterId',
      ]),
      run: (args, context) => this.overview(args, context),
    }),
    this.tool({
      name: 'breakdown',
      title: 'Breakdown',
      description:
        'Visits and events by one dimension, most visits first. sources, campaigns and contents show which link brought visitors: filter by source:reddit and break down by campaigns for subreddits or contents for posts.',
      action: Action.Read,
      args: McpBreakdownArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          dimension: { type: 'string', enum: [...WEB_ANALYTICS_BREAKDOWNS] },
          days: DAYS,
          tz: TZ,
          filter: FILTER,
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
        },
        ['clusterId', 'dimension'],
      ),
      run: (args, context) => this.breakdown(args, context),
    }),
    this.tool({
      name: 'person_funnel',
      title: 'Person funnel',
      description:
        'How many visitors or signed-in users went through pages and goals in order. Anonymous visitor ids change every day, so use events_funnel for events without a person.',
      action: Action.Read,
      args: McpPersonFunnelArgs,
      inputSchema: object(
        { clusterId: CLUSTER_ID, steps: STEPS, days: DAYS, tz: TZ, filter: FILTER },
        ['clusterId', 'steps'],
      ),
      run: (args, context) => this.personFunnel(args, context),
    }),
    this.tool({
      name: 'events_funnel',
      title: 'Events funnel',
      description:
        'Counts the events of each step, with conversion from the first step and drop-off from the step before. Fits markers sent once per install, such as a first_open to first_merge journey.',
      action: Action.Read,
      args: McpEventsFunnelArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          events: events(2, 8, 'The steps in order'),
          filters: { ...PROPERTY_FILTERS, description: 'Filters every step must match' },
          days: DAYS,
          tz: TZ,
        },
        ['clusterId', 'events'],
      ),
      run: (args, context) => this.runAs(WebAnalyticsInsightType.Funnel, args, context),
    }),
    this.tool({
      name: 'trend',
      title: 'Event trend',
      description:
        'Event counts, or distinct people, per day, week or month for up to 5 series. Set measure to people to count the users (by userId) who sent an event. Each series can count per its own bucket, so one chart can hold the daily, weekly and monthly active users of a product. total is the sum of the buckets of a series, or the distinct people of the whole period for people. Apps that send no userId can send a marker once per active day and count its events instead.',
      action: Action.Read,
      args: McpTrendArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          events: events(1, 5, 'One series per event', true),
          filters: { ...PROPERTY_FILTERS, description: 'Filters every series must match' },
          bucket: { ...BUCKET, default: 'day' },
          measure: { ...MEASURE, description: TREND_MEASURE },
          days: DAYS,
          tz: TZ,
        },
        ['clusterId', 'events'],
      ),
      run: (args, context) => this.runAs(WebAnalyticsInsightType.Trend, args, context),
    }),
    this.tool({
      name: 'distribution',
      title: 'Distribution',
      description:
        'A histogram with count, mean and median: of a numeric event property, or with measure people of how many distinct days each person (by userId) sent the event, such as an L30 chart from a daily event.',
      action: Action.Read,
      args: McpDistributionArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          events: events(1, 1, 'The one event'),
          measure: { ...MEASURE, description: DISTRIBUTION_MEASURE },
          property: INSIGHT.property,
          binSize: INSIGHT.binSize,
          filters: PROPERTY_FILTERS,
          days: DAYS,
          tz: TZ,
        },
        ['clusterId', 'events'],
      ),
      run: (args, context) => this.runAs(WebAnalyticsInsightType.Distribution, args, context),
    }),
    this.tool({
      name: 'cohort_table',
      title: 'Cohort table',
      description:
        'Rows are cohorts from a YYYY-MM-DD event property, newest first. counts holds the start event then each later event; shares are percents of the start event. filling marks counts that can still grow, because the cohort is younger than lagDays, the days from the cohort date that hold 95% of each event: do not compare those.',
      action: Action.Read,
      args: McpCohortTableArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          events: events(2, 8, 'The start event, then the later events'),
          property: { ...INSIGHT.property, default: 'cohort' },
          bucket: { ...BUCKET, default: 'week' },
          filters: PROPERTY_FILTERS,
          days: DAYS,
          tz: TZ,
        },
        ['clusterId', 'events'],
      ),
      run: (args, context) => this.runAs(WebAnalyticsInsightType.Cohorts, args, context),
    }),
    this.tool({
      name: 'retention',
      title: 'Signed-in retention',
      description:
        'Retention of signed-in users by first day, daily and monthly active users, and comebacks after a gap. Only events with a user id count.',
      action: Action.Read,
      args: McpRetentionArgs,
      inputSchema: object({ clusterId: CLUSTER_ID, days: DAYS, tz: TZ }, ['clusterId']),
      run: (args, context) => this.retention(args, context),
    }),
    this.tool({
      name: 'list_insights',
      title: 'List saved insights',
      description:
        'The dashboard views, the viewsVersion to pass to set_views, and the saved insight cards in order with their full config and placement (view, hidden, grid).',
      action: Action.Read,
      args: McpClusterArgs,
      inputSchema: object({ clusterId: CLUSTER_ID }, ['clusterId']),
      run: (args, context) => this.insights.readLayout(this.cluster(context, args.clusterId).id),
    }),
    this.tool({
      name: 'run_insight',
      title: 'Run a saved insight',
      description:
        'The current result of one saved insight card. A tabs card returns the result of each tab.',
      action: Action.Read,
      args: McpRunInsightArgs,
      inputSchema: object({ clusterId: CLUSTER_ID, insightId: INSIGHT_ID, tz: TZ }, [
        'clusterId',
        'insightId',
      ]),
      run: async (args, context) => {
        const cluster = this.cluster(context, args.clusterId);
        const insight = await this.insights.readInsightOrThrow(cluster.id, args.insightId);
        const result = async (
          config: WebAnalyticsInsightConfig,
        ): Promise<Record<string, unknown>> =>
          this.formatResult(
            await this.insights.run(cluster.id, config, args.tz, cluster.retentionDays),
            args.tz,
          );
        return {
          id: insight.id,
          title: insight.title,
          ...(insight.type === WebAnalyticsInsightType.Tabs
            ? {
                tabs: await Promise.all(
                  (insight.tabs ?? []).map(async (tab) => ({
                    title: tab.title,
                    ...(await result(tab)),
                  })),
                ),
              }
            : await result(insight)),
        };
      },
    }),
    this.tool({
      name: 'create_insight',
      title: 'Save an insight',
      description: `Adds an insight card to the end of the dashboard, up to ${MAX_WEB_ANALYTICS_INSIGHTS} per domain. Try it with the matching read tool first. Pass view, hidden and grid to place it, with a view id from list_insights or set_views. Omit grid to put the card at the end of its view with the default size of its type. Give each trend line a label and its own bucket, and set measure to people, to show the daily, weekly and monthly active users of a product in one card. A distribution of a daily event with measure people is an L30 card.`,
      action: Action.Write,
      args: McpCreateInsightArgs,
      inputSchema: object({ clusterId: CLUSTER_ID, ...INSIGHT }, ['clusterId', 'type', 'title']),
      annotations: { readOnlyHint: false },
      run: async (args, context) => {
        const { clusterId, ...body } = args;
        return this.write.createInsight(
          this.cluster(context, clusterId).id,
          normalizeWebAnalyticsInsight(body),
          context.user.id,
        );
      },
    }),
    this.tool({
      name: 'update_insight',
      title: 'Change a saved insight',
      description:
        'Replaces the whole config of a saved insight card. The placement fields (view, hidden, grid) keep their stored value when omitted, and null clears one.',
      action: Action.Write,
      args: McpUpdateInsightArgs,
      inputSchema: object({ clusterId: CLUSTER_ID, insightId: INSIGHT_ID, ...INSIGHT }, [
        'clusterId',
        'insightId',
        'type',
        'title',
      ]),
      annotations: { readOnlyHint: false, idempotentHint: true },
      run: async (args, context) => {
        const { clusterId, insightId, ...body } = args;
        return this.write.updateInsight(
          this.cluster(context, clusterId).id,
          insightId,
          normalizeWebAnalyticsInsight(body),
          context.user.id,
        );
      },
    }),
    this.tool({
      name: 'reorder_insights',
      title: 'Reorder saved insights',
      description:
        'Sets the card order and/or where cards sit (view, hidden, grid) in one call. ids, when given, must list every saved insight of the domain once. placements change only the cards they list, and a placement field keeps its stored value when omitted while null clears it. Use it to lay out a whole dashboard, with the grid of every card of a view in one call.',
      action: Action.Write,
      args: McpReorderInsightsArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          ids: {
            type: 'array',
            maxItems: MAX_WEB_ANALYTICS_INSIGHTS,
            uniqueItems: true,
            items: INSIGHT_ID,
          },
          placements: {
            type: 'array',
            maxItems: MAX_WEB_ANALYTICS_INSIGHTS,
            items: object({ id: INSIGHT_ID, ...PLACEMENT }, ['id']),
          },
        },
        ['clusterId'],
      ),
      annotations: { readOnlyHint: false, idempotentHint: true },
      run: (args, context) =>
        this.write.reorderInsights(this.cluster(context, args.clusterId).id, args, context.user.id),
    }),
    this.tool({
      name: 'set_views',
      title: 'Set dashboard views',
      description:
        'Replaces the views of the dashboard, the first one is the default. Pass the id of an existing view to keep or rename it, and omit it to add one. A view with traffic true shows the built-in traffic cards, and no view shows them unless it says so. Cards of a removed view move to the first view, and cards keep their view when the views change order. Pass version, the viewsVersion from list_insights, so the call fails instead of overwriting views someone changed since. Returns the views and insights, so the new ids can be used right away.',
      action: Action.Write,
      args: McpSetViewsArgs,
      inputSchema: object(
        {
          clusterId: CLUSTER_ID,
          views: {
            type: 'array',
            maxItems: MAX_WEB_ANALYTICS_VIEWS,
            items: object(
              {
                id: { ...VIEW_ID, description: 'From list_insights, to keep or rename a view' },
                name: { type: 'string', minLength: 1, maxLength: 40 },
                traffic: { type: 'boolean', default: false },
              },
              ['name'],
            ),
          },
          version: {
            type: 'integer',
            minimum: 0,
            description:
              'The viewsVersion from list_insights. When the views changed since, the call fails instead of overwriting them',
          },
        },
        ['clusterId', 'views'],
      ),
      annotations: { readOnlyHint: false, idempotentHint: true },
      run: (args, context) =>
        this.write.updateViews(this.cluster(context, args.clusterId).id, args, context.user.id),
    }),
    this.tool({
      name: 'delete_insight',
      title: 'Remove a saved insight',
      description: 'Removes an insight card from the dashboard.',
      action: Action.Write,
      args: McpInsightIdArgs,
      inputSchema: object({ clusterId: CLUSTER_ID, insightId: INSIGHT_ID }, [
        'clusterId',
        'insightId',
      ]),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      run: async (args, context) => {
        await this.write.deleteInsight(
          this.cluster(context, args.clusterId).id,
          args.insightId,
          context.user.id,
        );
        return { deleted: args.insightId };
      },
    }),
    this.tool({
      name: 'logs_search',
      title: 'Search logs',
      description:
        'The log lines of one project, newest first, each with createdAt, level, namespace and the full message. Narrow them by level, namespace and words of the message. When nextCursor is not null, pass it as cursor with the same arguments to read older lines.',
      resources: [Resource.Logs],
      action: Action.Read,
      args: McpLogsSearchArgs,
      inputSchema: object(
        {
          projectId: { ...CLUSTER_ID, description: 'The project id from describe' },
          level: { type: 'string', enum: Object.values(LogLevel) },
          namespace: { type: 'string', maxLength: 200, description: 'The exact namespace' },
          namespacePrefix: {
            type: 'string',
            maxLength: 200,
            description: 'The start of the namespace, such as malini@ for every version',
          },
          query: {
            type: 'string',
            maxLength: 200,
            description: 'Words the message must all contain, in any order and any case',
          },
          days: { ...DAYS, description: 'The last N days, cut to the log retention of the plan' },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
          cursor: {
            type: 'string',
            maxLength: 100,
            description: 'The nextCursor of the last call',
          },
        },
        ['projectId'],
      ),
      run: (args, context) => this.logsSearch(args, context),
    }),
  ];

  constructor(
    private readonly clusters: ClusterReadService,
    private readonly read: WebAnalyticsReadService,
    private readonly insights: WebAnalyticsInsightReadService,
    private readonly write: WebAnalyticsWriteService,
    private readonly projects: ProjectReadService,
    private readonly logs: LogReadService,
  ) {}

  public list(user: RequestUser): McpToolDefinition[] {
    return this.tools
      .filter((tool) => this.allows(user, tool.resources, tool.action))
      .map(({ name, title, description, inputSchema, annotations }) => ({
        name,
        title,
        description,
        inputSchema,
        annotations,
      }));
  }

  public async call(
    user: RequestUser,
    name: string,
    plain: unknown,
  ): Promise<McpToolContent | null> {
    const tool = this.tools.find((candidate) => candidate.name === name);
    if (!tool) return null;
    if (!this.allows(user, tool.resources, tool.action))
      return this.error(
        `This key lacks the ${tool.resources.map((resource) => `${resource}:${tool.action}`).join(' or ')} scope`,
      );
    try {
      const member = await this.clusters.readWhereUserHasAnyRole(user.id);
      const result = await tool.call(plain ?? {}, {
        user,
        member,
        reach: this.reach(user, member),
      });
      return { content: [{ type: 'text', text: formatJson(result) }] };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500)
        return this.error(error.message);
      throw error;
    }
  }

  private tool<T extends object>(
    definition: Omit<McpTool, 'call' | 'annotations' | 'resources'> & {
      resources?: Resource[];
      args: ClassConstructor<T>;
      annotations?: McpToolDefinition['annotations'];
      run: (args: T, context: McpContext) => Promise<unknown>;
    },
  ): McpTool {
    const {
      args,
      run,
      annotations = READ_ONLY,
      resources = [Resource.WebAnalytics],
      ...rest
    } = definition;
    return {
      ...rest,
      resources,
      annotations,
      call: async (plain, context) => {
        if (typeof plain !== 'object' || Array.isArray(plain) || plain === null)
          throw new BadRequestException('Invalid arguments: pass an object');
        const instance = plainToInstance(args, plain);
        const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
        if (errors.length)
          throw new BadRequestException(
            `Invalid arguments: ${validationMessages(errors).join('; ')}`,
          );
        return run(instance, context);
      },
    };
  }

  private allows(user: RequestUser, resources: Resource[], action: Action): boolean {
    return resources.some((resource) => {
      const held = user.scopes?.find((scope) => scope.resource === resource)?.action ?? Action.None;
      return ACTION_RANK[held] >= ACTION_RANK[action];
    });
  }

  private reach(user: RequestUser, member: ClusterNormalized[]): ClusterNormalized[] {
    const access = user.access ?? { kind: 'all' };
    if (access.kind === 'projects') return [];
    return access.kind === 'all'
      ? member
      : member.filter((cluster) => access.ids.includes(cluster.id));
  }

  private async reachProjects(context: McpContext): Promise<McpProject[]> {
    const access = context.user.access ?? { kind: 'all' };
    const tiers = new Map(context.member.map((cluster) => [cluster.id, cluster.tier]));
    const projects = await this.projects.readByClusterIds([...tiers.keys()]);
    return projects
      .filter(
        (project) =>
          access.kind === 'all' ||
          access.ids.includes(access.kind === 'clusters' ? project.clusterId : project.id),
      )
      .map((project) => ({
        ...project,
        retentionHours: Math.max(
          ...[project.tier, projectTierFromClusterTier(tiers.get(project.clusterId)!)].map(
            (tier) => getProjectPlanConfig(tier).logs.retentionHours,
          ),
        ),
      }));
  }

  private cluster(context: McpContext, clusterId: string): McpCluster {
    const cluster = context.reach.find((candidate) => candidate.id === clusterId);
    if (!cluster) throw new ForbiddenException('This key does not reach that domain');
    return { id: cluster.id, retentionDays: this.retentionDays(cluster) };
  }

  private retentionDays(cluster: ClusterNormalized): number {
    return getClusterPlanConfig(cluster.tier).webAnalytics.retentionDays;
  }

  private range(
    args: { days: number; tz: string; filter?: string[] },
    granularity: WebAnalyticsGranularity = WebAnalyticsGranularity.Day,
  ): ReadWebAnalyticsQuery {
    const to = new Date();
    return {
      from: new Date(to.getTime() - args.days * DAY_MS),
      to,
      granularity,
      filter: args.filter ?? [],
      tz: args.tz,
      compare: false,
    };
  }

  private date(time: number | string, tz: string): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(time));
  }

  private async describe(args: McpDescribeArgs, context: McpContext): Promise<unknown> {
    if (args.clusterId) this.cluster(context, args.clusterId);
    const clusters = context.reach.filter(
      (cluster) => !args.clusterId || cluster.id === args.clusterId,
    );
    const projects = this.allows(context.user, [Resource.Logs], Action.Read)
      ? await this.reachProjects(context)
      : undefined;
    return {
      days: args.days,
      projects: projects
        ?.filter((project) => !args.clusterId || project.clusterId === args.clusterId)
        .map((project) => ({
          projectId: project.id,
          name: project.name,
          clusterId: project.clusterId,
          logRetentionDays: project.retentionHours / 24,
        })),
      domains: !this.allows(context.user, [Resource.WebAnalytics], Action.Read)
        ? undefined
        : await Promise.all(
            clusters.map(async (cluster) => {
              const retentionDays = this.retentionDays(cluster);
              const site = await this.read.readSiteByClusterId(cluster.id);
              if (!site)
                return { clusterId: cluster.id, name: cluster.name, retentionDays, site: null };
              const [layout, schema] = await Promise.all([
                this.insights.readLayout(cluster.id),
                this.insights.readSchema(cluster.id, args.days, retentionDays),
              ]);
              return {
                clusterId: cluster.id,
                name: cluster.name,
                retentionDays,
                site: {
                  origins: site.origins,
                  goals: site.goals,
                  insights: layout.insights.length,
                  views: layout.views.length,
                },
                events: schema.events.slice(0, 50),
                droppedProperties: schema.droppedProperties,
              };
            }),
          ),
    };
  }

  private async logsSearch(args: McpLogsSearchArgs, context: McpContext): Promise<unknown> {
    const project = (await this.reachProjects(context)).find(({ id }) => id === args.projectId);
    if (!project) throw new ForbiddenException('This key does not reach that project');
    const to = new Date();
    const from = new Date(
      to.getTime() - Math.min(args.days * DAY_MS, project.retentionHours * HOUR_MS),
    );
    const logs = await this.logs.readMany({
      projectIds: [project.id],
      level: args.level,
      namespaces: args.namespace === undefined ? undefined : [args.namespace],
      namespacePrefix: args.namespacePrefix,
      searchString: args.query,
      startDate: from,
      limit: args.limit,
      lastId: args.cursor,
      direction: args.cursor === undefined ? undefined : LogReadDirection.Before,
    });
    return {
      projectId: project.id,
      from: from.toISOString(),
      to: to.toISOString(),
      logs: logs.map(({ createdAt, level, namespace, message }) => ({
        createdAt,
        level,
        namespace: namespace ?? null,
        message,
      })),
      nextCursor: logs.length === args.limit ? logs[logs.length - 1].id : null,
    };
  }

  private async overview(args: McpRangeArgs, context: McpContext): Promise<unknown> {
    const cluster = this.cluster(context, args.clusterId);
    const granularity =
      args.days <= 31
        ? WebAnalyticsGranularity.Day
        : args.days <= 180
          ? WebAnalyticsGranularity.Week
          : WebAnalyticsGranularity.Month;
    const report = await this.read.readReport(
      cluster.id,
      this.range(args, granularity),
      cluster.retentionDays,
    );
    return {
      from: this.date(report.from, args.tz),
      to: this.date(report.to, args.tz),
      summary: report.summary,
      previous: report.previous,
      online: report.online,
      series: report.series.map((point) => ({
        [granularity]: this.date(point.time, args.tz),
        visitors: point.visitors,
        pageviews: point.pageviews,
      })),
      top: {
        ...Object.fromEntries(
          WEB_ANALYTICS_BREAKDOWNS.map((name) => [
            name,
            report.breakdowns[name]
              .slice(0, 5)
              .map((row) => ({ name: row.name, visitors: row.visitors })),
          ]),
        ),
        goals: report.goals.map((row) => ({
          ...row,
          conversion: percent(row.visitors, report.summary.visitors),
        })),
        events: report.breakdowns.goals
          .filter((row) => !report.goals.some((goal) => goal.name === row.name))
          .slice(0, 5)
          .map((row) => ({ name: row.name, visitors: row.visitors })),
      },
    };
  }

  private async breakdown(args: McpBreakdownArgs, context: McpContext): Promise<unknown> {
    const cluster = this.cluster(context, args.clusterId);
    const rows = await this.read.readBreakdown(
      cluster.id,
      this.range(args),
      args.dimension,
      cluster.retentionDays,
    );
    return { dimension: args.dimension, rows: rows.slice(0, args.limit), total: rows.length };
  }

  private async personFunnel(args: McpPersonFunnelArgs, context: McpContext): Promise<unknown> {
    const cluster = this.cluster(context, args.clusterId);
    const funnel = await this.read.readFunnel(
      cluster.id,
      { ...this.range(args), step: args.steps },
      cluster.retentionDays,
    );
    return {
      steps: this.funnelSteps(
        funnel.steps.map((step) => ({ name: step.step, count: step.visitors })),
      ),
    };
  }

  private async retention(args: McpRetentionArgs, context: McpContext): Promise<unknown> {
    const cluster = this.cluster(context, args.clusterId);
    return this.read.readRetention(cluster.id, this.range(args), cluster.retentionDays);
  }

  private async runAs(
    type: WebAnalyticsInsightType,
    args: McpClusterArgs & { tz: string } & Partial<WebAnalyticsInsightBody>,
    context: McpContext,
  ): Promise<unknown> {
    const { clusterId, tz, ...body } = args;
    const cluster = this.cluster(context, clusterId);
    const insight = normalizeWebAnalyticsInsight({
      ...body,
      type,
      title: type,
    } as WebAnalyticsInsightBody);
    return this.formatResult(
      await this.insights.run(cluster.id, insight, tz, cluster.retentionDays),
      tz,
    );
  }

  private formatResult(result: WebAnalyticsInsightResult, tz: string): Record<string, unknown> {
    return {
      ...result,
      from: this.date(result.from, tz),
      to: this.date(result.to, tz),
      steps: result.steps && this.funnelSteps(result.steps),
      times: result.times?.map((time) => this.date(time, tz)),
    };
  }

  private funnelSteps(steps: WebAnalyticsInsightStep[]): unknown[] {
    return steps.map((step, index) => ({
      ...step,
      conversion: percent(step.count, steps[0].count),
      dropOff: index ? percent(steps[index - 1].count - step.count, steps[index - 1].count) : null,
    }));
  }

  private error(text: string): McpToolContent {
    return { content: [{ type: 'text', text }], isError: true };
  }
}
