import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ApiKeyEntity, ApiKeySchema } from '../core/entities/api-key.entity';
import { ApiKeyEncryptionService } from './api-key-encryption.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: ApiKeyEntity.name, schema: ApiKeySchema }])],
  providers: [ApiKeyEncryptionService],
})
export class ApiKeyEncryptionModule {}
