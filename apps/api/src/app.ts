import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseCookie as parseCookies } from 'cookie';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type Options as RateLimitOptions } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import { pseudonymize } from './infra/crypto.js';
import { errorForLog } from './infra/logger.js';
import type { Deps } from './http/context.js';
import { mountRoutes } from './http/pipeline.js';
import { PgRateLimitStore } from './http/pg-rate-limit-store.js';
import { AppError, problems, sendProblem } from './http/problem.js';
import type { AnyRoute } from './http/route.js';
import { auditRoutes } from './modules/audit/index.js';
import { createMetaRoutes, demoIntegrationNet } from './modules/demo/index.js';
import {
  IdentityService,
  SESSION_COOKIE,
  createIdentityRoutes,
  resolveSession,
} from './modules/identity/index.js';
import { CustomerService, createCustomerRoutes } from './modules/customers/index.js';
import {
  ImportService,
  MappingProfileService,
  OrderService,
  createImportRoutes,
  createMappingProfileRoutes,
  createOrderRoutes,
} from './modules/orders/index.js';
import {
  CalendarService,
  ExceptionService,
  createExceptionRoutes,
  createSettingsRoutes,
} from './modules/exceptions/index.js';
import {
  ShipmentEventImportService,
  ShipmentService,
  createShipmentEventImportRoutes,
  createShipmentRoutes,
} from './modules/shipments/index.js';
import { ReturnService, createReturnRoutes } from './modules/returns/index.js';
import {
  KpiService,
  ShipmentAggregateService,
  createReportingRoutes,
} from './modules/reporting/index.js';
import { codRoutes } from './modules/cod/index.js';
import {
  IntegrationService,
  PROCESS_INBOX_JOB,
  WebhookReceiver,
  closeInboxOfDiscardedJobInTx,
  createIntegrationRoutes,
} from './modules/integrations/index.js';
import { JobConsoleService, createJobRoutes } from './modules/jobs/index.js';
import { WorkspaceService, createWorkspaceRoutes } from './modules/workspaces/index.js';

export const API_PREFIX = '/api/v1';

/** R-9: one UUID rule for the whole API (the same `z.uuid()` the route schemas use). */
const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** Every API route, in one list: the source for mounting, the route inventory test and OpenAPI. */
export function buildRoutes(input: Deps): { routes: AnyRoute[]; identity: IdentityService } {
  // Demo mode (DR-058): the API never reaches a storefront, whatever network it was given.
  const deps: Deps = input.config.demoMode
    ? { ...input, integrationNet: demoIntegrationNet }
    : input;
  const identity = new IdentityService(deps);
  const workspaces = new WorkspaceService(deps);
  return {
    identity,
    routes: [
      ...createIdentityRoutes(identity),
      ...createWorkspaceRoutes(workspaces),
      ...createOrderRoutes(new OrderService(deps)),
      ...createImportRoutes(new ImportService(deps)),
      ...createMappingProfileRoutes(new MappingProfileService(deps)),
      ...createCustomerRoutes(new CustomerService(deps)),
      ...createShipmentRoutes(new ShipmentService(deps)),
      ...createShipmentEventImportRoutes(new ShipmentEventImportService(deps)),
      ...createExceptionRoutes(new ExceptionService(deps)),
      ...createSettingsRoutes(new CalendarService(deps)),
      ...createReturnRoutes(new ReturnService(deps)),
      ...createReportingRoutes(new KpiService(deps), new ShipmentAggregateService(deps)),
      ...codRoutes(deps),
      ...createIntegrationRoutes(new IntegrationService(deps), new WebhookReceiver(deps)),
      ...createJobRoutes(
        new JobConsoleService(deps, { [PROCESS_INBOX_JOB]: closeInboxOfDiscardedJobInTx }),
      ),
      ...auditRoutes,
      ...createMetaRoutes(deps),
    ],
  };
}

