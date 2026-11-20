import { pino, type DestinationStream, type Logger } from 'pino';

/**
 * Structured JSON logs (NFR-008, SEC-020). Request bodies and headers are never logged by the app;
 * the redact list is a second line of defence for anything that slips into a log call.
 */
export const REDACT_PATHS = [
  'password',
  'token',
  'csrfToken',
  'cookie',
  'authorization',
  'email',
  '*.password',
  '*.token',
  '*.csrfToken',
  '*.cookie',
  '*.authorization',
  '*.email',
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-ob-csrf"]',
  'res.headers["set-cookie"]',
];

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: 'orderbridge-api' },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      formatters: { level: (label) => ({ level: label }) },
    },
    destination,
  );
}

/**
 * An error as it may be logged (T-040, NFR-008). Database client errors quote the arguments of the
 * failed call ("Invalid `prisma.x.create()` invocation ... data: { phone: ... }"), so only their
 * first line is kept. Other messages are cut to 300 characters with email addresses and long digit
 * runs (phones, card-like numbers) masked. The stack keeps its frames, never its message line.
 */
export function errorForLog(error: unknown): Record<string, unknown> {
  const e = (error ?? {}) as { name?: unknown; message?: unknown; stack?: unknown; code?: unknown };
  const name = typeof e.name === 'string' ? e.name : 'Error';
  const raw = typeof e.message === 'string' ? e.message : '';
  const message = name.startsWith('PrismaClient')
    ? (raw.trim().split('\n')[0] ?? '').slice(0, 200)
    : maskPii(raw.slice(0, 300));
  const frames =
    typeof e.stack === 'string'
      ? e.stack
          .split('\n')
          .filter((line) => /^\s+at /.test(line))
          .slice(0, 15)
          .join('\n')
      : undefined;
  return {
    name,
    message,
    ...(typeof e.code === 'string' ? { code: e.code.slice(0, 20) } : {}),
    ...(frames ? { stack: frames } : {}),
  };
}

function maskPii(text: string): string {
  return text
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]');
}

export type { Logger };
