#!/usr/bin/env node
/**
 * T-077 / SEC-027: every direct dependency (name + exact version) in every workspace package.json
 * must have a row in docs/dependencies/DEPENDENCY_REVIEW.md, and versions must be exact pins.
 *
 *   npm run security:deps-reviewed
 */
import { readFileSync } from 'node:fs';

const MANIFESTS = {
  root: 'package.json',
  contracts: 'packages/contracts/package.json',
  api: 'apps/api/package.json',
  web: 'apps/web/package.json',
};
const review = readFileSync(
  process.env.DEPS_REVIEW_FILE ?? 'docs/dependencies/DEPENDENCY_REVIEW.md',
  'utf8',
);
const rows = new Set(
  review
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.startsWith('| ') && !line.startsWith('| Workspace') && !line.startsWith('|---'),
    )
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .map(([, workspace, kind, name, version]) => `${workspace}|${kind}|${name}|${version}`),
);

const problems = [];
let checked = 0;
for (const [workspace, file] of Object.entries(MANIFESTS)) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  for (const [field, kind] of [
    ['dependencies', 'runtime'],
    ['devDependencies', 'dev'],
  ]) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      if (name.startsWith('@orderbridge/')) continue;
      checked += 1;
      if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version))
        problems.push(`${file}: ${name}@${version} is not an exact version`);
      if (!rows.has(`${workspace}|${kind}|${name}|${version}`))
        problems.push(`${file}: ${name}@${version} (${kind}) has no review row`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error(
    `\nAdd or update rows in docs/dependencies/DEPENDENCY_REVIEW.md (${problems.length} problem(s)).`,
  );
  process.exit(1);
}
console.log(`Dependency review: ${checked} direct dependencies, all pinned and reviewed.`);
