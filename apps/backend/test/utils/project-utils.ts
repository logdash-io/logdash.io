import { App } from 'supertest/types';
import { INestApplication } from '@nestjs/common';

import { ProjectNormalized } from '../../src/project/core/entities/project.interface';
import { getModelToken } from '@nestjs/mongoose';
import { ProjectEntity } from '../../src/project/core/entities/project.entity';
import { Model } from 'mongoose';
import { ProjectSerializer } from '../../src/project/core/entities/project.serializer';
import { ProjectTier } from '../../src/project/core/enums/project-tier.enum';
import { ApiKeyEntity } from '../../src/api-key/core/entities/api-key.entity';
import { encryptIngestKeyValue } from '../../src/api-key/core/ingest-key.encryption';

export class ProjectUtils {
  private projectModel: Model<ProjectEntity>;
  private apiKeyModel: Model<ApiKeyEntity>;

  constructor(private readonly app: INestApplication<App>) {
    this.projectModel = this.app.get(getModelToken(ProjectEntity.name));
    this.apiKeyModel = this.app.get(getModelToken(ApiKeyEntity.name));
  }

  public async createDefaultProject(params?: {
    userId?: string;
    clusterId?: string;
    tier?: ProjectTier;
  }): Promise<ProjectNormalized & { apiKey: string }> {
    const project = await this.projectModel.create({
      name: 'Default project',
      creatorId: params?.userId,
      logValues: {
        currentIndex: 0,
        lastDeletionIndex: 0,
      },
      tier: params?.tier || ProjectTier.Free,
      clusterId: params?.clusterId,
    });

    const apiKey = `some-api-key-${Math.random()}`;

    await this.apiKeyModel.create({
      projectId: project._id.toString(),
      ...encryptIngestKeyValue(apiKey),
    });

    return { ...ProjectSerializer.normalize(project), apiKey };
  }
}
