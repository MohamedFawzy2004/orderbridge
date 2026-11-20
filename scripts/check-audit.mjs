#!/usr/bin/env node
/**
 * R-057 / DR-056 / SEC-027: `npm audit` gate with a reviewed allow-list
 * (docs/dependencies/audit-allowlist.json). See scripts/lib/audit-gate.mjs for the rules.
 *
 *   npm run security:audit
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { evaluate } from './lib/audit-gate.mjs';

function audit(flags) {
  // A fixed command string (no user input); a shell is needed to start npm.cmd on Windows.
  const result = spawnSync(`npm audit --json${flags}`, {
    encoding: 'utf8',
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    return JSON.parse(result.stdout);
  } catch {
    console.error(result.stderr || 'npm audit printed no JSON.');
    process.exit(1);
  }
}

const allowlist = JSON.parse(
  readFileSync(
    process.env.AUDIT_ALLOWLIST_FILE ?? 'docs/dependencies/audit-allowlist.json',
    'utf8',
  ),
);
const today = new Date().toISOString().slice(0, 10);
let outcome;
try {
  outcome = evaluate({
    full: audit(''),
    production: audit(' --omit=dev'),
    allowlist,
    today,
  });
} catch (error) {
  console.error(`Audit gate: ${error.message}`);
  process.exit(1);
}
for (const note of outcome.notes) console.log(`note: ${note}`);
if (outcome.failures.length > 0) {
  for (const failure of outcome.failures) console.error(`FAIL: ${failure}`);
  process.exit(1);
}
console.log('Audit gate: no unreviewed high or critical advisory; production install clean.');
