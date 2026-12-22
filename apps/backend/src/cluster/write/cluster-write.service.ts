import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, UpdateQuery } from 'mongoose';
import { ClusterEntity } from '../core/entities/cluster.entity';
import { CreateClusterDto } from './dto/create-cluster.dto';
import { ClusterNormalized } from '../core/entities/cluster.interface';
import { ClusterSerializer } from '../core/entities/cluster.serializer';
import { UpdateClusterDto } from './dto/update-cluster.dto';
import { ClusterTier } from '../core/enums/cluster-tier.enum';
import { LogdashMetrics } from '../../shared/logdash/aggregate-metrics';
import { LOGDASH_METRICS } from '../../shared/logdash/logdash-tokens';
import { AuditLog } from '../../audit-log/creation/audit-log-creation.service';
import {
  AuditLogClusterAction,
  AuditLogEntityAction,
  AuditLogUserAction,
} from '../../audit-log/core/enums/audit-log-actions.enum';
import { Actor } from '../../audit-log/core/enums/actor.enum';
import { RelatedDomain } from '../../audit-log/core/enums/related-domain.enum';
import { ClusterRole } from '../core/enums/cluster-role.enum';
import { ClusterReadCachedService } from '../read/cluster-read-cached.service';

@Injectable()
export class ClusterWriteService {
  constructor(
    @InjectModel(ClusterEntity.name)
    private model: Model<ClusterEntity>,
    @Inject(LOGDASH_METRICS) private readonly metrics: LogdashMetrics,
    private readonly auditLog: AuditLog,
    private readonly clusterReadCachedService: ClusterReadCachedService,
  ) {}

  public async create(dto: CreateClusterDto): Promise<ClusterNormalized> {
    const cluster = await this.model.create({
      name: dto.name,
      creatorId: dto.creatorId,
      tier: dto.tier,
      roles: dto.roles,
      color: dto.color,
    });

    this.metrics.mutateMetric('clustersCreated', 1);

    void this.auditLog.create({
      userId: dto.creatorId,
      action: AuditLogEntityAction.Create,
      actor: Actor.User,
      relatedDomain: RelatedDomain.Cluster,
      relatedEntityId: cluster._id.toString(),
    });

    return ClusterSerializer.normalize(cluster);
  }

  public async update(dto: UpdateClusterDto, actorUserId?: string): Promise<void> {
    const updateQuery = this.constructUpdateQuery(dto);

    void this.auditLog.create({
      userId: actorUserId,
      action: AuditLogEntityAction.Update,
      actor: actorUserId ? Actor.User : Actor.System,
      relatedDomain: RelatedDomain.Cluster,
      relatedEntityId: dto.id,
    });

    await this.model.updateOne({ _id: new Types.ObjectId(dto.id) }, updateQuery);
  }

  private constructUpdateQuery(dto: UpdateClusterDto): UpdateQuery<ClusterEntity> {
    const updateQuery: UpdateQuery<ClusterEntity> = {};

    if (dto.name) {
      updateQuery.name = dto.name;
    }

    if (dto.color) {
      updateQuery.color = dto.color;
    }

    return updateQuery;
  }

  public async updateTiersByCreatorId(creatorId: string, tier: ClusterTier): Promise<void> {
    const clusters = await this.model.find({ creatorId });

    clusters.forEach((cluster) => {
      void this.auditLog.create({
        userId: creatorId,
        actor: Actor.System,
        action: AuditLogEntityAction.Update,
        relatedDomain: RelatedDomain.Cluster,
        relatedEntityId: cluster._id.toString(),
        description: `Updated tier to ${tier} because user tier changed`,
      });
    });

    await this.model.updateMany({ creatorId }, { tier });
  }

  public async delete(id: string, actorUserId?: string): Promise<void> {
    await this.auditLog.create({
      userId: actorUserId,
      actor: actorUserId ? Actor.User : Actor.System,
      action: AuditLogEntityAction.Delete,
      relatedDomain: RelatedDomain.Cluster,
      relatedEntityId: id,
    });

    await this.model.deleteOne({ _id: new Types.ObjectId(id) });
  }

  public async transferOwnership(dto: {
    clusterId: string;
    fromUserId: string;
    toUserId: string;
  }): Promise<void> {
    const { clusterId, fromUserId, toUserId } = dto;

    void this.auditLog.create({
      actor: Actor.System,
      action: AuditLogEntityAction.Update,
      relatedDomain: RelatedDomain.Cluster,
      relatedEntityId: clusterId,
      description: `Transferred ownership from user ${fromUserId} to user ${toUserId}`,
    });

    await this.model.updateOne(
      { _id: new Types.ObjectId(clusterId) },
      {
        $set: { creatorId: toUserId, [`roles.${toUserId}`]: ClusterRole.Creator },
        $unset: { [`roles.${fromUserId}`]: 1 },
      },
    );

    await this.clusterReadCachedService.invalidateUserRole({ clusterId, userId: fromUserId });
    await this.clusterReadCachedService.invalidateUserRole({ clusterId, userId: toUserId });
  }

  public async deleteRole(clusterId: string, userId: string, actorUserId?: string): Promise<void> {
    void this.auditLog.create({
      userId: actorUserId,
      actor: actorUserId ? Actor.User : Actor.System,
      action: AuditLogClusterAction.RevokedRole,
      relatedDomain: RelatedDomain.Cluster,
      relatedEntityId: clusterId,
      description: `Revoked role from user ${userId}`,
    });

    void this.auditLog.create({
      userId: userId,
      actor: Actor.User,
      action: AuditLogUserAction.RevokedRoleFromCluster,
      relatedDomain: RelatedDomain.User,
      relatedEntityId: clusterId,
      description: `This user role has been revoked from cluster ${clusterId}`,
    });

    await this.model.updateOne(
      { _id: new Types.ObjectId(clusterId) },
      { $unset: { [`roles.${userId}`]: 1 } },
    );

    await this.clusterReadCachedService.invalidateUserRole({ clusterId, userId });
  }

  public async addRole(clusterId: string, userId: string, role: ClusterRole): Promise<void> {
    await this.model.updateOne(
      { _id: new Types.ObjectId(clusterId) },
      { $set: { [`roles.${userId}`]: role } },
    );

    await this.clusterReadCachedService.invalidateUserRole({ clusterId, userId });

    void this.auditLog.create({
      userId: userId,
      actor: Actor.User,
      action: AuditLogUserAction.AcceptedInviteToCluster,
      relatedDomain: RelatedDomain.User,
      relatedEntityId: clusterId,
      description: `Accepted invite to cluster ${clusterId} with role ${role}`,
    });

    void this.auditLog.create({
      userId: userId,
      actor: Actor.System,
      action: AuditLogClusterAction.AcceptedInvite,
      relatedDomain: RelatedDomain.Cluster,
      relatedEntityId: clusterId,
      description: `Accepted invite for user ${userId} to cluster ${clusterId} with role ${role}`,
    });
  }
}
