import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import pg from 'pg';
import request from 'supertest';
import type { Express } from 'express';
import type { Role } from '@orderbridge/contracts';
import { createApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config.js';
import { createDb, WORKER_DB_ROLE, type Db } from '../../src/infra/db.js';
import { createLogger } from '../../src/infra/logger.js';
import { BackgroundTasks } from '../../src/infra/background.js';
import { MemoryMailer } from '../../src/infra/mailer.js';
import type { IntegrationNet } from '../../src/modules/integrations/index.js';

const rootEnv = resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'Correct-Horse-Battery-Staple-42'; // secret-scan: allow (fictional test password)

/** A random integration key per test run (never a fixed key in the repository, SEC-018). */
export const TEST_INTEGRATION_KEY = randomBytes(32).toString('base64url');

let sharedDb: Db | undefined;
export function testDb(): Db {
  sharedDb ??= createDb(process.env.TEST_DATABASE_URL ?? '');
  return sharedDb;
}

let sharedWorkerDb: Db | undefined;
/** The connection test workers use: the API login switched to ob_worker, as in production. */
export function workerTestDb(): Db {
  sharedWorkerDb ??= createDb(process.env.TEST_DATABASE_URL ?? '', { role: WORKER_DB_ROLE });
  return sharedWorkerDb;
}

/** Superuser-free maintenance connection as ob_migrator (time travel, privilege checks). */
export async function withMigrator<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Plain connection as the runtime role ob_app (privilege tests). */
export async function withAppRole<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export interface TestApp {
  app: Express;
  config: Config;
  mailer: MemoryMailer;
  background: BackgroundTasks;
  /** Waits for background work (emails sent after register and password reset). */
  settle: () => Promise<void>;
  logs: string[];
  clock: { now: () => Date; advance: (ms: number) => void };
}

export function makeApp(
  env: Record<string, string> = {},
  options: { mailer?: MemoryMailer; db?: Db; integrationNet?: IntegrationNet } = {},
): TestApp {
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
    SESSION_SECRET: process.env.SESSION_SECRET ?? '',
    APP_ORIGINS: ORIGIN,
    PUBLIC_APP_URL: ORIGIN,
    COOKIE_SECURE: 'false',
    MAIL_TRANSPORT: 'memory',
    LOG_LEVEL: 'info',
    ARGON2_MEMORY_KIB: '4096',
    ARGON2_TIME_COST: '2',
    RATE_LIMIT_GLOBAL_PER_MINUTE: '10000',
    RATE_LIMIT_AUTH_PER_15_MIN: '10000',
    // Every test app runs on 127.0.0.1: its own counters, unless a test shares them on purpose.
    RATE_LIMIT_NAMESPACE: `t-${randomUUID().slice(0, 8)}`,
    INTEGRATION_ENCRYPTION_KEY: TEST_INTEGRATION_KEY,
    ...env,
  });
  const logs: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, done) {
      logs.push(String(chunk));
      done();
    },
  });
  let offset = 0;
  const clock = {
    now: () => new Date(Date.now() + offset),
    advance: (ms: number) => (offset += ms),
  };
  const mailer = options.mailer ?? new MemoryMailer();
  const logger = createLogger('info', sink);
  const background = new BackgroundTasks(logger);
  const app = createApp({
    config,
    db: options.db ?? testDb(),
    logger,
    mailer,
    background,
    now: clock.now,
    ...(options.integrationNet ? { integrationNet: options.integrationNet } : {}),
  });
  return { app, config, mailer, background, settle: () => background.drain(), logs, clock };
}

export const uniqueEmail = (label = 'user') => `${label}.${randomUUID().slice(0, 8)}@example.test`;

export function tokenFromLink(link: string | undefined): string {
  const token = link?.split('#token=')[1];
  if (!token) throw new Error('no token in mail link');
  return token;
}

