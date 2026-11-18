// What a restore drill compares (M7 slice 10, T-074). The snapshot holds only counts, sums of
// `*_minor` columns, md5 hashes and object names: no data values leave the database.
// Two normalizations, both found in the first drill (2026-11-18): PostgreSQL re-parses CHECK
// expressions on restore and drops redundant parentheses around AND chains, so constraint
// definitions are compared without parentheses and whitespace (names, types, columns, operators
// and literals must still match); and an explicit owner-only ACL equals the default ACL, so
// grants are compared as effective rights (acldefault when the ACL is NULL).
import { spawn } from 'node:child_process';

/** One read-only statement; psql prints a single JSON document. */
export const SNAPSHOT_SQL = String.raw`
WITH tabs AS (
  SELECT c.relname AS t FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
), per_table AS (
  SELECT t,
    (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', t), false, true, '')))[1]::text AS row_count,
    (xpath('/row/c/text()', query_to_xml(format(
      'SELECT md5(coalesce(string_agg(x::text, chr(10) ORDER BY x::text), '''')) AS c FROM public.%I x', t),
      false, true, '')))[1]::text AS content_md5
  FROM tabs
), minor AS (
  SELECT table_name || '.' || column_name AS k,
    (xpath('/row/c/text()', query_to_xml(format(
      'SELECT coalesce(sum(%I), 0)::text AS c FROM public.%I', column_name, table_name),
      false, true, '')))[1]::text AS v
  FROM information_schema.columns
  WHERE table_schema = 'public' AND column_name LIKE '%\_minor'
    AND data_type IN ('bigint', 'integer', 'numeric', 'smallint')
)
SELECT json_build_object(
  'tables', (SELECT json_object_agg(t, json_build_object('rows', row_count, 'md5', content_md5)) FROM per_table),
  'minorSums', (SELECT coalesce(json_object_agg(k, v), '{}'::json) FROM minor),
  'constraints', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT conrelid::regclass::text || ':' || conname || ':' || contype::text || ':'
             || md5(regexp_replace(pg_get_constraintdef(oid), '[()[:space:]]', '', 'g')) AS x
        FROM pg_constraint WHERE connamespace = 'public'::regnamespace) s),
  'triggers', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT tgrelid::regclass::text || ':' || tgname || ':' || tgenabled::text || ':' || md5(pg_get_triggerdef(t.oid)) AS x
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal) s),
  'functions', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):'
             || CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END || ':' || md5(p.prosrc) AS x
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace) s),
  'indexes', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT indexname || ':' || md5(indexdef) AS x FROM pg_indexes WHERE schemaname = 'public') s),
  'migrations', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT migration_name || ':' || checksum || ':' || (finished_at IS NOT NULL)::text
             || ':' || (rolled_back_at IS NULL)::text AS x FROM public._prisma_migrations) s),
  'tableGrants', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT c.relname || ':' || a.grantee::regrole::text || ':' || a.privilege_type AS x
        FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
       WHERE c.relnamespace = 'public'::regnamespace AND a.grantee <> 0) s),
  'routineGrants', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT p.proname || ':' || a.grantee::regrole::text || ':' || a.privilege_type AS x
        FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
       WHERE p.pronamespace = 'public'::regnamespace AND a.grantee <> 0) s),
  'schemaGrants', (SELECT coalesce(json_agg(x ORDER BY x), '[]') FROM (
      SELECT a.grantee::regrole::text || ':' || a.privilege_type AS x
        FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a WHERE n.nspname = 'public' AND a.grantee <> 0) s)
);`;

const LISTS = [
  'constraints',
  'triggers',
  'functions',
  'indexes',
  'migrations',
  'tableGrants',
  'routineGrants',
  'schemaGrants',
];

/** Differences between a source and a restored snapshot; an empty array means they match. */
export function compareSnapshots(source, restored) {
  const diffs = [];
  const tables = new Set([
    ...Object.keys(source.tables ?? {}),
    ...Object.keys(restored.tables ?? {}),
  ]);
  for (const t of [...tables].sort()) {
    const a = source.tables?.[t];
    const b = restored.tables?.[t];
    if (!a || !b) diffs.push(`table ${t}: ${a ? 'missing after restore' : 'not in source'}`);
    else {
      if (a.rows !== b.rows) diffs.push(`table ${t}: ${a.rows} rows in source, ${b.rows} restored`);
      if (a.md5 !== b.md5) diffs.push(`table ${t}: content checksum differs`);
    }
  }
  const sums = new Set([
    ...Object.keys(source.minorSums ?? {}),
    ...Object.keys(restored.minorSums ?? {}),
  ]);
  for (const k of [...sums].sort()) {
    if (source.minorSums?.[k] !== restored.minorSums?.[k]) diffs.push(`sum of ${k} differs`);
  }
  for (const list of LISTS) {
    const a = new Set(source[list] ?? []);
    const b = new Set(restored[list] ?? []);
    for (const x of a)
      if (!b.has(x)) diffs.push(`${list}: missing after restore: ${x.split(':')[0]}`);
    for (const x of b) if (!a.has(x)) diffs.push(`${list}: not in source: ${x.split(':')[0]}`);
  }
  return diffs;
}

/** Counts for the report: how much the comparison covered (no data values). */
export function snapshotSummary(s) {
  const tables = Object.values(s.tables ?? {});
  return {
    tables: tables.length,
    rows: tables.reduce((n, t) => n + Number(t.rows), 0),
    minorColumns: Object.keys(s.minorSums ?? {}).length,
    ...Object.fromEntries(LISTS.map((l) => [l, (s[l] ?? []).length])),
  };
}

/** Only a fresh drill database may be created, restored into and dropped. */
export function assertDrillTarget(name, existing) {
  if (!/^[a-z][a-z0-9_]{0,40}_restore_drill$/.test(name)) {
    throw new Error(`restore target must be a new database named *_restore_drill (got "${name}")`);
  }
  if (existing.includes(name)) {
    throw new Error(
      `database ${name} already exists; a drill never restores into an existing database`,
    );
  }
}

/** Runs a program, feeding `input` (string or stream) to stdin; resolves with stdout. */
export function run(cmd, args, { input, stdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'pipe' });
    const out = [];
    let err = '';
    if (stdout) child.stdout.pipe(stdout);
    else child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else
        reject(
          new Error(
            `${cmd} ${args.slice(0, 3).join(' ')} exited ${code}: ${err.trim().slice(0, 400)}`,
          ),
        );
    });
    if (typeof input === 'string') child.stdin.end(input);
    else if (input) input.pipe(child.stdin);
    else child.stdin.end();
  });
}

/** psql inside the database container, as the superuser (local, fictional data only). */
export const psql = (container, db, sql) =>
  run(
    'docker',
    [
      'exec',
      '-i',
      container,
      'psql',
      '-U',
      'postgres',
      '-d',
      db,
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-q',
    ],
    {
      input: sql,
    },
  );

export async function takeSnapshot(container, db) {
  return JSON.parse((await psql(container, db, SNAPSHOT_SQL)).trim());
}
