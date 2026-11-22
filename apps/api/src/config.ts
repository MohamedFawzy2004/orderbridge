import { isIP } from 'node:net';
import { z } from 'zod';

/**
 * Runtime configuration, validated at boot (SEC-024, T-076).
 * `APP_ENV` names the deployment environment; strict rules apply to `staging` and `production`.
 * Error messages name the offending variable but never echo its value.
 */
export const APP_ENVS = [
  'development',
  'test',
  'local-container',
  'staging',
  'production',
] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const STRICT_ENVS: readonly AppEnv[] = ['staging', 'production'];

const bool = z.enum(['true', 'false']).transform((value) => value === 'true');

const intFrom = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const EnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVS),
  PORT: intFrom(3000),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(1),
  APP_ORIGINS: z.string().min(1),
  PUBLIC_APP_URL: z.url(),
  COOKIE_SECURE: bool.default(true),
  MAIL_TRANSPORT: z.enum(['dev-file', 'memory', 'disabled']),
  DEV_MAIL_DIR: z.string().default('.dev-mail'),
  WEB_DIST_DIR: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DEBUG: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  // Argon2id cost (SEC-001). Staging/production must meet the minimums below.
  ARGON2_MEMORY_KIB: intFrom(65536),
  ARGON2_TIME_COST: intFrom(3),
  ARGON2_PARALLELISM: intFrom(1),
  // Rate limits (SEC-003, SEC-004)
  RATE_LIMIT_GLOBAL_PER_MINUTE: intFrom(300),
  RATE_LIMIT_AUTH_PER_15_MIN: intFrom(30),
  RATE_LIMIT_REVEAL_PER_15_MIN: intFrom(30),
  // CSV exports (FR-052, M7 D-6): per user; each export can hold up to 5,000 rows.
  RATE_LIMIT_EXPORT_PER_15_MIN: intFrom(20),
  LOGIN_FAILURES_BEFORE_LOCK: intFrom(5),
  LOGIN_LOCK_BASE_SECONDS: intFrom(60),
  // Prefix for the shared rate-limit counters (R-023). Tests give each app its own; deployed
  // instances leave it empty so they share one count. Not allowed in staging/production.
  RATE_LIMIT_NAMESPACE: z
    .string()
    .regex(/^[a-z0-9-]{0,40}$/)
    .default(''),
  // PostgreSQL session timeouts (E-1, D8): API and worker pools differ.
  DB_STATEMENT_TIMEOUT_MS: intFrom(15_000),
  DB_LOCK_TIMEOUT_MS: intFrom(5_000),
  DB_IDLE_IN_TX_TIMEOUT_MS: intFrom(30_000),
  WORKER_DB_STATEMENT_TIMEOUT_MS: intFrom(60_000),
  WORKER_DB_LOCK_TIMEOUT_MS: intFrom(10_000),
  WORKER_DB_IDLE_IN_TX_TIMEOUT_MS: intFrom(60_000),
  // Worker (DR-039): a separate process by default; in-process only for local dev and E2E runs.
  WORKER_IN_PROCESS: bool.default(false),
  WORKER_POLL_MS: intFrom(1_000),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  // Integrations (SEC-018, DR-053 D-3). The key encrypts storefront credentials at rest.
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
  INTEGRATION_ENCRYPTION_KEY_VERSION: intFrom(1),
  /** Earlier keys still needed to decrypt, as `version:key` pairs separated by commas. */
  INTEGRATION_ENCRYPTION_PREVIOUS_KEYS: z.string().optional(),
  /** Exact origins (for example `http://localhost:8090`) the SSRF guard lets through; dev/test only. */
  INTEGRATION_DEV_ALLOWED_ORIGINS: z.string().optional(),
  /**
   * M8 fictional demo (FR-053, SEC-028, DR-058): start only on a database whose workspaces are all
   * demo workspaces; no email, no storefront calls, account and team actions refused.
   */
  DEMO_MODE: bool.default(false),
});

export interface Config {
  appEnv: AppEnv;
  strict: boolean;
  port: number;
  databaseUrl: string;
  sessionSecret: Buffer;
  appOrigins: string[];
  publicAppUrl: string;
  cookieSecure: boolean;
  mailTransport: 'dev-file' | 'memory' | 'disabled';
  devMailDir: string;
  webDistDir: string | undefined;
  logLevel: string;
  /** Express `trust proxy`: off, a hop count, or named ranges/addresses (R-7). */
  trustProxy: false | number | string[];
  argon2: { memoryCost: number; timeCost: number; parallelism: number };
  rateLimits: {
    globalPerMinute: number;
    authPer15Min: number;
    /** Contact-detail reveals per user (T-038). */
    revealPer15Min: number;
    exportPer15Min: number;
    loginFailuresBeforeLock: number;
    loginLockBaseSeconds: number;
    /** Prefix for shared counters in PostgreSQL; empty when deployed (R-023). */
    namespace: string;
  };
  session: { idleMs: number; absoluteMs: number };
  /** E-1: per-connection PostgreSQL timeouts for the API pool and the worker pool. */
  dbTimeouts: { api: DbTimeouts; worker: DbTimeouts };
  worker: { inProcess: boolean; pollMs: number; healthPort: number | undefined };
  /** M8 fictional demo (DR-058). */
  demoMode: boolean;
  integrations: {
    /** Absent: storefront integrations cannot be connected (the API says so). */
    keys: { current: number; byVersion: Map<number, Buffer> } | null;
    /** DR-053 D-3: exact origins exempt from the public-DNS/HTTPS rule. Empty outside dev/test. */
    devAllowedOrigins: string[];
  };
}

