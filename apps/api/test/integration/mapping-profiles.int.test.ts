import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEMPLATE_MAPPING, smallCsv } from '../fixtures/orders.js';
import {
  ORIGIN,
  makeApp,
  signedInUser,
  testDb,
  withAppRole,
  withMigrator,
  workspaceWithRoles,
  type Client,
} from './harness.js';

/** DR-034: saved, versioned, append-only CSV mapping profiles (docs/07 §3.3, SCR-09). */

const profiles = (ws: string) => `/api/v1/workspaces/${ws}/mapping-profiles`;
const imports = (ws: string) => `/api/v1/workspaces/${ws}/imports`;

const CONFIG = { delimiter: ',', dateFormat: 'ISO', mapping: TEMPLATE_MAPPING } as const;

function save(
  client: Client,
  ws: string,
  name: string,
  config: object = CONFIG,
  key = randomUUID(),
) {
  return client.post(profiles(ws), { kind: 'ORDERS', name, config }, { 'Idempotency-Key': key });
}

async function upload(client: Client, ws: string) {
  const res = await client.agent
    .post(`${imports(ws)}?fileName=orders.csv`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(smallCsv(`MP${randomUUID().slice(0, 4)}`, 2), 'utf8'));
  if (res.status !== 201) throw new Error(`upload ${res.status} ${res.text}`);
  return res.body.data as { id: string; version: number };
}

describe('mapping profiles: versions (DR-034)', () => {
  it('saving the same name twice creates version 2; the list shows the latest version only', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'mp-owner');
    const ws = await owner.createWorkspace();

    const first = await save(owner, ws, 'Store export');
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ name: 'Store export', version: 1, config: CONFIG });

    const changed = { ...CONFIG, dateFormat: 'DMY' };
    const second = await save(owner, ws, 'Store export', changed);
    expect(second.status).toBe(201);
    expect(second.body.data).toMatchObject({ version: 2, config: changed });
    await save(owner, ws, 'Another shop');

    const list = await owner.get(profiles(ws));
    expect(list.status).toBe(200);
    expect(
      list.body.data.map((p: { name: string; version: number }) => [p.name, p.version]),
    ).toEqual([
      ['Another shop', 1],
      ['Store export', 2],
    ]);
    // Version 1 is unchanged.
    const v1 = await testDb().mappingProfile.findUniqueOrThrow({
      where: { id: first.body.data.id },
    });
    expect(v1.configJson).toEqual(CONFIG);

    const audit = await testDb().auditEvent.findMany({
      where: { workspaceId: ws, action: 'mapping_profile.created' },
    });
    expect(audit).toHaveLength(3);
  });

  it('concurrent saves of one name get distinct, gap-free versions', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'mp-race');
    const ws = await owner.createWorkspace();
    const results = await Promise.all(Array.from({ length: 5 }, () => save(owner, ws, 'Race')));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const versions = results.map((r) => r.body.data.version as number).sort((a, b) => a - b);
    expect(versions).toEqual([1, 2, 3, 4, 5]);
  });

  it('replaying the Idempotency-Key returns the same version and creates nothing new', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'mp-idem');
    const ws = await owner.createWorkspace();
    const key = randomUUID();
    const a = await save(owner, ws, 'Replay', CONFIG, key);
    const b = await save(owner, ws, 'Replay', CONFIG, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await testDb().mappingProfile.count({ where: { workspaceId: ws } })).toBe(1);
  });

  it('rejects a profile without the required columns, unknown fields and control characters in the name', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'mp-val');
    const ws = await owner.createWorkspace();
    const { codAmountDue: _omit, ...partial } = TEMPLATE_MAPPING;
    const missing = await save(owner, ws, 'Partial', { ...CONFIG, mapping: partial });
    expect(missing.status).toBe(422);
    expect(missing.body.errors).toContainEqual(
      expect.objectContaining({ pointer: '/config/mapping/codAmountDue', code: 'REQUIRED' }),
    );
    expect((await save(owner, ws, 'Extra', { ...CONFIG, encoding: 'utf-8' })).status).toBe(422);
    expect((await save(owner, ws, 'Bad\nname')).status).toBe(422);
    expect((await save(owner, ws, '   ')).status).toBe(422);
    expect((await save(owner, ws, 'x'.repeat(81))).status).toBe(422);
    expect(await testDb().mappingProfile.count({ where: { workspaceId: ws } })).toBe(0);
  });
});

