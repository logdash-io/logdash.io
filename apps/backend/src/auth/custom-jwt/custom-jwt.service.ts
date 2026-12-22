import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtPayloadDto } from './dto/jwt-payload.dto';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { getEnvConfig } from '../../shared/configs/env-configs';
import { RedisService } from '../../shared/redis/redis.service';

export const SESSION_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

@Injectable()
export class CustomJwtService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly redisService: RedisService,
  ) {}

  public async sign(payload: JwtPayloadDto, options?: JwtSignOptions): Promise<string> {
    return this.jwtService.signAsync({ id: payload.id, sid: payload.sid ?? randomUUID() }, options);
  }

  public async getTokenPayload(token: string): Promise<Required<JwtPayloadDto> | null> {
    const payload = await this.verifySignature(token);

    if (!payload) {
      return null;
    }

    const sid = payload.sid ?? createHash('sha256').update(token).digest('hex');

    if (await this.redisService.exists(this.getRevokedSessionKey(sid))) {
      return null;
    }

    return { id: payload.id, sid };
  }

  public async revokeSession(sid: string): Promise<void> {
    const anonymousTokenTtlSeconds = getEnvConfig().anonymousAccounts.removeAfterHours * 60 * 60;

    await this.redisService.set(
      this.getRevokedSessionKey(sid),
      '1',
      Math.max(SESSION_TOKEN_TTL_SECONDS, anonymousTokenTtlSeconds),
    );
  }

  private async verifySignature(token: string): Promise<JwtPayloadDto | null> {
    try {
      return await this.jwtService.verifyAsync<JwtPayloadDto>(token, {
        algorithms: ['HS256'],
      });
    } catch {
      return null;
    }
  }

  private getRevokedSessionKey(sid: string): string {
    return `revoked-session:${sid}`;
  }
}
