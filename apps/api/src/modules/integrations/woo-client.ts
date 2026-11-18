import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { CheckedTarget } from './ssrf.js';

/**
 * WooCommerce REST client for backfill (FR-047, docs/08 §6, SEC-017). Read-only; never writes back.
 *
 * - Connects only to the SSRF-checked target, to the pinned address.
 * - Never follows redirects; caps response size; connect and total timeouts.
 * - Treats every response as untrusted: callers validate the JSON they get.
 * - Authentication: HTTP Basic over HTTPS (production). Plain HTTP exists only for an allowed
 *   development origin (DR-053 D-3); WooCommerce refuses Basic over HTTP and expects OAuth 1.0a
 *   one-legged signatures there, so that path signs requests (docs/08 RL-01).
 */

export const WOO_LIMITS = {
  connectTimeoutMs: 10_000,
  totalTimeoutMs: 30_000,
  maxResponseBytes: 5 * 1024 * 1024,
  perPage: 50,
  maxRetryAfterMs: 15 * 60_000,
} as const;

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

export interface HttpRequest {
  method: 'GET';
  /** Path and query, starting with `/`. */
  path: string;
  headers: Record<string, string>;
}

/** The network seam. Tests pass a fake; production uses `pinnedTransport`. */
export type Transport = (target: CheckedTarget, request: HttpRequest) => Promise<HttpResponse>;

export type WooErrorKind =
  | 'CREDENTIAL'
  | 'BLOCKED'
  | 'RATE_LIMITED'
  | 'SERVER'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'REDIRECT'
  | 'NOT_FOUND'
  | 'BAD_RESPONSE';

export class WooHttpError extends Error {
  constructor(
    readonly kind: WooErrorKind,
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'WooHttpError';
  }

  /**
   * Worth retrying later (backoff), as opposed to needing an operator. BLOCKED (a 403 that is not
   * WordPress refusing the key, R-042) is retried: a firewall or security plugin may let the next
   * request through, and three failures in a row still open SYNC_FAILURE for a person.
   */
  get transient(): boolean {
    return ['BLOCKED', 'RATE_LIMITED', 'SERVER', 'TIMEOUT', 'NETWORK'].includes(this.kind);
  }
}

/**
 * True when a 403 body is the WordPress REST API refusing the request itself, e.g.
 * `{"code":"woocommerce_rest_cannot_view", …}` or `{"code":"rest_forbidden", …}`: the key exists
 * but lacks the permission. Anything else (an HTML page from a firewall, an empty body, another
 * JSON shape) comes from in front of WordPress and says nothing about the key (R-042).
 */
export function isWordPressRefusal(response: HttpResponse): boolean {
  if (!(response.headers['content-type'] ?? '').includes('json')) return false;
  try {
    const body: unknown = JSON.parse(response.body.toString('utf8'));
    const code = (body as { code?: unknown } | null)?.code;
    return typeof code === 'string' && /^(woocommerce_rest_|rest_)/.test(code);
  } catch {
    return false;
  }
}

/** `Retry-After` as seconds or an HTTP date, capped (docs/08 §6). Undefined when absent/invalid. */
export function parseRetryAfter(value: string | undefined, now: Date): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  let ms: number | undefined;
  if (/^[0-9]+$/.test(trimmed)) ms = Number(trimmed) * 1000;
  else {
    const at = Date.parse(trimmed);
    if (!Number.isNaN(at)) ms = Math.max(0, at - now.getTime());
  }
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  return Math.min(ms, WOO_LIMITS.maxRetryAfterMs);
}

