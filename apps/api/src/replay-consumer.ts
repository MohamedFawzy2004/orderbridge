import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ConfigError, loadConfig } from './config.js';
import { createDb, WORKER_DB_ROLE } from './infra/db.js';
import { CONSUMER_NAMES, replayMissedDeliveries } from './worker/runtime.js';

/**
 * One-off operator command (R-033, M7): `npm run worker:replay -w apps/api -- <consumer>`.
 * Queues the events a consumer never handled (see `replayMissedDeliveries`); the running worker
 * delivers them. Run it once before a real pilot for `cod.refund_proposals`, so refund decisions
 * recorded before that consumer existed get their DRAFT adjustment proposal. Safe to repeat.
 */
const rootEnv = resolve(import.meta.dirname, '../../../.env');
if (!process.env.APP_ENV && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const consumer = process.argv[2] ?? '';
if (!CONSUMER_NAMES.includes(consumer)) {
  process.stderr.write(`Usage: worker:replay <consumer>. Known: ${CONSUMER_NAMES.join(', ')}\n`);
  process.exit(2);
}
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
const db = createDb(config.databaseUrl, {
  timeouts: config.dbTimeouts.worker,
  max: 1,
  role: WORKER_DB_ROLE,
});
try {
  const queued = await replayMissedDeliveries(db, consumer, new Date());
  process.stdout.write(`${consumer}: ${queued} event(s) queued for delivery\n`);
} finally {
  await db.$disconnect();
}
