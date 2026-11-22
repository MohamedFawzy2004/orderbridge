import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseDemoEnv } from '../../scripts/lib/demo-target.mjs';

/** Drives the real demo scripts: reset (drop, migrate, seed) and the built server in demo mode. */
const root = resolve(import.meta.dirname, '../..');
export const DEMO_PORT = process.env.DEMO_E2E_PORT ?? '3200';
const origin = `http://localhost:${DEMO_PORT}`;

let server: ChildProcess | undefined;

export function resetDemo(): string {
  return execFileSync(process.execPath, ['scripts/demo-reset.mjs'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Starts the built demo; `database` may name a restore-drill copy of it (Journey E). */
export async function startDemo(database = 'orderbridge_demo'): Promise<void> {
  const args = ['scripts/demo-start.mjs', '--port', DEMO_PORT, '--name', database];
  server = spawn(process.execPath, args, {
    cwd: root,
    stdio: 'ignore',
  });
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(`${origin}/health/live`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error('the demo server did not start');
}

export async function stopDemo(): Promise<void> {
  const child = server;
  server = undefined;
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((done) => {
    child.once('exit', () => done());
    child.kill('SIGTERM');
  });
  // The launcher forwards the signal; wait until the port is free.
  for (let i = 0; i < 80; i += 1) {
    try {
      await fetch(`${origin}/health/live`);
    } catch {
      return;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error('the demo server did not stop');
}

/** The shared password of the fictional role accounts, from the git-ignored demo env file. */
export function demoPassword(): string {
  const values = parseDemoEnv(readFileSync(resolve(root, '.demo/demo.env'), 'utf8')) as Record<
    string,
    string
  >;
  return values.DEMO_USER_PASSWORD ?? '';
}

export const demoEmail = (role: 'owner' | 'ops' | 'support' | 'finance' | 'viewer') =>
  `${role}@demo.orderbridge.test`;