/** A browser-like client: keeps the cookie, sends Origin and the CSRF header. */
export class Client {
  readonly agent: ReturnType<typeof request.agent>;
  csrf = '';
  userId = '';
  constructor(
    readonly t: TestApp,
    readonly email: string,
  ) {
    this.agent = request.agent(t.app);
  }

  get(path: string) {
    return this.agent.get(path);
  }
  post(path: string, body?: object, headers: Record<string, string> = {}) {
    return this.agent
      .post(path)
      .set({ Origin: ORIGIN, 'X-OB-CSRF': this.csrf, ...headers })
      .send(body ?? {});
  }
  patch(path: string, body?: object) {
    return this.agent
      .patch(path)
      .set({ Origin: ORIGIN, 'X-OB-CSRF': this.csrf })
      .send(body ?? {});
  }
  delete(path: string) {
    return this.agent.delete(path).set({ Origin: ORIGIN, 'X-OB-CSRF': this.csrf });
  }

  async register(displayName = 'Test User', password = PASSWORD) {
    const res = await this.agent
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email: this.email, password, displayName });
    if (res.status !== 202) throw new Error(`register failed ${res.status} ${res.text}`);
    await this.t.settle();
  }

  async verifyEmail() {
    const mail = this.t.mailer.lastTo(this.email, 'email_verification');
    const res = await this.agent
      .post('/api/v1/auth/email-verification/confirm')
      .set('Origin', ORIGIN)
      .send({ token: tokenFromLink(mail?.link) });
    if (res.status !== 200) throw new Error(`verify failed ${res.status} ${res.text}`);
  }

  async login(password = PASSWORD) {
    const res = await this.agent
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: this.email, password });
    if (res.status !== 200) throw new Error(`login failed ${res.status} ${res.text}`);
    this.csrf = res.body.data.csrfToken;
    this.userId = res.body.data.user.id;
    return res;
  }

  async createWorkspace(name = 'Fictional Store') {
    const res = await this.post(
      '/api/v1/workspaces',
      { name },
      { 'Idempotency-Key': randomUUID() },
    );
    if (res.status !== 201) throw new Error(`workspace create failed ${res.status} ${res.text}`);
    return res.body.data.id as string;
  }
}

export async function signedInUser(
  t: TestApp,
  label = 'user',
  opts: { verified?: boolean } = {},
): Promise<Client> {
  const client = new Client(t, uniqueEmail(label));
  await client.register(label);
  if (opts.verified !== false) await client.verifyEmail();
  await client.login();
  return client;
}

/** Owner + one member per other role, all in one fresh workspace. */
export async function workspaceWithRoles(t: TestApp) {
  const owner = await signedInUser(t, 'owner');
  const workspaceId = await owner.createWorkspace();
  const members = { OWNER: owner } as Record<Role, Client>;
  for (const role of ['OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
    const member = await signedInUser(t, role.toLowerCase());
    await addMember(t, owner, workspaceId, member, role);
    members[role] = member;
  }
  return { workspaceId, owner, members };
}

export async function addMember(
  t: TestApp,
  owner: Client,
  workspaceId: string,
  member: Client,
  role: Role,
) {
  const invite = await owner.post(
    `/api/v1/workspaces/${workspaceId}/invitations`,
    { email: member.email, role },
    { 'Idempotency-Key': randomUUID() },
  );
  if (invite.status !== 201) throw new Error(`invite failed ${invite.status} ${invite.text}`);
  const token = tokenFromLink(t.mailer.lastTo(member.email, 'invitation')?.link);
  const accept = await member.post('/api/v1/invitations/accept', { token });
  if (accept.status !== 200) throw new Error(`accept failed ${accept.status} ${accept.text}`);
}

export async function membershipIdOf(
  owner: Client,
  workspaceId: string,
  userId: string,
): Promise<{ id: string; version: number }> {
  const res = await owner.get(`/api/v1/workspaces/${workspaceId}/members`);
  const member = (
    res.body.data as { userId: string; membershipId: string; version: number }[]
  ).find((m) => m.userId === userId);
  if (!member) throw new Error('member not found');
  return { id: member.membershipId, version: member.version };
}
