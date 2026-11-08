import { createServer, type RequestListener, type Server } from 'node:http';

/**
 * SEC-004 (TM-09 slowloris): explicit HTTP timeouts instead of Node's defaults (5 min per request,
 * checked only every 30 s). API bodies are capped at 256 KB, so 30 s is generous for a full request.
 */
export const SERVER_TIMEOUTS = {
  headersTimeoutMs: 15_000,
  requestTimeoutMs: 30_000,
  keepAliveTimeoutMs: 5_000,
  checkIntervalMs: 1_000,
} as const;

export type ServerTimeouts = { [K in keyof typeof SERVER_TIMEOUTS]: number };

export function createHttpServer(
  listener: RequestListener,
  timeouts: ServerTimeouts = SERVER_TIMEOUTS,
): Server {
  const server = createServer(
    {
      headersTimeout: timeouts.headersTimeoutMs,
      requestTimeout: timeouts.requestTimeoutMs,
      keepAliveTimeout: timeouts.keepAliveTimeoutMs,
      connectionsCheckingInterval: timeouts.checkIntervalMs,
    },
    listener,
  );
  return server;
}
