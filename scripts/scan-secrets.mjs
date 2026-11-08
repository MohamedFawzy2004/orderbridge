#!/usr/bin/env node
/**
 * Scans every tracked or new (not git-ignored) text file for likely secrets (SEC-025, T-075).
 * Prints file:line and the rule id only — never the matched value. Exit 1 on any finding.
 *
 *   npm run security:secrets
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { scanText } from './lib/secret-patterns.mjs';

const SKIP = [
  /^package-lock\.json$/,
  /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|zip)$/i,
  /^scripts\/lib\/secret-patterns\.mjs$/,
];
const MAX_BYTES = 2 * 1024 * 1024;

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean)
  .filter((file) => !SKIP.some((re) => re.test(file)));

let findings = 0;
for (const file of files) {
  let text;
  try {
    if (statSync(file).size > MAX_BYTES) continue;
    text = readFileSync(file, 'utf8');
  } catch {
    continue; // deleted in the working tree
  }
  if (text.includes('\0')) continue; // binary
  for (const finding of scanText(text)) {
    findings += 1;
    console.error(`${file}:${finding.line}  possible secret (${finding.id})`);
  }
}

if (findings > 0) {
  console.error(
    `\n${findings} possible secret(s). Remove them, or mark a false positive with "secret-scan: allow" on that line.`,
  );
  process.exit(1);
}
console.log(`Secret scan: ${files.length} files, no findings.`);
