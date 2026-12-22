import { Injectable } from '@nestjs/common';
import { seconds, ThrottlerStorage } from '@nestjs/throttler';

const SWEEP_INTERVAL_MS = seconds(60);

@Injectable()
export class RateLimitStorage implements ThrottlerStorage {
  private readonly windows = new Map<string, { hits: number; expiresAt: number }>();
  private nextSweepAt = 0;

  public increment(
    key: string,
    ttl: number,
    limit: number,
  ): ReturnType<ThrottlerStorage['increment']> {
    const now = Date.now();
    this.sweep(now);

    let window = this.windows.get(key);

    if (!window || window.expiresAt <= now) {
      window = { hits: 0, expiresAt: now + ttl };
      this.windows.set(key, window);
    }

    window.hits += 1;

    const timeToExpire = Math.ceil((window.expiresAt - now) / 1000);
    const isBlocked = window.hits > limit;

    return Promise.resolve({
      totalHits: window.hits,
      timeToExpire,
      isBlocked,
      timeToBlockExpire: isBlocked ? timeToExpire : 0,
    });
  }

  public reset(): void {
    this.windows.clear();
  }

  private sweep(now: number): void {
    if (now < this.nextSweepAt) {
      return;
    }

    this.nextSweepAt = now + SWEEP_INTERVAL_MS;

    for (const [key, { expiresAt }] of this.windows) {
      if (expiresAt <= now) {
        this.windows.delete(key);
      }
    }
  }
}
