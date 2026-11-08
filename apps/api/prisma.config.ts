import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// Migrations always run as ob_migrator (docs/06 §2); the API never holds DDL rights.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: '../../prisma/schema.prisma',
  migrations: { path: '../../prisma/migrations' },
  datasource: {
    url: process.env.MIGRATOR_DATABASE_URL ?? '',
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
