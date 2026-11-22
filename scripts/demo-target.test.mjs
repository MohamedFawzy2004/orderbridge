import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activeConnectionsSql,
  assertDemoTarget,
  assertServeTarget,
  completeDemoEnv,
  formatDemoEnv,
  parseDemoEnv,
  recreateSql,
  withDatabase,
} from './lib/demo-target.mjs';

test('the demo reset refuses every database that is not *_demo (T-072, SEC-028)', () => {
  for (const name of [
    'orderbridge_dev',
    'orderbridge_test',
    'orderbridge',
    'postgres',
    'orderbridge_demo; DROP DATABASE orderbridge_dev',
    'orderbridge_demo_dev',
    'Orderbridge_demo',
    '_demo',
    '',
    undefined,
  ]) {
    assert.throws(
      () => assertDemoTarget(name),
      /only touches a database named \*_demo/,
      String(name),
    );
    assert.throws(() => recreateSql(name));
  }
  assert.doesNotThrow(() => assertDemoTarget('orderbridge_demo'));
});

test('the recreate SQL names only the demo database', () => {
  const sql = recreateSql('orderbridge_demo');
  assert.match(sql, /^DROP DATABASE IF EXISTS orderbridge_demo WITH \(FORCE\);/);
  assert.equal(
    sql.match(/orderbridge_\w+/g).every((n) => n === 'orderbridge_demo'),
    true,
  );
});

test('withDatabase swaps only the database name', () => {
  const url = withDatabase(
    'postgresql://ob_app:x@127.0.0.1:55432/orderbridge_dev?schema=public',
    'orderbridge_demo',
  );
  const u = new URL(url);
  assert.equal(u.pathname, '/orderbridge_demo');
  assert.equal(u.username, 'ob_app');
  assert.equal(u.search, '?schema=public');
  assert.throws(() => withDatabase(url, 'orderbridge_dev'));
});

test('the busy check names only the demo database', () => {
  assert.equal(
    activeConnectionsSql('orderbridge_demo'),
    "SELECT count(*) FROM pg_stat_activity WHERE datname = 'orderbridge_demo' AND pid <> pg_backend_pid();",
  );
  assert.throws(() => activeConnectionsSql("x_demo' OR 1=1 --"));
  assert.throws(() => activeConnectionsSql('orderbridge_dev'));
});

test('demo secrets are generated once and kept on the next reset', () => {
  let calls = 0;
  const random = (n) => {
    calls += 1;
    return Buffer.alloc(n, calls);
  };
  const first = completeDemoEnv({}, random);
  assert.equal(calls, 3);
  assert.ok(Buffer.from(first.SESSION_SECRET, 'base64url').length >= 32);
  assert.equal(Buffer.from(first.INTEGRATION_ENCRYPTION_KEY, 'base64url').length, 32);
  assert.ok(first.DEMO_USER_PASSWORD.length >= 12);
  const reread = parseDemoEnv(`${formatDemoEnv(first)}OTHER=ignored\nDATABASE_URL=postgres://x\n`);
  assert.deepEqual(reread, first);
  assert.deepEqual(completeDemoEnv(reread, random), first);
  assert.equal(calls, 3);
});

test('demo:start serves the demo or a restore-drill copy of it, nothing else (Journey E)', () => {
  for (const name of ['orderbridge_demo', 'orderbridge_demo_restore_drill']) {
    assert.doesNotThrow(() => assertServeTarget(name), name);
  }
  for (const name of [
    'orderbridge_dev',
    'orderbridge_test',
    'orderbridge',
    'postgres',
    'orderbridge_restore_drill; DROP DATABASE orderbridge_dev',
    'Orderbridge_restore_drill',
    '_restore_drill',
    '',
    undefined,
  ]) {
    assert.throws(() => assertServeTarget(name), /only serves a database named/, String(name));
  }
  const url = 'postgresql://u:p@localhost:55432/orderbridge_dev';
  // The reset's URL helper still refuses a drill copy; only the serve check accepts it.
  assert.throws(() => withDatabase(url, 'orderbridge_demo_restore_drill'), /\*_demo/);
  assert.match(
    withDatabase(url, 'orderbridge_demo_restore_drill', assertServeTarget),
    /\/orderbridge_demo_restore_drill$/,
  );
});
