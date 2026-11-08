import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createHttpServer } from './http/server.js';
import { createDb } from './infra/db.js';
import { createLogger } from './infra/logger.js';
import { createMailer } from './infra/mailer.js';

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
const db = createDb(config.databaseUrl);
const repoRoot = resolve(import.meta.dirname, '../../..');
const mailer = createMailer(config.mailTransport, resolve(repoRoot, config.devMailDir));
const app = createApp({ config, db, logger, mailer, now: () => new Date() });

const server = createHttpServer(app).listen(config.port, () => {
  logger.info({ port: config.port, appEnv: config.appEnv }, 'api listening');
});

const shutdown = (signal: string) => {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    void db.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
