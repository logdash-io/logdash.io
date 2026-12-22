import { decryptIngestKeyValue } from '../ingest-key.encryption';
import { ApiKeyEntity } from './api-key.entity';
import { ApiKeyNormalized, ApiKeySerialized } from './api-key.interface';

export class ApiKeySerializer {
  public static normalize(
    entity: ApiKeyEntity,
    value = entity.value ?? decryptIngestKeyValue(entity.encryptedValue),
  ): ApiKeyNormalized {
    return {
      id: entity._id.toString(),
      value,
      projectId: entity.projectId,
      clusterId: entity.clusterId,
    };
  }

  public static serialize(normalized: ApiKeyNormalized): ApiKeySerialized {
    return {
      id: normalized.id,
      value: normalized.value,
      projectId: normalized.projectId ?? '',
    };
  }
}
