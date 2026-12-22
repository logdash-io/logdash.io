import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { getEnvConfig } from '../../shared/configs/env-configs';
import { LogdashModule } from '../../shared/logdash/logdash.module';
import { RedisModule } from '../../shared/redis/redis.module';
import { errorMessage } from '../../shared/utils/error-message';
import { ApiKeyEncryptionModule } from './api-key-encryption.module';
import { ApiKeyEncryptionService } from './api-key-encryption.service';

@Module({
  imports: [
    MongooseModule.forRoot(getEnvConfig().mongo.url),
    LogdashModule,
    RedisModule.forRoot(getEnvConfig().redis),
    ApiKeyEncryptionModule,
  ],
})
class RestorePlainIngestKeysModule {}

async function restorePlainIngestKeys(): Promise<void> {
  const app = await NestFactory.createApplicationContext(RestorePlainIngestKeysModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });
  const { restored, failed } = await app.get(ApiKeyEncryptionService).restorePlainValues();

  console.log(`restored: ${restored}, failed: ${failed}`);
  await app.close();
  process.exit(failed > 0 ? 1 : 0);
}

restorePlainIngestKeys().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exit(1);
});
