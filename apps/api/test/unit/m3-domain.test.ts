import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BUSINESS_HOURS, DUE_SOON_BUSINESS_MINUTES } from '@orderbridge/contracts';
import { ConfigError, loadConfig } from '../../src/config.js';
import { sessionOptions } from '../../src/infra/db.js';
import {
  addBusinessDays,
  addBusinessMinutes,
  businessMinutesBetween,
  calendarFrom,
} from '../../src/modules/exceptions/sla.js';
import {
  allowedCommands,
  isRaise,
  mayAssignTo,
  withinReopenWindow,
  type CommandContext,
} from '../../src/modules/exceptions/lifecycle.js';
import {
  decideEvent,
  isLegalShipmentTransition,
  normalizeTrackingNumber,
  type ShipmentPosition,
} from '../../src/modules/shipments/state-machine.js';

const cairo = calendarFrom('Africa/Cairo', DEFAULT_BUSINESS_HOURS, []);
const at = (iso: string) => new Date(iso);

describe('SLA business time in Africa/Cairo (T-071, FR-027, DR-020)', () => {
  it('skips the Friday closure', () => {
    // Friday 6 Nov 2026 13:00 local (UTC+2) → counting starts Saturday 10:00 local.
    expect(addBusinessMinutes(at('2026-11-06T11:00:00Z'), 60, cairo).toISOString()).toBe(
      '2026-11-07T09:00:00.000Z',
    );
  });

  it('starts counting at opening time when created before it', () => {
    // Sunday 8 Nov 2026 08:00 local → 10:00 local + 30 min.
    expect(addBusinessMinutes(at('2026-11-08T06:00:00Z'), 30, cairo).toISOString()).toBe(
      '2026-11-08T08:30:00.000Z',
    );
  });

  it('counts real elapsed time across the spring DST change (Friday 24 April 2026)', () => {
    // Thursday 17:00 EET (15:00Z): 1 h on Thursday, Friday closed, then 3 h from Saturday
    // 10:00 EEST (07:00Z). A clock that ignored DST would say 11:00Z.
    expect(addBusinessMinutes(at('2026-04-23T15:00:00Z'), 240, cairo).toISOString()).toBe(
      '2026-04-25T10:00:00.000Z',
    );
  });

  it('counts real elapsed time across the autumn DST change (end of 29 October 2026)', () => {
    // Thursday 17:00 EEST (14:00Z): 1 h Thursday, then 3 h from Saturday 10:00 EET (08:00Z).
    expect(addBusinessMinutes(at('2026-10-29T14:00:00Z'), 240, cairo).toISOString()).toBe(
      '2026-10-31T11:00:00.000Z',
    );
  });

  it('skips a configured holiday', () => {
    const withHoliday = calendarFrom('Africa/Cairo', DEFAULT_BUSINESS_HOURS, ['2026-07-23']);
    // Wednesday 22 July 17:00 EEST: 1 h Wednesday, Thursday holiday, Friday closed, 1 h Saturday.
    expect(addBusinessMinutes(at('2026-07-22T14:00:00Z'), 120, withHoliday).toISOString()).toBe(
      '2026-07-25T08:00:00.000Z',
    );
    // Without the holiday the same SLA ends on Thursday.
    expect(addBusinessMinutes(at('2026-07-22T14:00:00Z'), 120, cairo).toISOString()).toBe(
      '2026-07-23T08:00:00.000Z',
    );
  });

  it('measures remaining business time for "due soon" (≤ 2 business hours) across closures', () => {
    // Thursday 17:30 local to Saturday 10:30 local is 60 business minutes, not 41 hours.
    const remaining = businessMinutesBetween(
      at('2026-11-05T15:30:00Z'),
      at('2026-11-07T08:30:00Z'),
      cairo,
    );
    expect(remaining).toBe(60);
    expect(remaining <= DUE_SOON_BUSINESS_MINUTES).toBe(true);
    expect(
      businessMinutesBetween(at('2026-11-07T08:30:00Z'), at('2026-11-05T15:30:00Z'), cairo),
    ).toBe(0);
  });

  it('adds whole business days for the stuck-in-transit threshold', () => {
    // Wednesday 4 Nov 12:00 local + 3 business days = Sunday 8 Nov 12:00 (Friday closed).
    expect(addBusinessDays(at('2026-11-04T10:00:00Z'), 3, cairo).toISOString()).toBe(
      '2026-11-08T10:00:00.000Z',
    );
  });

  it('falls back to plain time when no day is open', () => {
    const closed = calendarFrom(
      'Africa/Cairo',
      { SAT: null, SUN: null, MON: null, TUE: null, WED: null, THU: null, FRI: null },
      [],
    );
    expect(addBusinessMinutes(at('2026-11-04T10:00:00Z'), 90, closed).toISOString()).toBe(
      '2026-11-04T11:30:00.000Z',
    );
  });
});

