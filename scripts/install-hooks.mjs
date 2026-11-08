#!/usr/bin/env node
/**
 * Opt-in: installs a local git pre-commit hook that runs the secret scan (SEC-025). Run it yourself
 * with `npm run hooks:install`; nothing installs it automatically. Refuses to overwrite an existing hook.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const hooksDir = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], {
  encoding: 'utf8',
}).trim();
const target = join(hooksDir, 'pre-commit');
if (existsSync(target)) {
  console.error(
    `${target} already exists; not overwriting. Add "npm run security:secrets" to it yourself.`,
  );
  process.exit(1);
}
writeFileSync(
  target,
  '#!/bin/sh\n# Installed by npm run hooks:install (OrderBridge)\nnpm run --silent security:secrets\n',
);
chmodSync(target, 0o755);
console.log(`Installed ${target}: the secret scan now runs before each commit.`);