export const pinnedTransport: Transport = (target, request) =>
  new Promise<HttpResponse>((resolve, reject) => {
    const client = target.protocol === 'https:' ? https : http;
    const pinned = target.pinnedAddress;
    const req = client.request(
      {
        method: request.method,
        host: target.hostname,
        port: target.port,
        path: request.path,
        headers: { ...request.headers, host: new URL(target.origin).host },
        servername: target.protocol === 'https:' ? target.hostname : undefined,
        // Connect to the address that passed the SSRF check, never a fresh DNS answer.
        lookup: pinned
          ? (_hostname, options, callback) => {
              const cb = callback as unknown as (
                err: Error | null,
                address: string | { address: string; family: number }[],
                family?: number,
              ) => void;
              if ((options as { all?: boolean }).all)
                cb(null, [{ address: pinned.address, family: pinned.family }]);
              else cb(null, pinned.address, pinned.family);
            }
          : undefined,
        timeout: WOO_LIMITS.connectTimeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > WOO_LIMITS.maxResponseBytes) {
            req.destroy(new WooHttpError('BAD_RESPONSE', 'The store response was too large.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) {
            if (typeof value === 'string') headers[name.toLowerCase()] = value;
            else if (Array.isArray(value)) headers[name.toLowerCase()] = value.join(', ');
          }
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      },
    );
    const total = setTimeout(() => {
      req.destroy(new WooHttpError('TIMEOUT', 'The store did not answer in time.'));
    }, WOO_LIMITS.totalTimeoutMs);
    req.on('timeout', () => {
      req.destroy(new WooHttpError('TIMEOUT', 'The store did not answer in time.'));
    });
    req.on('error', (error) => {
      clearTimeout(total);
      reject(
        error instanceof WooHttpError
          ? error
          : new WooHttpError('NETWORK', 'The store could not be reached.'),
      );
    });
    req.on('close', () => clearTimeout(total));
    req.end();
  });

const enc = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * OAuth 1.0a one-legged signature (HMAC-SHA256), as WooCommerce expects over plain HTTP.
 * Only used for an allowed development origin. Returns the query with the oauth_* parameters.
 */
export function oauth1Query(input: {
  method: string;
  baseUrl: string;
  params: Record<string, string>;
  consumerKey: string;
  consumerSecret: string;
  timestamp: number;
  nonce: string;
}): string {
  const all: Record<string, string> = {
    ...input.params,
    oauth_consumer_key: input.consumerKey,
    oauth_nonce: input.nonce,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: String(input.timestamp),
  };
  const normalized = Object.keys(all)
    .sort()
    .map((key) => `${enc(key)}=${enc(all[key] ?? '')}`)
    .join('&');
  const base = [input.method.toUpperCase(), enc(input.baseUrl), enc(normalized)].join('&');
  // WooCommerce signs with "consumer_secret&" (no token secret in the one-legged flow).
  const signature = createHmac('sha256', `${input.consumerSecret}&`).update(base).digest('base64');
  return `${normalized}&oauth_signature=${enc(signature)}`;
}

export interface WooCredentials {
  consumerKey: string;
  consumerSecret: string;
}

export interface OrdersPage {
  orders: unknown[];
  totalPages: number;
}

export class WooClient {
  constructor(
    private readonly target: CheckedTarget,
    private readonly credentials: WooCredentials,
    private readonly transport: Transport,
    private readonly now: () => Date,
  ) {}

  private async get(path: string, params: Record<string, string>): Promise<HttpResponse> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': 'OrderBridge/0.6 (+backfill; read-only)',
    };
    let query: string;
    if (this.target.protocol === 'https:') {
      headers.authorization = `Basic ${Buffer.from(
        `${this.credentials.consumerKey}:${this.credentials.consumerSecret}`,
        'utf8',
      ).toString('base64')}`;
      query = new URLSearchParams(params).toString();
    } else {
      query = oauth1Query({
        method: 'GET',
        baseUrl: `${this.target.origin}${path}`,
        params,
        consumerKey: this.credentials.consumerKey,
        consumerSecret: this.credentials.consumerSecret,
        timestamp: Math.floor(this.now().getTime() / 1000),
        nonce: randomBytes(16).toString('hex'),
      });
    }
    const response = await this.transport(this.target, {
      method: 'GET',
      path: `${path}?${query}`,
      headers,
    });
    if (response.status >= 300 && response.status < 400) {
      throw new WooHttpError(
        'REDIRECT',
        'The store answered with a redirect, which is not followed.',
        response.status,
      );
    }
    if (response.status === 401 || (response.status === 403 && isWordPressRefusal(response))) {
      throw new WooHttpError('CREDENTIAL', 'The store refused the API key.', response.status);
    }
    if (response.status === 403) {
      throw new WooHttpError(
        'BLOCKED',
        'The store answered 403 without a WooCommerce permission error; a firewall or security plugin may be blocking the request.',
        403,
      );
    }
    if (response.status === 404) {
      throw new WooHttpError(
        'NOT_FOUND',
        'The store has no WooCommerce REST API at this address.',
        404,
      );
    }
    if (response.status === 429) {
      throw new WooHttpError(
        'RATE_LIMITED',
        'The store asked us to slow down.',
        429,
        parseRetryAfter(response.headers['retry-after'], this.now()),
      );
    }
    if (response.status === 408 || response.status >= 500) {
      throw new WooHttpError(
        'SERVER',
        `The store answered ${response.status}.`,
        response.status,
        parseRetryAfter(response.headers['retry-after'], this.now()),
      );
    }
    if (response.status !== 200) {
      throw new WooHttpError(
        'BAD_RESPONSE',
        `The store answered ${response.status}.`,
        response.status,
      );
    }
    return response;
  }

  private static json(response: HttpResponse): unknown {
    const type = response.headers['content-type'] ?? '';
    if (!type.includes('json'))
      throw new WooHttpError('BAD_RESPONSE', 'The store did not answer with JSON.');
    try {
      return JSON.parse(response.body.toString('utf8'));
    } catch {
      throw new WooHttpError('BAD_RESPONSE', 'The store answered with malformed JSON.');
    }
  }

  /** Read access check used when connecting (FR-045). */
  async testAccess(): Promise<void> {
    const response = await this.get('/wp-json/wc/v3/orders', { per_page: '1' });
    if (!Array.isArray(WooClient.json(response))) {
      throw new WooHttpError('BAD_RESPONSE', 'The store answered in an unexpected shape.');
    }
  }

  /** One page of orders modified after `modifiedAfter`, oldest first (docs/08 §3 step 9). */
  async ordersPage(modifiedAfter: Date, page: number): Promise<OrdersPage> {
    const response = await this.get('/wp-json/wc/v3/orders', {
      modified_after: modifiedAfter.toISOString().replace(/\.\d{3}Z$/, ''),
      dates_are_gmt: 'true',
      orderby: 'modified',
      order: 'asc',
      per_page: String(WOO_LIMITS.perPage),
      page: String(page),
    });
    const body = WooClient.json(response);
    if (!Array.isArray(body) || body.length > WOO_LIMITS.perPage) {
      throw new WooHttpError('BAD_RESPONSE', 'The store answered in an unexpected shape.');
    }
    const total = Number(response.headers['x-wp-totalpages'] ?? '1');
    return {
      orders: body,
      totalPages: Number.isInteger(total) && total >= 0 && total <= 100_000 ? total : 1,
    };
  }
}
