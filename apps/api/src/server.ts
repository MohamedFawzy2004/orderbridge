import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createHttpServer } from './http/server.js';
import { BackgroundTasks } from './infra/background.js';
import { createDb, WORKER_DB_ROLE } from './infra/db.js';
import { createLogger } from './infra/logger.js';
import { createMailer } from './infra/mailer.js';
import { DemoGuardError, DemoLogMailer, assertDemoDatabase } from './modules/demo/index.js';
import { defaultIntegrationNet } from './modules/integrations/index.js';
import { Worker } from './worker/runtime.js';

// Local development reads the repository `.env`; deployed environments inject variables directly.
const rootEnv = resolve(import.meta.dirname, '../../../.env');
if (!process.env.APP_ENV && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

let config;
try {
  config = loadConfig();
} catch (error) {
  // SEC-024: refuse to start; print which settings are wrong, never their values or a stack trace.
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  throw error;
}

const logger = createLogger(config.logLevel);
const db = createDb(config.databaseUrl, { timeouts: config.dbTimeouts.api });
const repoRoot = resolve(import.meta.dirname, '../../..');
// SEC-028 (DR-058): the demo starts only on a database whose workspaces are all demo workspaces.
if (config.demoMode) await refuseUnlessDemoDatabase();
const mailer = config.demoMode
  ? new DemoLogMailer(logger)
  : createMailer(config.mailTransport, resolve(repoRoot, config.devMailDir));
const background = new BackgroundTasks(logger);
const app = createApp({ config, db, logger, mailer, background, now: () => new Date() });

// Local development and E2E only (refused in staging/production by config): one process runs both.
const worker = config.worker.inProcess
  ? new Worker({
      db: createDb(config.databaseUrl, {
        timeouts: config.dbTimeouts.worker,
        max: 4,
        role: WORKER_DB_ROLE,
      }),
      logger,
      now: () => new Date(),
      workerId: `in-process-${process.pid}`,
      pollMs: config.worker.pollMs,
      // Demo mode: no store settings, so the worker schedules no backfill and calls no store.
      integrations: config.demoMode
        ? undefined
        : {
            keys: config.integrations.keys,
            devAllowedOrigins: config.integrations.devAllowedOrigins,
            net: defaultIntegrationNet,
          },
    })
  : null;
worker?.start();

async function refuseUnlessDemoDatabase(): Promise<void> {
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

const server = createHttpServer(app).listen(config.port, () => {
  logger.info({ port: config.port, appEnv: config.appEnv }, 'api listening');
});

const shutdown = (signal: string) => {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    // Finish queued emails and audit writes before closing the database pool.
    void (worker?.stop() ?? Promise.resolve())
      .then(() => background.drain())
      .then(() => db.$disconnect())
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
