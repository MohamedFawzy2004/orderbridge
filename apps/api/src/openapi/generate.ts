/**
 * Generates docs/api/openapi.json from the same route list the server mounts (docs/07 §1: the code is
 * the OpenAPI owner). CI regenerates it and fails if the committed file differs (`npm run openapi:check`).
 *
 *   npm run openapi
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z, type ZodType } from 'zod';
import { PERMISSION_MATRIX, ProblemSchema } from '@orderbridge/contracts';
import { buildRoutes } from '../app.js';
import { loadConfig } from '../config.js';
import type { Deps } from '../http/context.js';
import { MemoryMailer } from '../infra/mailer.js';

const config = loadConfig({
  APP_ENV: 'development',
  DATABASE_URL: 'postgresql://unused@localhost/openapi_dev',
  SESSION_SECRET: randomBytes(32).toString('base64url'),
  APP_ORIGINS: 'http://localhost:5173',
  PUBLIC_APP_URL: 'http://localhost:5173',
  COOKIE_SECURE: 'false',
  MAIL_TRANSPORT: 'memory',
});
// Route definitions only; no handler runs, so no database or logger is needed.
const deps = {
  config,
  db: undefined,
  logger: undefined,
  mailer: new MemoryMailer(),
  background: undefined,
  now: () => new Date(),
} as unknown as Deps;
const { routes } = buildRoutes(deps);

const schema = (s: ZodType) =>
  z.toJSONSchema(s, { io: 'input', unrepresentable: 'any', target: 'openapi-3.0' }) as Record<
    string,
    unknown
  >;
const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
});

const paths: Record<string, Record<string, unknown>> = {};
for (const route of routes) {
  const path = `/api/v1${route.path}`.replace(/:(\w+)/g, '{$1}');
  const params = [...route.path.matchAll(/:(\w+)/g)].map((m) => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  }));
  const headers = [];
  if (
    route.method !== 'get' &&
    route.access.kind !== 'public' &&
    (route.csrf ?? 'token') === 'token'
  ) {
    headers.push({
      name: 'X-OB-CSRF',
      in: 'header',
      required: true,
      schema: { type: 'string' },
      description: 'csrfToken from GET /auth/session',
    });
  }
  if (route.idempotent) {
    headers.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    });
  }
  const query =
    route.query && route.query instanceof z.ZodObject
      ? Object.entries((route.query as z.ZodObject).shape).map(([name, s]) => ({
          name,
          in: 'query',
          required: false,
          schema: schema(s as ZodType),
        }))
      : [];
  const access =
    route.access.kind === 'workspace'
      ? `Permission \`${route.access.permission}\` (${Object.entries(
          PERMISSION_MATRIX[route.access.permission],
        )
          .map(([role, grant]) => `${role}: ${grant}`)
          .join(', ')}). Non-members get 404.`
      : route.access.kind === 'session'
        ? 'Signed-in user.'
        : 'Public (Origin check).';
  const responses: Record<string, unknown> = {
    [String(route.successStatus ?? 200)]: {
      description: 'Success',
      content: route.download
        ? {
            [route.download.contentType.split(';')[0] ?? 'text/csv']: {
              schema: { type: 'string' },
            },
          }
        : { 'application/json': { schema: route.response ? schema(route.response) : {} } },
    },
    '400': problem('Malformed request'),
    '422': problem('Validation failed'),
    '429': problem('Rate limited'),
  };
  if (route.access.kind !== 'public')
    responses['401'] = problem(
      typeof route.stepUp === 'function'
        ? 'Not signed in, or MFA_REQUIRED for the privileged actions named in the summary (15-minute step-up)'
        : route.stepUp === 'always'
          ? 'Not signed in, or MFA_REQUIRED: needs an MFA verification within 15 minutes'
          : route.stepUp === 'policy'
            ? 'Not signed in, or MFA_REQUIRED: privileged action under the workspace MFA policy (OWNER and FINANCE, 15-minute step-up)'
            : 'Not signed in or session expired',
    );
  if (route.method !== 'get' || route.access.kind === 'workspace' || route.verifiedEmail)
    responses['403'] = problem('Forbidden, CSRF failed or email not verified');
  if (
    route.idempotent ||
    route.method === 'patch' ||
    route.path.endsWith('/commit') ||
    route.path.endsWith('/discard')
  )
    responses['409'] = problem('Conflict: version, state, duplicate or idempotency-key reuse');
  if (route.upload) {
    responses['413'] = problem('File too large');
    responses['415'] = problem('Unsupported file type');
  }
  if (route.access.kind === 'workspace' || route.path.includes(':'))
    responses['404'] = problem('Not found (also for other workspaces)');

  paths[path] ??= {};
  paths[path][route.method] = {
    summary: route.summary,
    description: access,
    tags: [route.tag],
    ...(route.access.kind === 'public' ? { security: [] } : {}),
    parameters: [...params, ...headers, ...query],
    ...(route.upload
      ? {
          requestBody: {
            required: true,
            description: `Raw file bytes (max ${route.upload.maxBytes} bytes).`,
            content: Object.fromEntries(
              route.upload.contentTypes.map((type) => [
                type,
                { schema: { type: 'string', format: 'binary' } },
              ]),
            ),
          },
        }
      : {}),
    ...(route.body
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: schema(route.body) } },
          },
        }
      : {}),
    responses,
  };
}

const document = {
  openapi: '3.0.3',
  info: {
    title: 'OrderBridge API (working codename)',
    version: '0.2.0-m2',
    description:
      'Generated from apps/api route definitions. M1 surface: identity, workspaces, members, invitations, audit. M2: orders, CSV imports, customer contact reveal.',
  },
  servers: [{ url: 'http://localhost:3000' }],
  security: [{ sessionCookie: [] }],
  tags: [
    { name: 'identity' },
    { name: 'workspaces' },
    { name: 'audit' },
    { name: 'orders' },
    { name: 'imports' },
    { name: 'customers' },
    { name: 'shipments' },
    { name: 'exceptions' },
    { name: 'settings' },
    { name: 'returns' },
    { name: 'cod' },
  ],
  paths,
  components: {
    securitySchemes: { sessionCookie: { type: 'apiKey', in: 'cookie', name: 'ob_session' } },
    schemas: { Problem: schema(ProblemSchema) },
  },
};

const out = resolve(import.meta.dirname, '../../../../docs/api/openapi.json');
const text = `${JSON.stringify(document, null, 2)}\n`;
const summary = `${Object.keys(paths).length} paths / ${routes.length} operations`;

// `--check` (npm run openapi:check, CI): fail when docs/api/openapi.json differs from the routes,
// without rewriting it. Compares file content, so it also works before the file is committed.
if (process.argv.includes('--check')) {
  const current = existsSync(out) ? readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== text) {
    process.stderr.write(
      'docs/api/openapi.json is out of date with the API routes. Run `npm run openapi` and commit it.\n',
    );
    process.exit(1);
  }
  process.stdout.write(`OpenAPI up to date (${summary}).\n`);
} else {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  process.stdout.write(`Wrote ${summary} to docs/api/openapi.json\n`);
}
