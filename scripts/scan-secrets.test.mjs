// T-075: planted fixtures must be caught; ordinary config must not be. Fixtures are assembled at
// runtime so this file itself contains no secret-shaped literal.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanText } from './lib/secret-patterns.mjs';

const join = (...parts) => parts.join('');

test('detects planted secrets', () => {
  const planted = [
    join('-----BEGIN ', 'PRIVATE KEY-----'),
    join('AKIA', 'ABCDEFGHIJKLMNOP'),
    join('ghp_', 'a'.repeat(36)),
    join('postgresql://ob_app:', 'Sup3rS3cretPw', '@db:5432/orderbridge'),
    join('SESSION_SECRET=', 'Zk3'.repeat(12)),
    join('sk_live_', 'x'.repeat(24)),
  ];
  for (const line of planted)
    assert.equal(scanText(line).length, 1, `missed planted fixture of length ${line.length}`);
});

test('reports line numbers, never the value', () => {
  const findings = scanText(join('ok\n', 'API_KEY="', 'q'.repeat(30), '"'));
  assert.deepEqual(findings, [{ line: 2, id: 'secret-assignment' }]);
});

test('ignores placeholders and variable references', () => {
  const clean = [
    'SESSION_SECRET=<generated>',
    'DATABASE_URL=postgresql://ob_app:<OB_APP_PASSWORD>@127.0.0.1:55432/orderbridge_dev',
    'url: postgresql://ob_app:${OB_APP_PASSWORD}@db:5432/orderbridge_dev',
    'const PASSWORD_MIN = 12;',
    'const token = randomToken();',
  ];
  for (const line of clean) assert.deepEqual(scanText(line), [], line);
});

test('honours an explicit allow marker', () => {
  assert.deepEqual(scanText(join('AKIA', 'ABCDEFGHIJKLMNOP', ' // secret-scan: allow')), []);
});