export interface DbTimeouts {
  statementMs: number;
  lockMs: number;
  idleInTransactionMs: number;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

const KNOWN_PLACEHOLDERS = [
  '<generated>',
  'changeme',
  'change-me',
  'secret',
  'password',
  'dev-secret',
];

/** DR-017: idle 12 h, absolute 7 d. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;

const NAMED_RANGES = ['loopback', 'linklocal', 'uniquelocal'];

/** An IPv4/IPv6 address, optionally with a CIDR prefix that fits the address family. */
function isAddressOrCidr(part: string): boolean {
  const [address = '', prefix, extra] = part.split('/');
  const family = isIP(address);
  if (family === 0 || extra !== undefined) return false;
  if (prefix === undefined) return true;
  if (!/^[0-9]{1,3}$/.test(prefix)) return false;
  return parseInt(prefix, 10) <= (family === 4 ? 32 : 128);
}

/**
 * R-7: `TRUST_PROXY` as Express expects it. Unset or `false` → off. A whole number → that many
 * proxy hops (`1` behind one load balancer). Otherwise a comma list of addresses, CIDR ranges or
 * the names loopback, linklocal, uniquelocal. `true` (trust every hop) lets any client choose its
 * own IP for rate limits and audit, so it is refused.
 */
export function parseTrustProxy(raw: string | undefined): false | number | string[] | null {
  const value = raw?.trim() ?? '';
  if (value === '' || value === 'false') return false;
  if (/^[0-9]{1,2}$/.test(value)) return parseInt(value, 10);
  const parts = value.split(',').map((part) => part.trim());
  const valid = parts.every((part) => NAMED_RANGES.includes(part) || isAddressOrCidr(part));
  return valid ? parts : null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`),
    );
  }
  const e = parsed.data;
  const problems: string[] = [];
  const strict = STRICT_ENVS.includes(e.APP_ENV);

  const secret = Buffer.from(e.SESSION_SECRET, 'base64url');
  if (secret.length < 32 || KNOWN_PLACEHOLDERS.includes(e.SESSION_SECRET.toLowerCase())) {
    problems.push('SESSION_SECRET: must be at least 32 random bytes encoded as base64url');
  }

  const origins = e.APP_ORIGINS.split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (url.origin !== origin) problems.push('APP_ORIGINS: entries must be bare origins');
      if (strict && url.protocol !== 'https:') problems.push('APP_ORIGINS: HTTPS required');
    } catch {
      problems.push('APP_ORIGINS: contains an invalid origin');
    }
  }

  if (strict) {
    if (!e.COOKIE_SECURE) problems.push('COOKIE_SECURE: must be true in staging/production');
    if (!e.PUBLIC_APP_URL.startsWith('https://')) {
      problems.push('PUBLIC_APP_URL: HTTPS required in staging/production');
    }
    if (e.DEBUG) problems.push('DEBUG: debug flags are not allowed in staging/production');
    if (e.RATE_LIMIT_NAMESPACE)
      problems.push(
        'RATE_LIMIT_NAMESPACE: instances must share one rate-limit count in staging/production',
      );
    if (e.LOG_LEVEL === 'debug' || e.LOG_LEVEL === 'trace') {
      problems.push('LOG_LEVEL: debug/trace not allowed in staging/production');
    }
    if (e.MAIL_TRANSPORT !== 'disabled') {
      // No email provider is approved yet (DR-018); dev transports must never run in production.
      problems.push('MAIL_TRANSPORT: development transports are not allowed in staging/production');
    }
    if (e.WORKER_IN_PROCESS) {
      problems.push('WORKER_IN_PROCESS: run the worker as its own process in staging/production');
    }
    if (e.ARGON2_MEMORY_KIB < 19456 || e.ARGON2_TIME_COST < 2) {
      problems.push('ARGON2_*: below the minimum Argon2id cost for staging/production');
    }
    if (/:\/\/[^:]+:(password|postgres|changeme)@/i.test(e.DATABASE_URL)) {
      problems.push('DATABASE_URL: uses a default password');
    }
  }
  if (e.APP_ENV === 'test' && !new URL(e.DATABASE_URL).pathname.endsWith('_test')) {
    problems.push('DATABASE_URL: test runs must use a database whose name ends with _test');
  }

  const integrations = parseIntegrationConfig(e, problems);

  const trustProxy = parseTrustProxy(e.TRUST_PROXY);
  if (trustProxy === null) {
    problems.push(
      'TRUST_PROXY: use a hop count (for example 1), or a comma list of addresses, CIDR ranges or loopback/linklocal/uniquelocal',
    );
  }

  if (problems.length > 0 || trustProxy === null) throw new ConfigError(problems);

  return {
    appEnv: e.APP_ENV,
    strict,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    sessionSecret: secret,
    appOrigins: origins,
    publicAppUrl: e.PUBLIC_APP_URL.replace(/\/$/, ''),
    cookieSecure: e.COOKIE_SECURE,
    mailTransport: e.MAIL_TRANSPORT,
    devMailDir: e.DEV_MAIL_DIR,
    webDistDir: e.WEB_DIST_DIR,
    logLevel: e.LOG_LEVEL,
    trustProxy,
    argon2: {
      memoryCost: e.ARGON2_MEMORY_KIB,
      timeCost: e.ARGON2_TIME_COST,
      parallelism: e.ARGON2_PARALLELISM,
    },
    rateLimits: {
      globalPerMinute: e.RATE_LIMIT_GLOBAL_PER_MINUTE,
      authPer15Min: e.RATE_LIMIT_AUTH_PER_15_MIN,
      revealPer15Min: e.RATE_LIMIT_REVEAL_PER_15_MIN,
      exportPer15Min: e.RATE_LIMIT_EXPORT_PER_15_MIN,
      loginFailuresBeforeLock: e.LOGIN_FAILURES_BEFORE_LOCK,
      loginLockBaseSeconds: e.LOGIN_LOCK_BASE_SECONDS,
      namespace: e.RATE_LIMIT_NAMESPACE,
    },
    session: { idleMs: SESSION_IDLE_MS, absoluteMs: SESSION_ABSOLUTE_MS },
    dbTimeouts: {
      api: {
        statementMs: e.DB_STATEMENT_TIMEOUT_MS,
        lockMs: e.DB_LOCK_TIMEOUT_MS,
        idleInTransactionMs: e.DB_IDLE_IN_TX_TIMEOUT_MS,
      },
      worker: {
        statementMs: e.WORKER_DB_STATEMENT_TIMEOUT_MS,
        lockMs: e.WORKER_DB_LOCK_TIMEOUT_MS,
        idleInTransactionMs: e.WORKER_DB_IDLE_IN_TX_TIMEOUT_MS,
      },
    },
    worker: {
      inProcess: e.WORKER_IN_PROCESS,
      pollMs: e.WORKER_POLL_MS,
      healthPort: e.WORKER_HEALTH_PORT,
    },
    demoMode: e.DEMO_MODE,
    integrations,
  };
}

function decodeKey(raw: string): Buffer | null {
  const key = Buffer.from(raw.trim(), 'base64url');
  if (key.length !== 32 || KNOWN_PLACEHOLDERS.includes(raw.trim().toLowerCase())) return null;
  return key;
}

/** Integration keys and the development-only SSRF exception (DR-053 D-3). */
function parseIntegrationConfig(
  e: z.infer<typeof EnvSchema>,
  problems: string[],
): Config['integrations'] {
  let keys: Config['integrations']['keys'] = null;
  if (e.INTEGRATION_ENCRYPTION_KEY) {
    const byVersion = new Map<number, Buffer>();
    const current = decodeKey(e.INTEGRATION_ENCRYPTION_KEY);
    if (!current) {
      problems.push('INTEGRATION_ENCRYPTION_KEY: must be 32 random bytes encoded as base64url');
    } else {
      byVersion.set(e.INTEGRATION_ENCRYPTION_KEY_VERSION, current);
    }
    for (const entry of (e.INTEGRATION_ENCRYPTION_PREVIOUS_KEYS ?? '').split(',')) {
      if (!entry.trim()) continue;
      const [version = '', raw = ''] = entry.split(':');
      const key = decodeKey(raw);
      const n = Number(version);
      if (!Number.isInteger(n) || n < 1 || !key || byVersion.has(n)) {
        problems.push(
          'INTEGRATION_ENCRYPTION_PREVIOUS_KEYS: use version:key pairs with distinct versions',
        );
        continue;
      }
      byVersion.set(n, key);
    }
    if (current) keys = { current: e.INTEGRATION_ENCRYPTION_KEY_VERSION, byVersion };
  } else if (e.INTEGRATION_ENCRYPTION_PREVIOUS_KEYS) {
    problems.push('INTEGRATION_ENCRYPTION_PREVIOUS_KEYS: set INTEGRATION_ENCRYPTION_KEY as well');
  }

  const devAllowedOrigins: string[] = [];
  const rawOrigins = e.INTEGRATION_DEV_ALLOWED_ORIGINS?.trim() ?? '';
  if (rawOrigins) {
    if (e.APP_ENV !== 'development' && e.APP_ENV !== 'test') {
      problems.push(
        'INTEGRATION_DEV_ALLOWED_ORIGINS: allowed only when APP_ENV is development or test',
      );
    } else {
      for (const origin of rawOrigins.split(',').map((value) => value.trim())) {
        try {
          const url = new URL(origin);
          if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol))
            throw new Error();
          devAllowedOrigins.push(origin);
        } catch {
          problems.push('INTEGRATION_DEV_ALLOWED_ORIGINS: entries must be bare http(s) origins');
        }
      }
    }
  }
  return { keys, devAllowedOrigins };
}
