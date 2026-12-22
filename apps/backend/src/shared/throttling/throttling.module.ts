import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { BackstopRateLimit } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitStorage } from './rate-limit.storage';

/**
 * Single home for the throttler configuration so that both the application
 * bootstrap and the e2e test bootstrap register it identically.
 *
 * The guard is global and counts per route handler: per user when the request
 * is authenticated, else per IP. Import this module after `AuthCoreModule`,
 * because global guards run in import order and the user has to be known first.
 *
 * The storage is our own because the one in @nestjs/throttler never deletes a
 * key, and cancels the expiry of every client's hits when one block ends.
 */
@Module({
  imports: [
    ThrottlerModule.forRoot({ throttlers: [BackstopRateLimit], storage: new RateLimitStorage() }),
  ],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class ThrottlingModule {}
