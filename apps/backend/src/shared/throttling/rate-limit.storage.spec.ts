import { advanceBy, advanceTo, clear } from 'jest-date-mock';
import { RateLimitStorage } from './rate-limit.storage';

const WINDOW_MS = 60_000;

describe('RateLimitStorage', () => {
  let storage: RateLimitStorage;

  beforeEach(() => {
    advanceTo(new Date('2026-01-01T00:00:00.000Z'));
    storage = new RateLimitStorage();
  });

  afterEach(() => {
    clear();
  });

  it('blocks above the limit and starts over when the window ends', async () => {
    await storage.increment('user', WINDOW_MS, 2);
    advanceBy(20_000);

    expect(await storage.increment('user', WINDOW_MS, 2)).toEqual({
      totalHits: 2,
      timeToExpire: 40,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(await storage.increment('user', WINDOW_MS, 2)).toEqual({
      totalHits: 3,
      timeToExpire: 40,
      isBlocked: true,
      timeToBlockExpire: 40,
    });

    advanceBy(40_000);

    expect(await storage.increment('user', WINDOW_MS, 2)).toMatchObject({
      totalHits: 1,
      isBlocked: false,
    });
  });

  it('lets the hits of one client expire while the block of another one ends', async () => {
    await storage.increment('noisy', WINDOW_MS, 1);
    await storage.increment('noisy', WINDOW_MS, 1);
    advanceBy(30_000);
    await storage.increment('user', WINDOW_MS, 10);
    advanceBy(30_000);
    await storage.increment('noisy', WINDOW_MS, 1);
    advanceBy(30_000);

    expect((await storage.increment('user', WINDOW_MS, 10)).totalHits).toBe(1);
  });

  it('forgets clients whose window ended', async () => {
    await storage.increment('gone', WINDOW_MS, 10);
    advanceBy(WINDOW_MS);
    await storage.increment('user', WINDOW_MS, 10);

    expect([...storage['windows'].keys()]).toEqual(['user']);
  });
});
