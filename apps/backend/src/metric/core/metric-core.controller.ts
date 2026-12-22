import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  Put,
  Query,
  Sse,
  UseGuards,
  UseInterceptors,
  MessageEvent,
} from '@nestjs/common';
import { Public } from '../../auth/core/decorators/is-public';
import { NoRateLimit } from '../../shared/throttling/rate-limit.decorator';
import { ApiBearerAuth, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { MetricReadService } from '../read/metric-read.service';
import { ClusterMetric, MetricSerialized, SimpleMetric } from './entities/metric.normalized';
import { SuccessResponse } from '../../shared/responses/success.response';
import { RecordMetricBody } from './dto/record-metric.dto';
import { ReadMetricHistoryQuery } from './dto/read-metric-history.query';
import { MetricQueueingService } from '../queueing/metric-queueing-service';
import { MetricSerializer } from './entities/metric.serializer';
import { IngestProjectService } from '../../project/ingest/ingest-project.service';
import { ProjectReadService } from '../../project/read/project-read.service';
import { ProjectReadCachedService } from '../../project/read/project-read-cached.service';
import { MetricRegisterReadService } from '../../metric-register/read/metric-register-read.service';
import { ClusterMemberGuard } from '../../cluster/guards/cluster-member/cluster-member.guard';
import { RequireScope } from '../../auth/core/decorators/require-scope.decorator';
import { Resource } from '../../personal-api-key/core/enums/resource.enum';
import { Action } from '../../personal-api-key/core/enums/action.enum';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { filter, map, Observable } from 'rxjs';
import { MetricEvents } from '../events/metric-events.enum';
import { MetricCreatedEvent } from '../events/definitions/metric-created.event';
import { MetricGranularity } from '../../metric-shared/enums/metric-granularity.enum';
import { DemoEndpoint } from '../../demo/decorators/demo-endpoint.decorator';
import { DemoCacheInterceptor } from '../../demo/interceptors/demo-cache.interceptor';
import { NewMetricQueueingService } from '../new-queueing/new-metric-queueing.service';
import { KeyedEventStream } from '../../shared/utils/keyed-event-stream';

@Controller('')
@ApiTags('Metrics')
export class MetricCoreController {
  private readonly metricStream = new KeyedEventStream<MetricCreatedEvent>(
    this.eventEmitter,
    MetricEvents.MetricCreatedEvent,
    (event) => event.projectId,
  );

  private readonly clusterMetricStream = new KeyedEventStream<MetricCreatedEvent>(
    this.eventEmitter,
    MetricEvents.MetricCreatedEvent,
    (event) => event.clusterId,
  );

  constructor(
    private readonly metricQueueingService: MetricQueueingService,
    private readonly metricReadService: MetricReadService,
    private readonly ingestProjectService: IngestProjectService,
    private readonly metricRegisterReadService: MetricRegisterReadService,
    private readonly eventEmitter: EventEmitter2,
    private readonly newMetricQueueingService: NewMetricQueueingService,
    private readonly projectReadService: ProjectReadService,
    private readonly projectReadCachedService: ProjectReadCachedService,
  ) {}

  @Public()
  @NoRateLimit()
  @Put('metrics')
  @ApiSecurity('project-api-key')
  @ApiResponse({ type: SuccessResponse })
  public async recordMetric(
    @Body() dto: RecordMetricBody,
    @Headers('project-api-key') apiKeyValue: string,
  ): Promise<SuccessResponse> {
    const project = await this.ingestProjectService.resolve(apiKeyValue, dto.app);
    const metric = {
      name: dto.name,
      value: dto.value,
      operation: dto.operation,
      projectId: project.id,
      clusterId: project.clusterId,
      app: project.name,
    };

    this.metricQueueingService.queueMetric(metric);
    await this.newMetricQueueingService.queueMetric(metric);

    return new SuccessResponse();
  }

  @DemoEndpoint()
  @UseGuards(ClusterMemberGuard)
  @ApiBearerAuth()
  @Sse('projects/:projectId/metrics/sse')
  public streamProjectMetrics(@Param('projectId') projectId: string): Observable<MessageEvent> {
    const eventStream$ = this.metricStream.stream(projectId).pipe(
      filter((data) => data.granularity !== MetricGranularity.AllTime),
      map((data) => ({ data })),
    );

    return new Observable<MessageEvent>((observer) => {
      const subscription = eventStream$.subscribe(observer);

      return () => {
        subscription.unsubscribe();
      };
    });
  }

  @DemoEndpoint()
  @UseInterceptors(DemoCacheInterceptor)
  @UseGuards(ClusterMemberGuard)
  @RequireScope(Resource.Metrics, Action.Read)
  @ApiBearerAuth()
  @Get('projects/:projectId/metrics/:metricRegisterEntryId')
  @ApiResponse({ type: MetricSerialized, isArray: true })
  public async readBelongingToProject(
    @Param('projectId') projectId: string,
    @Param('metricRegisterEntryId') metricRegisterEntryId: string,
    @Query() query: ReadMetricHistoryQuery,
  ): Promise<MetricSerialized[]> {
    const metricRegisterEntry =
      await this.metricRegisterReadService.readById(metricRegisterEntryId);

    if (!metricRegisterEntry) {
      throw new NotFoundException('Metric register entry not found');
    }

    if (metricRegisterEntry.projectId !== projectId) {
      throw new ForbiddenException('Metric does not belong to this service');
    }

    const metrics = await this.metricReadService.readByMetricRegisterEntryId(
      metricRegisterEntryId,
      query,
    );

    return MetricSerializer.serializeMany(metrics, [metricRegisterEntry]);
  }

  @DemoEndpoint()
  @UseInterceptors(DemoCacheInterceptor)
  @UseGuards(ClusterMemberGuard)
  @RequireScope(Resource.Metrics, Action.Read)
  @ApiBearerAuth()
  @Get('projects/:projectId/metrics')
  @ApiResponse({ type: SimpleMetric, isArray: true })
  public async readCurrentMetrics(@Param('projectId') projectId: string): Promise<SimpleMetric[]> {
    const metricRegisterEntries =
      await this.metricRegisterReadService.readBelongingToProject(projectId);

    const registerEntryIds = metricRegisterEntries.map((entry) => entry.id);

    const baselineValues = await this.metricReadService.readBaselineValues({
      metricRegisterEntryIds: registerEntryIds,
    });

    return metricRegisterEntries.map((entry) => ({
      id: entry.id,
      name: entry.name,
      value: baselineValues[entry.id] || 0,
      metricRegisterEntryId: entry.id,
    }));
  }

  @DemoEndpoint()
  @UseGuards(ClusterMemberGuard)
  @RequireScope(Resource.Metrics, Action.Read)
  @ApiBearerAuth()
  @Sse('clusters/:clusterId/metrics/sse')
  public streamClusterMetrics(@Param('clusterId') clusterId: string): Observable<MessageEvent> {
    return this.clusterMetricStream.stream(clusterId).pipe(
      filter((data) => data.granularity !== MetricGranularity.AllTime),
      map((data) => ({ data })),
    );
  }

  @DemoEndpoint()
  @UseInterceptors(DemoCacheInterceptor)
  @UseGuards(ClusterMemberGuard)
  @RequireScope(Resource.Metrics, Action.Read)
  @ApiBearerAuth()
  @Get('clusters/:clusterId/metrics')
  @ApiResponse({ type: ClusterMetric, isArray: true })
  public async readClusterMetrics(@Param('clusterId') clusterId: string): Promise<ClusterMetric[]> {
    const projects = await this.projectReadService.readByClusterId(clusterId);
    const appNames = new Map(projects.map((project) => [project.id, project.name]));
    const entries = await this.metricRegisterReadService.readBelongingToProjects([
      ...appNames.keys(),
    ]);
    const baselineValues = await this.metricReadService.readBaselineValues({
      metricRegisterEntryIds: entries.map((entry) => entry.id),
    });

    return entries.map((entry) => ({
      id: entry.id,
      name: entry.name,
      value: baselineValues[entry.id] || 0,
      metricRegisterEntryId: entry.id,
      app: appNames.get(entry.projectId) ?? '',
      projectId: entry.projectId,
    }));
  }

  @DemoEndpoint()
  @UseInterceptors(DemoCacheInterceptor)
  @UseGuards(ClusterMemberGuard)
  @RequireScope(Resource.Metrics, Action.Read)
  @ApiBearerAuth()
  @Get('clusters/:clusterId/metrics/:metricRegisterEntryId')
  @ApiResponse({ type: MetricSerialized, isArray: true })
  public async readBelongingToCluster(
    @Param('clusterId') clusterId: string,
    @Param('metricRegisterEntryId') metricRegisterEntryId: string,
    @Query() query: ReadMetricHistoryQuery,
  ): Promise<MetricSerialized[]> {
    const metricRegisterEntry =
      await this.metricRegisterReadService.readById(metricRegisterEntryId);

    if (!metricRegisterEntry) {
      throw new NotFoundException('Metric register entry not found');
    }

    const project = await this.projectReadCachedService.readProject(metricRegisterEntry.projectId);

    if (project?.clusterId !== clusterId) {
      throw new ForbiddenException('Metric does not belong to this domain');
    }

    const metrics = await this.metricReadService.readByMetricRegisterEntryId(
      metricRegisterEntryId,
      query,
    );

    return MetricSerializer.serializeMany(metrics, [metricRegisterEntry]);
  }
}
