import { getOurEnv, OurEnv } from '../types/our-env.enum';
import { isRecord } from '../utils/is-record';

function requireEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is not set`);
  }

  return value;
}

interface EnvConfig {
  app: {
    url: string;
  };
  api: {
    url: string;
  };
  emailLoginWhitelist: {
    enabled: boolean;
    whitelistedEmails: string[];
  };
  logdash: {
    apiKey: string;
  };
  telegram: {
    token: string;
    chatId: string;
  };
  stripe: {
    earlyBirdPriceId: string;
    builderPriceId: string;
    proPriceId: string;

    successUrl: string;
    returnFromBillingUrl: string;
    apiKeySecret: string;
    signature: string;
  };
  logging: {
    logCreationDurationWarnThreshold: number;
  };
  anonymousAccounts: {
    removeAfterHours: number;
  };
  pings: {
    maxConcurrentRequests: number;
    ttlHours: number;
  };
  demo: {
    clusterId: string;
    projectId: string;
    logdashApiKey: string;
    logdashHost: string;
    addTestLogRateLimit: {
      timeWindowSeconds: number;
      limit: number;
    };
  };
  metrics: {
    metricCreationDurationWarnThreshold: number;
  };
  github: {
    clientId: string;
    clientSecret: string;
    clientIdAlternative?: string;
    clientSecretAlternative?: string;
  };
  google: {
    clientId: string;
    clientSecret: string;
    clientIdAlternative?: string;
    clientSecretAlternative?: string;
    redirectUri: string;
    redirectUriAlternative?: string;
  };
  mongo: {
    url: string;
  };
  redis: {
    url?: string;
    socketPath?: string;
    password?: string;
  };
  resend: {
    enabled: boolean;
    apiKey: string;
  };
  auth: {
    jwtSecret: string;
  };
  personalApiKey: {
    hmacSecret: string;
  };
  swagger: {
    username: string;
    password?: string;
  };
  clickhouse: {
    host: string;
    username: string;
    password: string;
    database: string;
  };
  notificationChannels: {
    telegramUptimeBot: {
      secret: string;
      token: string;
    };
  };
  admin: {
    superSecretAdminKey: string;
  };
  internal: {
    telegram: {
      chatId: string;
      botToken: string;
    };
  };
  customDomain: {
    targetCname: string;
  };
  watchlist: {
    projectId?: string;
  };
}

interface EnvConfigs {
  [OurEnv.Prod]: EnvConfig;
  [OurEnv.Local]: EnvConfig;
}

export const EnvConfigs: EnvConfigs = {
  [OurEnv.Prod]: {
    app: {
      url: process.env.APP_URL ?? 'https://logdash.io',
    },
    api: {
      url: process.env.API_URL ?? 'https://api.logdash.io',
    },
    emailLoginWhitelist: {
      enabled: false,
      whitelistedEmails: (process.env.WHITELISTED_EMAILS ?? '').split(','),
    },
    logdash: {
      get apiKey(): string {
        return requireEnv('LOGDASH_API_KEY');
      },
    },
    telegram: {
      token: process.env.TELEGRAM_TOKEN!,
      chatId: '-1002637928179',
    },
    stripe: {
      earlyBirdPriceId: process.env.STRIPE_EARLY_BIRD_PRICE_ID!,
      builderPriceId: process.env.STRIPE_BUILDER_PRICE_ID!,
      proPriceId: process.env.STRIPE_PRO_PRICE_ID!,
      successUrl: 'https://logdash.io/app/callbacks/payments/purchase-success',
      returnFromBillingUrl: 'https://logdash.io/app/domains',
      apiKeySecret: process.env.STRIPE_API_KEY_SECRET!,
      get signature(): string {
        return requireEnv('STRIPE_SIGNATURE');
      },
    },
    logging: {
      logCreationDurationWarnThreshold: 500,
    },
    anonymousAccounts: {
      removeAfterHours: 24,
    },
    pings: {
      maxConcurrentRequests: 100,
      ttlHours: 12,
    },
    demo: {
      clusterId: '682a50841175bcf07c63bbc4',
      projectId: '68279cf6295a5344e638bfc9',
      logdashApiKey: process.env.DEMO_DASHBOARD_API_KEY!,
      logdashHost: 'https://api.logdash.io',
      addTestLogRateLimit: {
        timeWindowSeconds: 60,
        limit: 10,
      },
    },
    metrics: {
      metricCreationDurationWarnThreshold: 500,
    },
    github: {
      clientId: process.env.GITHUB_OAUTH_CLIENT_ID!,
      clientSecret: process.env.GITHUB_OAUTH_CLIENT_SECRET!,
      clientIdAlternative: process.env.GITHUB_OAUTH_CLIENT_ID_LOCAL!,
      clientSecretAlternative: process.env.GITHUB_OAUTH_CLIENT_SECRET_LOCAL!,
    },
    google: {
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      clientIdAlternative: process.env.GOOGLE_OAUTH_CLIENT_ID_LOCAL!,
      clientSecretAlternative: process.env.GOOGLE_OAUTH_CLIENT_SECRET_LOCAL!,
      redirectUri: 'https://logdash.io/app/callbacks/oauth/google',
      redirectUriAlternative:
        process.env.GOOGLE_OAUTH_REDIRECT_URI_LOCAL ??
        'http://localhost:5173/app/callbacks/oauth/google-alternative',
    },
    mongo: {
      url: process.env.MONGO_URL!,
    },
    redis: {
      url: process.env.REDIS_URL!,
    },
    resend: {
      enabled: true,
      apiKey: process.env.RESEND_API_KEY!,
    },
    auth: {
      get jwtSecret(): string {
        return requireEnv('AUTH_JWT_SECRET');
      },
    },
    personalApiKey: {
      // Lazy: `envConfigs` is a single literal holding every environment's
      // branch, so an eager requireEnv would demand prod secrets in local runs.
      get hmacSecret(): string {
        return requireEnv('PERSONAL_API_KEY_HMAC_SECRET');
      },
    },
    swagger: {
      username: 'admin',
      password: process.env.SWAGGER_PASSWORD,
    },
    clickhouse: {
      host: process.env.CLICKHOUSE_HOST!,
      username: process.env.CLICKHOUSE_USER!,
      password: process.env.CLICKHOUSE_PASSWORD!,
      database: process.env.CLICKHOUSE_DATABASE!,
    },
    notificationChannels: {
      telegramUptimeBot: {
        get secret(): string {
          return requireEnv('TELEGRAM_UPTIME_BOT_SECRET');
        },
        token: process.env.TELEGRAM_UPTIME_BOT_TOKEN!,
      },
    },
    admin: {
      get superSecretAdminKey(): string {
        return requireEnv('ADMIN_SUPER_SECRET_ADMIN_KEY');
      },
    },
    internal: {
      telegram: {
        botToken: process.env.INTERNAL_TELEGRAM_BOT_TOKEN!,
        chatId: '-1002678512492',
      },
    },
    customDomain: {
      targetCname: 'statuspage.logdash.io',
    },
    watchlist: {
      projectId: process.env.WATCHLIST_PROJECT_ID,
    },
  },
  [OurEnv.Local]: {
    app: {
      url: process.env.APP_URL ?? 'http://localhost:5173',
    },
    api: {
      url: process.env.API_URL ?? 'http://localhost:3000',
    },
    emailLoginWhitelist: {
      enabled: true,
      whitelistedEmails: (process.env.WHITELISTED_EMAILS ?? '').split(','),
    },
    logdash: {
      apiKey: process.env.LOGDASH_API_KEY ?? '',
    },
    telegram: {
      token: process.env.TELEGRAM_TOKEN!,
      chatId: '-1002535913992',
    },
    stripe: {
      earlyBirdPriceId: process.env.STRIPE_EARLY_BIRD_PRICE_ID!,
      builderPriceId: process.env.STRIPE_BUILDER_PRICE_ID!,
      proPriceId: process.env.STRIPE_PRO_PRICE_ID!,
      successUrl: 'http://localhost:5173/app/callbacks/payments/purchase-success',
      returnFromBillingUrl: 'http://localhost:5173/app/domains',
      apiKeySecret: process.env.STRIPE_API_KEY_SECRET!,
      signature: process.env.STRIPE_SIGNATURE!,
    },
    logging: {
      logCreationDurationWarnThreshold: 100,
    },
    anonymousAccounts: {
      removeAfterHours: 24,
    },
    pings: {
      maxConcurrentRequests: 10,
      ttlHours: 12,
    },
    demo: {
      clusterId: '682844d37f296819db10b9a5',
      projectId: '682844d37f296819db10b9a9',
      logdashApiKey: process.env.DEMO_DASHBOARD_API_KEY!,
      logdashHost: 'https://api.logdash.io',
      addTestLogRateLimit: {
        timeWindowSeconds: 60,
        limit: 10,
      },
    },
    metrics: {
      metricCreationDurationWarnThreshold: 100,
    },
    github: {
      clientId: process.env.GITHUB_OAUTH_CLIENT_ID!,
      clientSecret: process.env.GITHUB_OAUTH_CLIENT_SECRET!,
      clientIdAlternative: process.env.GITHUB_OAUTH_CLIENT_ID_ALTERNATIVE!,
      clientSecretAlternative: process.env.GITHUB_OAUTH_CLIENT_SECRET_ALTERNATIVE!,
    },
    google: {
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      clientIdAlternative: process.env.GOOGLE_OAUTH_CLIENT_ID_ALTERNATIVE!,
      clientSecretAlternative: process.env.GOOGLE_OAUTH_CLIENT_SECRET_ALTERNATIVE!,
      redirectUri: 'http://localhost:5173/app/callbacks/oauth/google',
      redirectUriAlternative: 'http://localhost:5173/app/callbacks/oauth/google-alternative',
    },
    mongo: {
      url: process.env.MONGO_URL!,
    },
    redis: {
      url: process.env.REDIS_URL!,
      socketPath: process.env.REDIS_SOCKET_PATH!,
      password: process.env.REDIS_PASSWORD!,
    },
    resend: {
      enabled: true,
      apiKey: process.env.RESEND_API_KEY!,
    },
    auth: {
      jwtSecret: process.env.AUTH_JWT_SECRET!,
    },
    personalApiKey: {
      // Lazy: `envConfigs` is a single literal holding every environment's
      // branch, so an eager requireEnv would demand prod secrets in local runs.
      get hmacSecret(): string {
        return requireEnv('PERSONAL_API_KEY_HMAC_SECRET');
      },
    },
    swagger: {
      username: 'admin',
      password: process.env.SWAGGER_PASSWORD,
    },
    clickhouse: {
      host: process.env.CLICKHOUSE_HOST!,
      username: process.env.CLICKHOUSE_USER!,
      password: process.env.CLICKHOUSE_PASSWORD!,
      database: process.env.CLICKHOUSE_DATABASE!,
    },
    notificationChannels: {
      telegramUptimeBot: {
        secret: process.env.TELEGRAM_UPTIME_BOT_SECRET!,
        token: process.env.TELEGRAM_UPTIME_BOT_TOKEN!,
      },
    },
    admin: {
      superSecretAdminKey: process.env.ADMIN_SUPER_SECRET_ADMIN_KEY!,
    },
    internal: {
      telegram: {
        botToken: process.env.INTERNAL_TELEGRAM_BOT_TOKEN!,
        chatId: '-1002678512492',
      },
    },
    customDomain: {
      targetCname: 'statuspage.logdash.io',
    },
    watchlist: {
      projectId: process.env.WATCHLIST_PROJECT_ID,
    },
  },
};

export function getEnvConfig(): EnvConfig {
  const env = getOurEnv();
  return EnvConfigs[env];
}

export function assertRequiredEnv(): void {
  readEveryValue(getEnvConfig());
}

function readEveryValue(value: unknown): void {
  if (isRecord(value)) {
    Object.values(value).forEach(readEveryValue);
  }
}
