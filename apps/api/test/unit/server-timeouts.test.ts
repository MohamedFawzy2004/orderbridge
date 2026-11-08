import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { SERVER_TIMEOUTS, createHttpServer } from '../../src/http/server.js';

describe('HTTP server timeouts (SEC-004, TM-09)', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('production defaults are explicit and tighter than Node’s', () => {
    expect(SERVER_TIMEOUTS.headersTimeoutMs).toBeLessThanOrEqual(SERVER_TIMEOUTS.requestTimeoutMs);
    expect(SERVER_TIMEOUTS.requestTimeoutMs).toBeLessThan(300_000); // Node default
    const server = createHttpServer(express());
    expect(server.headersTimeout).toBe(SERVER_TIMEOUTS.headersTimeoutMs);
    expect(server.requestTimeout).toBe(SERVER_TIMEOUTS.requestTimeoutMs);
    expect(server.keepAliveTimeout).toBe(SERVER_TIMEOUTS.keepAliveTimeoutMs);
  });

  it('drops a client that never finishes its headers (slowloris)', async () => {
    const app = express();
    app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
    const server = createHttpServer(app, {
      headersTimeoutMs: 200,
      requestTimeoutMs: 400,
      keepAliveTimeoutMs: 200,
      checkIntervalMs: 50,
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    close = () => new Promise((r) => server.close(() => r()));
    const { port } = server.address() as AddressInfo;

    const started = Date.now();
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write('GET /health/live HTTP/1.1\r\nHost: localhost\r\n'); // no blank line: headers never end
      });
      let data = '';
      socket.on('data', (chunk) => (data += String(chunk)));
      socket.on('close', () => resolve(data));
      socket.on('error', reject);
      setTimeout(() => reject(new Error('socket was not closed')), 3_000).unref();
    });
    expect(reply).toMatch(/^HTTP\/1\.1 408/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
