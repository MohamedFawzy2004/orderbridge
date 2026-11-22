import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { ConfigError, loadConfig } from './config.js';
import { createDb, WORKER_DB_ROLE } from './infra/db.js';
import { createLogger } from './infra/logger.js';
import { DemoGuardError, assertDemoDatabase } from './modules/demo/index.js';
import { defaultIntegrationNet } from './modules/integrations/index.js';
import { Worker } from './worker/runtime.js';

/**
 * Worker process entry (DR-039): outbox relay, jobs and sweeps. Uses the worker DB timeouts (E-1).
 * Optional `WORKER_HEALTH_PORT` serves `/health/live` and `/health/ready` with no detail (NFR-008).
 */
const rootEnv = resolve(import.meta.dirname, '../../../.env');
if (!process.env.APP_ENV && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

let config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  throw error;
}

const logger = createLogger(config.logLevel);
const db = createDb(config.databaseUrl, {
  timeouts: config.dbTimeouts.worker,
  max: 4,
  role: WORKER_DB_ROLE,
});
// SEC-028 (DR-058): the demo worker runs only next to demo workspaces.
if (config.demoMode) {
  try {
    await assertDemoDatabase(db);
  } catch (error) {
    if (error instanceof DemoGuardError) {
      process.stderr.write(`${error.message}
`);
      await db.$disconnect();
      process.exit(1);
    }
    throw error;
  }
}
const worker = new Worker({
  db,
  logger,
  now: () => new Date(),
  workerId: `${hostname()}-${process.pid}`,
  pollMs: config.worker.pollMs,
  // Demo mode: no store settings, so no backfill is scheduled and no store is called.
  integrations: config.demoMode
    ? undefined
    : {
        keys: config.integrations.keys,
        devAllowedOrigins: config.integrations.devAllowedOrigins,
        net: defaultIntegrationNet,
      },
});
worker.start();
logger.info({ appEnv: config.appEnv }, 'worker started');

const health = config.worker.healthPort
  ? createServer((req, res) => {
      const ok = req.url === '/health/live' || (req.url === '/health/ready' && worker.isHealthy());
      const known = req.url === '/health/live' || req.url === '/health/ready';
      res.statusCode = known ? (ok ? 200 : 503) : 404;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ status: ok ? 'ok' : 'unavailable' }));
    }).listen(config.worker.healthPort)
  : null;

const shutdown = (signal: string) => {
  logger.info({ signal }, 'worker stopping');
  health?.close();
  void worker
    .stop()
    .then(() => db.$disconnect())
    .finally(() => process.exit(0));
  setTimeout(() => process.exit(1), 30_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
