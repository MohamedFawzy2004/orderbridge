#!/usr/bin/env node
// Starts the fictional demo (M8: FR-053, SEC-028, DR-058) from the built app on the *_demo
// database: DEMO_MODE on, the worker in the same process, the web app on the same origin.
//   npm run build && npm run demo:reset && npm run demo:start [-- --port 4173] [-- --name <db>]
// --name may also be a *_restore_drill copy of the demo (restored with db:restore-drill --keep).
// The API refuses to start unless every workspace in that database is a demo workspace.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { assertServeTarget, parseDemoEnv, withDatabase } from './lib/demo-target.mjs';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  options: {
    name: { type: 'string', default: 'orderbridge_demo' },
    port: { type: 'string', default: '4173' },
  },
});
assertServeTarget(values.name);

// Only the database location is taken from the repository .env; nothing else of it reaches the demo.
const rootEnv = resolve(root, '.env');
const databaseUrl =
  process.env.DATABASE_URL ??
  (existsSync(rootEnv) ? parseEnv(readFileSync(rootEnv, 'utf8')).DATABASE_URL : undefined);
const serverJs = resolve(root, 'apps/api/dist/server.js');
const webIndex = resolve(root, 'apps/web/dist/index.html');
const demoEnvFile = resolve(root, '.demo/demo.env');
if (!existsSync(serverJs) || !existsSync(webIndex)) {
  console.error('Build output missing. Run `npm run build` first.');
  process.exit(2);
}
if (!existsSync(demoEnvFile) || !databaseUrl) {
  console.error('No demo database yet. Run `npm run demo:reset` first.');
  process.exit(2);
}
const demoEnv = parseDemoEnv(readFileSync(demoEnvFile, 'utf8'));
const origin = `http://localhost:${values.port}`;
// The server runs in this process (one process to stop; on Windows a killed launcher would
// otherwise leave its child running).
Object.assign(process.env, {
  NODE_ENV: 'production',
  APP_ENV: 'development',
  DEMO_MODE: 'true',
  PORT: values.port,
  DATABASE_URL: withDatabase(databaseUrl, values.name, assertServeTarget),
  SESSION_SECRET: demoEnv.SESSION_SECRET,
  INTEGRATION_ENCRYPTION_KEY: demoEnv.INTEGRATION_ENCRYPTION_KEY,
  APP_ORIGINS: origin,
  PUBLIC_APP_URL: origin,
  COOKIE_SECURE: 'false',
  MAIL_TRANSPORT: 'disabled',
  WEB_DIST_DIR: resolve(root, 'apps/web/dist'),
  WORKER_IN_PROCESS: 'true',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
});
console.log(
  `Fictional demo: ${origin} (accounts: owner|ops|support|finance|viewer@demo.orderbridge.test)`,
);
await import(pathToFileURL(serverJs).href);