const position = (status: ShipmentPosition['status'], extra: Partial<ShipmentPosition> = {}) => ({
  status,
  lastAppliedSequence: null,
  lastAppliedOccurredAt: at('2026-11-01T10:00:00Z'),
  lastAppliedReceivedAt: at('2026-11-01T10:05:00Z'),
  ...extra,
});
const event = (status: ShipmentPosition['status'], occurred: string, sequence?: bigint) => ({
  normalizedStatus: status,
  providerSequence: sequence ?? null,
  providerOccurredAt: at(occurred),
  receivedAt: at('2026-11-02T00:00:00Z'),
});

describe('carrier event decision (FR-021, docs/02 §6.2)', () => {
  it('stores an old IN_TRANSIT after DELIVERED as not applied, without a conflict (T-023)', () => {
    expect(decideEvent(position('DELIVERED'), event('IN_TRANSIT', '2026-11-01T08:00:00Z'))).toEqual(
      { applied: false, reason: 'OUT_OF_ORDER', orderingConflict: false },
    );
  });

  it('flags an old event claiming a different journey outcome as an ordering conflict', () => {
    expect(decideEvent(position('RETURNED'), event('DELIVERED', '2026-11-01T08:00:00Z'))).toEqual({
      applied: false,
      reason: 'OUT_OF_ORDER',
      orderingConflict: true,
    });
  });

  it('orders by provider sequence when both sides have one, whatever the times say', () => {
    const s = position('OUT_FOR_DELIVERY', { lastAppliedSequence: 7n });
    expect(decideEvent(s, event('DELIVERED', '2026-11-01T07:00:00Z', 8n))).toEqual({
      applied: true,
      toStatus: 'DELIVERED',
      statusChanged: true,
    });
    expect(decideEvent(s, event('IN_TRANSIT', '2026-11-01T12:00:00Z', 6n))).toMatchObject({
      applied: false,
      reason: 'OUT_OF_ORDER',
    });
  });

  it('never applies an unmapped code, and rejects an illegal jump as a conflict', () => {
    expect(decideEvent(position('IN_TRANSIT'), event('UNKNOWN', '2026-11-01T12:00:00Z'))).toEqual({
      applied: false,
      reason: 'UNMAPPED',
      orderingConflict: false,
    });
    expect(decideEvent(position('CREATED'), event('DELIVERED', '2026-11-01T12:00:00Z'))).toEqual({
      applied: false,
      reason: 'ILLEGAL_TRANSITION',
      orderingConflict: true,
    });
  });

  it('applies a repeated status as a no-change event and a delivery reversal as S4', () => {
    expect(
      decideEvent(position('IN_TRANSIT'), event('IN_TRANSIT', '2026-11-01T12:00:00Z')),
    ).toEqual({ applied: true, toStatus: 'IN_TRANSIT', statusChanged: false });
    expect(isLegalShipmentTransition('DELIVERED', 'RETURN_INITIATED')).toBe(true);
    expect(isLegalShipmentTransition('RETURNED', 'IN_TRANSIT')).toBe(false);
    expect(isLegalShipmentTransition('UNKNOWN', 'DELIVERED')).toBe(true);
    expect(isLegalShipmentTransition('IN_TRANSIT', 'UNKNOWN')).toBe(false);
  });

  it('normalizes tracking numbers and refuses unusable ones', () => {
    expect(normalizeTrackingNumber(' bo-123 456 ')).toBe('BO123456');
    expect(normalizeTrackingNumber('ab<script>')).toBeNull();
    expect(normalizeTrackingNumber('---')).toBeNull();
  });
});

const ctx = (extra: Partial<CommandContext>): CommandContext => ({
  role: 'OWNER',
  userId: 'u1',
  status: 'OPEN',
  category: 'LOGISTICS',
  severity: 'S3',
  assigneeUserId: null,
  closedAt: null,
  snoozed: false,
  now: at('2026-11-09T10:00:00Z'),
  ...extra,
});

