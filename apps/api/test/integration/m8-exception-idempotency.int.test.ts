import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeApp, signedInUser, testDb } from './harness.js';
import { base, orderIn } from './m3-harness.js';

/**
 * F-M8-1 (SEC-035, T-039): every Action Center command stores its `Idempotency-Key` response in the
 * transaction that makes the change. A retried request replays the stored answer instead of running
 * again, and the pipeline's non-atomic fallback (which logs a warning) is never used.
 */

const FALLBACK_WARNING = 'idempotent handler did not record its response in its transaction';

describe('exception commands record their idempotent response in the transaction (F-M8-1)', () => {
  it('replays each command once, without running it twice or falling back', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const order = await orderIn(owner, ws);
    const created = await owner.post(
      `${base(ws)}/exceptions`,
      {
        title: 'Customer reports a dented box',
        category: 'LOGISTICS',
        severity: 'S3',
        orderId: order.id,
      },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    let version = created.body.data.version as number;

    const twice = async (path: string, body: (v: number) => object, status = 200) => {
      const headers = { 'Idempotency-Key': randomUUID() };
      const first = await owner.post(
        `${base(ws)}/exceptions/${id}/${path}`,
        body(version),
        headers,
      );
      expect(first.status, `${path}: ${first.text}`).toBe(status);
      const again = await owner.post(
        `${base(ws)}/exceptions/${id}/${path}`,
        body(version),
        headers,
      );
      expect(again.status, path).toBe(status);
      expect(again.headers['idempotent-replayed'], path).toBe('true');
      expect(again.body, path).toEqual(first.body);
      version = first.body.data.version as number;
      return first.body.data as { status: string; severity: string; version: number };
    };

    expect(
      (await twice('assign', (v) => ({ assigneeUserId: null, expectedVersion: v }))).status,
    ).toBe('ASSIGNED');
    expect((await twice('unassign', (v) => ({ expectedVersion: v }))).status).toBe('OPEN');
    await twice('assign', (v) => ({ assigneeUserId: null, expectedVersion: v }));
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await twice('snooze', (v) => ({
      until: tomorrow,
      reason: 'Courier pickup',
      expectedVersion: v,
    }));
    await twice('snooze', (v) => ({ until: null, expectedVersion: v })); // unsnooze
    expect(
      (await twice('transitions', (v) => ({ to: 'IN_PROGRESS', expectedVersion: v }))).status,
    ).toBe('IN_PROGRESS');
    await twice('notes', () => ({ body: 'Called the courier; pickup tomorrow.' }), 201);
    expect(
      (
        await twice('escalate', (v) => ({
          severity: 'S2',
          reason: 'Second complaint',
          expectedVersion: v,
        }))
      ).severity,
    ).toBe('S2');

    const notes = await testDb().exceptionAction.count({
      where: { exceptionId: id, action: 'NOTE_ADDED' },
    });
    expect(notes).toBe(1);
    expect(t.logs.join('\n')).not.toContain(FALLBACK_WARNING);
  });
});
