/**
 * R-057 / DR-056: the dependency audit gate with a reviewed, expiring allow-list.
 *
 * - An advisory of high or critical severity that reaches the production install
 *   (`npm audit --omit=dev`) always fails; the allow-list cannot cover it.
 * - An advisory of high or critical severity in the full install (build and test tooling) fails
 *   unless the allow-list names its GHSA id and package and the entry has not expired.
 * - An allow-list entry that no longer matches anything is reported, so it gets removed.
 */

export const BLOCKING = new Set(['high', 'critical']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Root advisories of an `npm audit --json` report: one per GHSA id. */
export function advisories(report) {
  if (!report || typeof report !== 'object' || report.error || !report.vulnerabilities) {
    throw new Error('npm audit did not return a report (offline or registry error).');
  }
  const found = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities)) {
    for (const via of vulnerability.via ?? []) {
      if (typeof via !== 'object' || via === null) continue;
      const id = String(via.url ?? '')
        .split('/')
        .pop();
      if (!id) continue;
      found.set(id, { id, package: via.name, severity: via.severity, title: via.title ?? '' });
    }
  }
  return [...found.values()];
}

export function validateAllowlist(entries) {
  const problems = [];
  if (!Array.isArray(entries)) return ['The allow-list must be a JSON array.'];
  for (const [index, entry] of entries.entries()) {
    const where = `allow-list entry ${index + 1}`;
    for (const field of ['id', 'package', 'reason', 'reviewedBy', 'reviewedOn', 'expires']) {
      if (typeof entry?.[field] !== 'string' || entry[field].trim() === '') {
        problems.push(`${where}: "${field}" is required.`);
      }
    }
    for (const field of ['reviewedOn', 'expires']) {
      if (typeof entry?.[field] === 'string' && !DATE.test(entry[field])) {
        problems.push(`${where}: "${field}" must be YYYY-MM-DD.`);
      }
    }
  }
  return problems;
}

/** `today` is YYYY-MM-DD (UTC). Returns { failures, notes }; the gate fails when failures exist. */
export function evaluate({ full, production, allowlist, today }) {
  const failures = validateAllowlist(allowlist);
  const notes = [];
  if (failures.length > 0) return { failures, notes };

  for (const advisory of advisories(production)) {
    if (BLOCKING.has(advisory.severity)) {
      failures.push(
        `${advisory.id} (${advisory.package}, ${advisory.severity}) reaches the production install; it cannot be allow-listed.`,
      );
    }
  }

  const used = new Set();
  for (const advisory of advisories(full)) {
    if (!BLOCKING.has(advisory.severity)) continue;
    const entry = allowlist.find(
      (row) => row.id === advisory.id && row.package === advisory.package,
    );
    if (!entry) {
      failures.push(
        `${advisory.id} (${advisory.package}, ${advisory.severity}) is not on the reviewed allow-list.`,
      );
      continue;
    }
    used.add(entry);
    if (entry.expires < today) {
      failures.push(
        `${advisory.id} (${advisory.package}): the allow-list entry expired on ${entry.expires}; review it again.`,
      );
    } else {
      notes.push(
        `${advisory.id} (${advisory.package}, ${advisory.severity}) allowed until ${entry.expires}: ${entry.reason}`,
      );
    }
  }
  for (const entry of allowlist) {
    if (!used.has(entry)) {
      notes.push(`Allow-list entry ${entry.id} (${entry.package}) matches nothing; remove it.`);
    }
  }
  return { failures, notes };
}