describe('exception lifecycle permissions (docs/02 §6.3, FR-022 … FR-026)', () => {
  it('lets a support agent claim and note an open logistics exception, nothing more', () => {
    expect(allowedCommands(ctx({ role: 'SUPPORT_AGENT' }))).toEqual(['claim', 'addNote']);
  });

  it('lets the assignee work it and a manager do everything', () => {
    expect(
      allowedCommands(ctx({ role: 'SUPPORT_AGENT', status: 'IN_PROGRESS', assigneeUserId: 'u1' })),
    ).toEqual(['wait', 'resolve', 'addNote']);
    expect(allowedCommands(ctx({ status: 'RESOLVED' }))).toEqual(['close', 'reopen', 'addNote']);
  });

  it('keeps FINANCE to COD exceptions', () => {
    expect(allowedCommands(ctx({ role: 'FINANCE' }))).toEqual([]);
    expect(allowedCommands(ctx({ role: 'FINANCE', category: 'COD' }))).toContain('resolve');
    expect(mayAssignTo('FINANCE', 'COD', 'OPERATIONS_MANAGER')).toBe(false);
    expect(mayAssignTo('FINANCE', 'COD', 'FINANCE')).toBe(true);
    expect(mayAssignTo('OWNER', 'LOGISTICS', 'FINANCE')).toBe(false);
    expect(mayAssignTo('OWNER', 'COD', 'SUPPORT_AGENT')).toBe(false);
  });

  it('allows reopening a closed exception for 30 days only (E11)', () => {
    const now = at('2026-11-09T10:00:00Z');
    expect(withinReopenWindow(at('2026-10-10T10:00:00Z'), now)).toBe(true);
    expect(withinReopenWindow(at('2026-10-10T09:59:59Z'), now)).toBe(false);
    expect(
      allowedCommands(ctx({ status: 'CLOSED', closedAt: at('2026-09-01T00:00:00Z') })),
    ).not.toContain('reopen');
  });

  it('escalates upwards only and never offers escalation at S1', () => {
    expect(isRaise('S3', 'S2')).toBe(true);
    expect(isRaise('S2', 'S3')).toBe(false);
    expect(isRaise('S2', 'S2')).toBe(false);
    expect(allowedCommands(ctx({ severity: 'S1' }))).not.toContain('escalate');
  });
});

describe('database session timeouts and worker configuration (E-1)', () => {
  it('renders the PostgreSQL session options as whole milliseconds', () => {
    expect(sessionOptions({ statementMs: 15_000.7, lockMs: 5_000, idleInTransactionMs: -1 })).toBe(
      '-c statement_timeout=15000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=0',
    );
  });

  it('defaults the API and worker timeouts and refuses an in-process worker in production', () => {
    const base = {
      APP_ENV: 'test',
      DATABASE_URL: 'postgresql://ob_app:fictional@127.0.0.1:55432/orderbridge_test', // secret-scan: allow (fictional)
      SESSION_SECRET: randomBytes(32).toString('base64url'),
      APP_ORIGINS: 'http://localhost:5173',
      PUBLIC_APP_URL: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      MAIL_TRANSPORT: 'memory',
    };
    const config = loadConfig(base);
    expect(config.dbTimeouts.api).toEqual({
      statementMs: 15_000,
      lockMs: 5_000,
      idleInTransactionMs: 30_000,
    });
    expect(config.dbTimeouts.worker.statementMs).toBe(60_000);
    expect(config.worker.inProcess).toBe(false);
    let problems: string[] = [];
    try {
      loadConfig({
        ...base,
        APP_ENV: 'production',
        DATABASE_URL: 'postgresql://ob_app:Xk2f9qLm@db.internal:5432/orderbridge', // secret-scan: allow (fictional)
        APP_ORIGINS: 'https://app.orderbridge.invalid',
        PUBLIC_APP_URL: 'https://app.orderbridge.invalid',
        COOKIE_SECURE: 'true',
        MAIL_TRANSPORT: 'disabled',
        WORKER_IN_PROCESS: 'true',
      });
    } catch (error) {
      if (error instanceof ConfigError) problems = error.problems;
      else throw error;
    }
    expect(problems.join()).toMatch(/WORKER_IN_PROCESS/);
  });
});
