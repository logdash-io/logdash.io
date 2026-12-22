import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, QueryFilter } from 'mongoose';
import { LogdashLogger } from '../../shared/logdash/aggregate-logger';
import { API_KEYS_LOGGER } from '../../shared/logdash/logdash-tokens';
import { RedisService } from '../../shared/redis/redis.service';
import { errorMessage } from '../../shared/utils/error-message';
import { ApiKeyEntity } from '../core/entities/api-key.entity';
import { decryptIngestKeyValue, encryptIngestKeyValue } from '../core/ingest-key.encryption';

const BATCH_SIZE = 500;
const DEPLOY_OVERLAP_SECONDS = 10 * 60;
const ROLLBACK_HOLD_KEY = 'api-key-encryption:rollback-hold';
const ROLLBACK_HOLD_SECONDS = 24 * 60 * 60;

type PlainApiKey = Required<Pick<ApiKeyEntity, '_id' | 'value'>>;
type EncryptedApiKey = Pick<ApiKeyEntity, '_id' | 'encryptedValue'>;

export interface RestoredPlainValues {
  restored: number;
  failed: number;
}

@Injectable()
export class ApiKeyEncryptionService {
  constructor(
    @InjectModel(ApiKeyEntity.name) private readonly apiKeyModel: Model<ApiKeyEntity>,
    @Inject(API_KEYS_LOGGER) private readonly logger: LogdashLogger,
    private readonly redisService: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  public async runCron(): Promise<void> {
    if (process.uptime() < DEPLOY_OVERLAP_SECONDS) {
      return;
    }

    if (await this.redisService.exists(ROLLBACK_HOLD_KEY)) {
      return;
    }

    if (!(await this.redisService.claimCronTick('api-key-encryption:1h', 3_300_000))) {
      return;
    }

    await this.encryptPlainValues();
  }

  public async encryptPlainValues(): Promise<void> {
    for await (const batch of this.readBatches<PlainApiKey>({ value: { $type: 'string' } })) {
      await this.encryptBatch(batch);
    }
  }

  public async restorePlainValues(): Promise<RestoredPlainValues> {
    await this.redisService.set(ROLLBACK_HOLD_KEY, '1', ROLLBACK_HOLD_SECONDS);

    const total: RestoredPlainValues = { restored: 0, failed: 0 };

    for await (const batch of this.readBatches<EncryptedApiKey>({ value: { $exists: false } })) {
      const { restored, failed } = await this.restoreBatch(batch);
      total.restored += restored;
      total.failed += failed;
    }

    return total;
  }

  private async *readBatches<T>(filter: QueryFilter<ApiKeyEntity>): AsyncGenerator<T[]> {
    const cursor = this.apiKeyModel
      .find(filter, { value: 1, encryptedValue: 1 })
      .lean<T[]>()
      .cursor({ batchSize: BATCH_SIZE });

    let batch: T[] = [];

    for await (const apiKey of cursor) {
      batch.push(apiKey);

      if (batch.length === BATCH_SIZE) {
        yield batch;
        batch = [];
      }
    }

    if (batch.length > 0) {
      yield batch;
    }
  }

  private async restoreBatch(apiKeys: EncryptedApiKey[]): Promise<RestoredPlainValues> {
    const operations = apiKeys.flatMap(({ _id, encryptedValue }) => {
      try {
        return [
          {
            updateOne: {
              filter: { _id, value: { $exists: false } },
              update: { $set: { value: decryptIngestKeyValue(encryptedValue) } },
            },
          },
        ];
      } catch {
        return [];
      }
    });
    const { modifiedCount } = await this.apiKeyModel.bulkWrite(operations, { ordered: false });

    return { restored: modifiedCount, failed: apiKeys.length - operations.length };
  }

  private async encryptBatch(apiKeys: PlainApiKey[]): Promise<void> {
    try {
      const { modifiedCount } = await this.apiKeyModel.bulkWrite(
        apiKeys.map(({ _id, value }) => ({
          updateOne: {
            filter: { _id, value },
            update: { $set: encryptIngestKeyValue(value), $unset: { value: 1 } },
          },
        })),
        { ordered: false },
      );

      this.logger.log('Encrypted plain ingest keys', { count: modifiedCount });
    } catch (error) {
      this.logger.error('Failed to encrypt plain ingest keys', { error: errorMessage(error) });
    }
  }
}