export function createApp(deps: Deps): Express {
  const { config, logger } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('query parser', 'simple');

  // Request ID (docs/07 §1): accept a client UUID, otherwise generate one.
  app.use((req, res, next) => {
    const presented = req.get('x-request-id');
    req.requestId = presented && isUuid(presented) ? presented : randomUUID();
    req.ipHash = pseudonymize(config.sessionSecret, 'ip', req.ip ?? 'unknown');
    res.setHeader('X-Request-Id', req.requestId);
    next();
  });

  // Security headers (SEC-013). Inline styles are allowed for component positioning; scripts are not.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      strictTransportSecurity: config.strict
        ? { maxAge: 31_536_000, includeSubDomains: true }
        : false,
      referrerPolicy: { policy: 'same-origin' },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    next();
  });

  // Access log: route pattern (never raw IDs), status, duration, pseudonymous user/workspace (SEC-020).
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const locals = res.locals as { routePattern?: string; workspaceId?: string };
      logger.info(
        {
          requestId: req.requestId,
          method: req.method,
          route: locals.routePattern ?? (req.path.startsWith('/health') ? req.path : 'unmatched'),
          status: res.statusCode,
          durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n),
          userRef: req.auth
            ? pseudonymize(config.sessionSecret, 'user', req.auth.user.id)
            : undefined,
          workspaceRef: locals.workspaceId
            ? pseudonymize(config.sessionSecret, 'workspace', locals.workspaceId)
            : undefined,
          ipRef: req.ipHash,
        },
        'request',
      );
    });
    next();
  });

  // Health (NFR-008): no version, host or dependency detail in the body.
  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/health/ready', async (_req, res) => {
    try {
      await deps.db.$queryRaw`SELECT 1`;
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  const limiterHandler: RateLimitOptions['handler'] = (req, res, _next, options) => {
    const reset = (req as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const seconds = reset ? (reset.getTime() - Date.now()) / 1000 : options.windowMs / 1000;
    sendProblem(res, problems.rateLimited(seconds), req.requestId);
  };

  // Rate limits (SEC-004): per IP for everything, per user once signed in, stricter for auth routes.
  const globalLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.rateLimits.globalPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: limiterHandler,
  });
  const userLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.rateLimits.globalPerMinute,
    standardHeaders: false,
    legacyHeaders: false,
    skip: (req) => !req.auth,
    keyGenerator: (req) =>
      req.auth ? `user:${req.auth.user.id}` : ipKeyGenerator(req.ip ?? 'unknown'),
    handler: limiterHandler,
  });
  // Credential, reveal and export limits count in PostgreSQL (R-023): shared by every instance
  // and kept across restarts. The two budgets above stay per process.
  const authLimiter: RequestHandler = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.rateLimits.authPer15Min,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: new PgRateLimitStore(deps.db, `${config.rateLimits.namespace}auth:`),
    handler: limiterHandler,
  });

  const { routes } = buildRoutes(deps);

  // One per-IP budget for every API request, webhooks included (SEC-004), counted once.
  app.use(API_PREFIX, globalLimiter);

  // Provider webhooks (docs/08 §3): their own router, mounted before the JSON parser and the
  // session loader, so the exact bytes reach the signature check and cookies are never read.
  const webhooks = express.Router();
  mountRoutes(
    webhooks,
    routes.filter((route) => route.access.kind === 'webhook'),
    deps,
    { auth: authLimiter, reveal: authLimiter, export: authLimiter },
  );
  app.use(API_PREFIX, webhooks);

  const api = express.Router();
  // JSON only, 256 KB cap (docs/07 §1).
  api.use(
    express.json({
      limit: '256kb',
      strict: true,
      type: ['application/json', 'application/*+json'],
    }),
  );

  // Session loader: attaches req.auth when the cookie maps to a live session. Every request counts
  // as activity except the expiry warning's peek read (GET /auth/session?peek=true), so the warning
  // cannot keep an unattended session alive (DR-017).
  api.use(async (req, _res, next) => {
    const token = parseCookies(req.get('cookie') ?? '')[SESSION_COOKIE];
    if (token) {
      const peek =
        req.method === 'GET' && req.path === '/auth/session' && req.query.peek === 'true';
      const auth = await resolveSession(deps.db, config, token, deps.now(), { touch: !peek });
      if (auth) req.auth = auth;
    }
    next();
  });
  api.use(userLimiter);

  // Contact-detail reveals (T-038): per user, so one account cannot harvest a customer list.
  const revealLimiter: RequestHandler = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.rateLimits.revealPer15Min,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) =>
      req.auth ? `reveal:${req.auth.user.id}` : ipKeyGenerator(req.ip ?? 'unknown'),
    store: new PgRateLimitStore(deps.db, `${config.rateLimits.namespace}reveal:`),
    handler: limiterHandler,
  });
  // CSV exports (FR-052): per user, so repeated bulk downloads are slowed down.
  const exportLimiter: RequestHandler = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.rateLimits.exportPer15Min,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) =>
      req.auth ? `export:${req.auth.user.id}` : ipKeyGenerator(req.ip ?? 'unknown'),
    store: new PgRateLimitStore(deps.db, `${config.rateLimits.namespace}export:`),
    handler: limiterHandler,
  });
  mountRoutes(
    api,
    routes.filter((route) => route.access.kind !== 'webhook'),
    deps,
    { auth: authLimiter, reveal: revealLimiter, export: exportLimiter },
  );
  api.use(() => {
    throw problems.notFound();
  });
  app.use(API_PREFIX, api);
  app.use('/api', (_req) => {
    throw problems.notFound();
  });

  // Production-like single origin: the API serves the built SPA (CSP 'self' covers it).
  if (config.webDistDir) {
    const dist = resolve(config.webDistDir);
    const index = join(dist, 'index.html');
    if (existsSync(index)) {
      app.use(express.static(dist, { index: false, maxAge: '1h', fallthrough: true }));
      app.get('/{*path}', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(index);
      });
    }
  }

  const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
    const requestId = req.requestId ?? randomUUID();
    if (res.headersSent) return;
    if (error instanceof AppError) {
      sendProblem(res, error, requestId);
      return;
    }
    const type = (error as { type?: string }).type;
    if (type === 'entity.too.large') return sendProblem(res, problems.tooLarge(), requestId);
    if (type === 'entity.parse.failed') return sendProblem(res, problems.malformed(), requestId);
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
      return sendProblem(res, problems.unsupportedMediaType(), requestId);
    }
    logger.error(
      {
        requestId,
        err: errorForLog(error),
      },
      'unhandled error',
    );
    sendProblem(res, problems.internal(), requestId);
  };
  app.use(errorHandler);

  return app;
}
