import { assertRequiredEnv } from './env-configs';

const REQUIRED = [
  'ADMIN_SUPER_SECRET_ADMIN_KEY',
  'AUTH_JWT_SECRET',
  'LOGDASH_API_KEY',
  'PERSONAL_API_KEY_HMAC_SECRET',
  'STRIPE_SIGNATURE',
  'TELEGRAM_UPTIME_BOT_SECRET',
];

describe('assertRequiredEnv', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      OUR_ENV: 'prod',
      ...Object.fromEntries(REQUIRED.map((name) => [name, 'test'])),
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passes when every required variable is set', () => {
    expect(() => assertRequiredEnv()).not.toThrow();
  });

  it.each(REQUIRED)('names %s when it is empty', (name) => {
    process.env[name] = '';

    expect(() => assertRequiredEnv()).toThrow(`${name} is not set`);
  });
});
