// Creates a local `.env` from `.env.example`, filling every <generated> placeholder with a fresh
// random value and wiring the database URLs. Never overwrites an existing `.env`.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = resolve(root, '.env');
if (existsSync(target)) {
  console.log('.env already exists — left unchanged.');
  process.exit(0);
}

const secret = () => randomBytes(32).toString('base64url');
const values = {
  OB_PG_SUPERUSER_PASSWORD: secret(),
  OB_MIGRATOR_PASSWORD: secret(),
  OB_APP_PASSWORD: secret(),
  OB_READONLY_PASSWORD: secret(),
  SESSION_SECRET: secret(),
  SEED_USER_PASSWORD: `Seed-${randomBytes(9).toString('base64url')}`,
};

let text = readFileSync(resolve(root, '.env.example'), 'utf8');
for (const [key, value] of Object.entries(values)) {
  text = text.replace(new RegExp(`^${key}=<generated>$`, 'm'), `${key}=${value}`);
  text = text.replaceAll(`<${key}>`, value);
}
if (text.includes('<generated>')) throw new Error('Unfilled placeholder in .env.example');

writeFileSync(target, text, { encoding: 'utf8', flag: 'wx' });
console.log('Created .env with random local credentials (git-ignored).');
