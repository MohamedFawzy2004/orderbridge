import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advisories, evaluate } from './lib/audit-gate.mjs';

const report = (...vias) => ({
  vulnerabilities: Object.fromEntries(
    vias.map((via, index) => [
      `pkg${index}`,
      { name: `pkg${index}`, via: [via, 'some-dependency'] },
    ]),
  ),
});
const adv = (id, name, severity) => ({
  url: `https://github.com/advisories/${id}`,
  name,
  severity,
  title: 'Fictional advisory',
});
const clean = { vulnerabilities: {} };
const entry = (id, pkg, expires = '2026-12-18') => ({
  id,
  package: pkg,
  reason: 'Tooling only',
  reviewedBy: 'Owner',
  reviewedOn: '2026-11-18',
  expires,
});
const today = '2026-11-18';

test('collects one root advisory per GHSA id (T-077)', () => {
  const full = report(adv('GHSA-a', 'picomatch', 'high'), adv('GHSA-a', 'picomatch', 'high'));
  assert.deepEqual(
    advisories(full).map((row) => row.id),
    ['GHSA-a'],
  );
});

test('a high dev advisory without an entry fails; with a current entry it passes (T-077)', () => {
  const full = report(adv('GHSA-a', 'picomatch', 'high'));
  assert.equal(evaluate({ full, production: clean, allowlist: [], today }).failures.length, 1);
  const ok = evaluate({
    full,
    production: clean,
    allowlist: [entry('GHSA-a', 'picomatch')],
    today,
  });
  assert.deepEqual(ok.failures, []);
});

test('an expired entry fails; the expiry day itself still passes (T-077)', () => {
  const full = report(adv('GHSA-a', 'picomatch', 'high'));
  const on = evaluate({
    full,
    production: clean,
    allowlist: [entry('GHSA-a', 'picomatch', today)],
    today,
  });
  assert.deepEqual(on.failures, []);
  const after = evaluate({
    full,
    production: clean,
    allowlist: [entry('GHSA-a', 'picomatch', '2026-11-17')],
    today,
  });
  assert.match(after.failures[0], /expired/);
});

test('the entry must name the same package (T-077)', () => {
  const full = report(adv('GHSA-a', 'picomatch', 'critical'));
  const out = evaluate({
    full,
    production: clean,
    allowlist: [entry('GHSA-a', 'minimatch')],
    today,
  });
  assert.match(out.failures[0], /not on the reviewed allow-list/);
});

test('a production advisory fails even when allow-listed (T-077)', () => {
  const full = report(adv('GHSA-a', 'picomatch', 'high'));
  const out = evaluate({
    full,
    production: full,
    allowlist: [entry('GHSA-a', 'picomatch')],
    today,
  });
  assert.match(out.failures[0], /production install/);
});

test('moderate advisories do not block; unused entries are reported (T-077)', () => {
  const full = report(adv('GHSA-m', 'minimatch', 'moderate'));
  const out = evaluate({
    full,
    production: clean,
    allowlist: [entry('GHSA-a', 'picomatch')],
    today,
  });
  assert.deepEqual(out.failures, []);
  assert.match(out.notes[0], /matches nothing/);
});

test('a malformed entry or a failed audit run fails (T-077)', () => {
  const bad = evaluate({
    full: clean,
    production: clean,
    allowlist: [{ id: 'GHSA-a', package: 'picomatch', expires: '18/12/2026' }],
    today,
  });
  assert.ok(bad.failures.length >= 3);
  assert.throws(() => advisories({ error: { code: 'ENOTFOUND' } }), /did not return a report/);
});
