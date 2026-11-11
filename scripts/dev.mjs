#!/usr/bin/env node
/**
 * Starts the API (http://localhost:3000, tsx watch), the worker (outbox relay, exception rules, SLA
 * sweeps; M3) and the web app (http://localhost:5173, Vite with an /api proxy) together. Ctrl+C stops
 * all three. Requires `npm run db:up` and `npm run db:migrate` first.
 */
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = [
  ['api', ['run', 'dev', '-w', '@orderbridge/api']],
  ['worker', ['run', 'dev:worker', '-w', '@orderbridge/api']],
  ['web', ['run', 'dev', '-w', '@orderbridge/web']],
].map(([name, args]) => {
  const child = spawn(npm, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
  const prefix = (stream, out) =>
    stream.on('data', (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) if (line) out.write(`[${name}] ${line}\n`);
    });
  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);
  child.on('exit', (code) => {
    console.log(`[${name}] exited with code ${code}`);
    stopAll(code ?? 1);
  });
  return child;
});

let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  setTimeout(() => process.exit(code), 500).unref();
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
