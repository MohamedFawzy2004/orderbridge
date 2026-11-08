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

export type { Logger };
