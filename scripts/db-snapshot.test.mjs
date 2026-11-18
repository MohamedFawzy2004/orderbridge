// T-074 (M7 slice 10): the restore drill reports every difference and refuses unsafe targets.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertDrillTarget, compareSnapshots, snapshotSummary } from './lib/db-snapshot.mjs';

const base = () => ({
  tables: { orders: { rows: '3', md5: 'a' }, audit_events: { rows: '7', md5: 'b' } },
  minorSums: { 'orders.total_minor': '150000' },
  constraints: ['orders:orders_pkey:p:x'],
  triggers: ['audit_events:audit_events_append_only:O:y'],
  functions: ['ob_purge(): definer:z'],
  indexes: ['orders_pkey:i'],
  migrations: ['m1:abc:true:true'],
  tableGrants: ['orders:ob_app:SELECT'],
  routineGrants: ['ob_purge:ob_worker:EXECUTE'],
  schemaGrants: ['ob_app:USAGE'],
});

test('identical snapshots match', () => {
  assert.deepEqual(compareSnapshots(base(), base()), []);
  assert.deepEqual(snapshotSummary(base()), {
    tables: 2,
    rows: 10,
    minorColumns: 1,
    constraints: 1,
    triggers: 1,
    functions: 1,
    indexes: 1,
    migrations: 1,
    tableGrants: 1,
    routineGrants: 1,
    schemaGrants: 1,
  });
});

test('reports each kind of difference', () => {
  const cases = [
    [(s) => (s.tables.orders.rows = '2'), /orders: 3 rows in source, 2 restored/],
    [(s) => (s.tables.orders.md5 = 'changed'), /orders: content checksum differs/],
    [(s) => delete s.tables.audit_events, /audit_events: missing after restore/],
    [(s) => (s.minorSums['orders.total_minor'] = '149999'), /sum of orders.total_minor differs/],
    [(s) => (s.triggers = []), /triggers: missing after restore: audit_events/],
    [
      (s) => (s.tableGrants = ['orders:ob_app:SELECT', 'orders:ob_app:DELETE']),
      /tableGrants: not in source/,
    ],
    [(s) => (s.migrations = ['m1:abc:true:false']), /migrations: missing after restore: m1/],
    [(s) => (s.functions = ['ob_purge(): invoker:z']), /functions: missing after restore/],
  ];
  for (const [mutate, expected] of cases) {
    const restored = base();
    mutate(restored);
    const diffs = compareSnapshots(base(), restored);
    assert.ok(
      diffs.some((d) => expected.test(d)),
      `${expected} not reported: ${diffs.join('; ')}`,
    );
  }
});

test('restores only into a new *_restore_drill database', () => {
  assert.doesNotThrow(() => assertDrillTarget('orderbridge_restore_drill', ['orderbridge_dev']));
  for (const bad of [
    'orderbridge_dev',
    'orderbridge_test',
    'postgres',
    'x; DROP DATABASE y_restore_drill',
    'Orderbridge_restore_drill',
  ]) {
    assert.throws(() => assertDrillTarget(bad, []), /restore target/);
  }
  assert.throws(
    () => assertDrillTarget('orderbridge_restore_drill', ['orderbridge_restore_drill']),
    /already exists/,
  );
});