describe('mapping profiles: database invariants', () => {
  it('a saved version cannot be changed: ob_app has no UPDATE/DELETE grant and a trigger blocks even the owner role', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'mp-db');
    const ws = await owner.createWorkspace();
    const saved = await save(owner, ws, 'Locked');
    const id = saved.body.data.id as string;
    await withAppRole(async (client) => {
      await expect(
        client.query(`UPDATE mapping_profiles SET name = 'Changed' WHERE id = $1`, [id]),
      ).rejects.toThrow();
      await expect(
        client.query(`DELETE FROM mapping_profiles WHERE id = $1`, [id]),
      ).rejects.toThrow();
      await expect(
        client.query(
          `INSERT INTO mapping_profiles (id, workspace_id, kind, name, version, config_json, created_by_user_id)
           VALUES ($1, $2, 'ORDERS', 'Zero', 0, '{"mapping":{}}', $3)`,
          [randomUUID(), ws, owner.userId],
        ),
      ).rejects.toThrow(/mapping_profiles_version_chk/);
    });
    await withMigrator(async (client) => {
      await expect(
        client.query(`UPDATE mapping_profiles SET name = 'Changed' WHERE id = $1`, [id]),
      ).rejects.toThrow(/mapping_profiles is append-only/);
      await expect(
        client.query(`DELETE FROM mapping_profiles WHERE id = $1`, [id]),
      ).rejects.toThrow(/mapping_profiles is append-only/);
    });
  });
});

describe('mapping profiles: permissions and isolation', () => {
  it('only roles with order.import can list or save; other workspaces cannot see or use them', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    expect((await save(members.OPERATIONS_MANAGER, ws, 'Ops')).status).toBe(201);
    expect((await members.OPERATIONS_MANAGER.get(profiles(ws))).status).toBe(200);
    for (const role of ['SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      expect((await save(members[role], ws, `By ${role}`)).status, role).toBe(403);
      expect((await members[role].get(profiles(ws))).status, role).toBe(403);
    }
    const ownSaved = await save(owner, ws, 'Owner profile');

    const other = await signedInUser(t, 'mp-other');
    const otherWs = await other.createWorkspace();
    expect((await other.get(profiles(ws))).status).toBe(404);
    expect((await other.get(profiles(otherWs))).body.data).toEqual([]);

    // Using another workspace's profile id looks exactly like an unknown id.
    const batch = await upload(other, otherWs);
    const preview = await other.post(`${imports(otherWs)}/${batch.id}/preview`, {
      encoding: 'utf-8',
      ...CONFIG,
      mappingProfileId: ownSaved.body.data.id,
      expectedVersion: batch.version,
    });
    expect(preview.status).toBe(422);
    expect(preview.body.errors).toEqual([
      expect.objectContaining({ pointer: '/mappingProfileId', code: 'NOT_FOUND' }),
    ]);
  });
});

describe('mapping profiles: used by a preview', () => {
  it('records the profile version on the batch when the settings match; rejects edited settings', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'mp-use');
    const ws = await owner.createWorkspace();
    const saved = (await save(owner, ws, 'Shop')).body.data as { id: string };
    const batch = await upload(owner, ws);

    const edited = await owner.post(`${imports(ws)}/${batch.id}/preview`, {
      encoding: 'utf-8',
      ...CONFIG,
      dateFormat: 'DMY',
      mappingProfileId: saved.id,
      expectedVersion: batch.version,
    });
    expect(edited.status).toBe(422);
    expect(edited.body.errors[0]).toMatchObject({
      pointer: '/mappingProfileId',
      code: 'MAPPING_PROFILE_MISMATCH',
    });

    const used = await owner.post(`${imports(ws)}/${batch.id}/preview`, {
      encoding: 'utf-8',
      ...CONFIG,
      mappingProfileId: saved.id,
      expectedVersion: batch.version,
    });
    expect(used.status).toBe(200);
    expect(used.body.data.mappingProfile).toEqual({ id: saved.id, name: 'Shop', version: 1 });

    // A later preview without the profile clears the link.
    const manual = await owner.post(`${imports(ws)}/${batch.id}/preview`, {
      encoding: 'utf-8',
      ...CONFIG,
      expectedVersion: used.body.data.version,
    });
    expect(manual.status).toBe(200);
    expect(manual.body.data.mappingProfile).toBeNull();
  });
});
