import { HttpMonitorEntity } from './http-monitor.entity';
import { HttpMonitorNormalized, HttpMonitorSerialized } from './http-monitor.interface';
import { HttpMonitorStatusDto } from '../../status/http-monitor-status.service';

export class HttpMonitorSerializer {
  public static normalize(entity: HttpMonitorEntity): HttpMonitorNormalized {
    return {
      id: entity._id.toString(),
      clusterId: entity.clusterId,
      projectId: entity.projectId,
      name: entity.name,
      url: entity.url,
      notificationChannelsIds: entity.notificationChannelsIds,
      mode: entity.mode,
      badgeKey: entity.badgeKey,
      pushKey: entity.pushKey,
      claimed: entity.claimed,
      createdAt: entity.createdAt,
    };
  }

  public static normalizeMany(entities: HttpMonitorEntity[]): HttpMonitorNormalized[] {
    return entities.map((entity) => this.normalize(entity));
  }

  public static serialize(
    normalized: HttpMonitorNormalized,
    status: HttpMonitorStatusDto,
  ): HttpMonitorSerialized {
    return {
      id: normalized.id,
      clusterId: normalized.clusterId,
      projectId: normalized.projectId,
      name: normalized.name,
      url: normalized.url,
      notificationChannelsIds: normalized.notificationChannelsIds,
      mode: normalized.mode,
      badgeKey: normalized.badgeKey,
      pushKey: normalized.pushKey,
      lastStatus: status.status,
      lastStatusCode: +status.statusCode,
    };
  }

  public static serializeMany(
    normalized: HttpMonitorNormalized[],
    params: { statuses: Record<string, HttpMonitorStatusDto>; withPushKey: boolean },
  ): HttpMonitorSerialized[] {
    return normalized.map((entity) =>
      this.serialize(
        params.withPushKey ? entity : { ...entity, pushKey: undefined },
        params.statuses[entity.id],
      ),
    );
  }
}
