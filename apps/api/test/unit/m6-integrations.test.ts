import { readFileSync } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';
import { SecretBoxError, openSecret, sealSecret } from '../../src/infra/secret-box.js';
import {
  UnsafeUrlError,
  checkStoreTarget,
  isPublicAddress,
  normalizeStoreUrl,
  type CheckedTarget,
  type Resolver,
} from '../../src/modules/integrations/ssrf.js';
import {
  WOO_LIMITS,
  WooClient,
  WooHttpError,
  oauth1Query,
  parseRetryAfter,
  pinnedTransport,
  type HttpResponse,
  type Transport,
} from '../../src/modules/integrations/woo-client.js';
import {
  commercialContentChanged,
  governorateName,
  normalizeWooOrder,
  parseWooGmt,
  wooResourceFacts,
  wooStatusIntent,
  type NormalizedWooOrder,
} from '../../src/modules/integrations/woo-order.js';

/** All data below is fictional; the store hosts use reserved `.example` / `.invalid` names. */

// ------------------------------------------------------------------------------------------------
// Secrets at rest (SEC-018)
// ------------------------------------------------------------------------------------------------

const key = () => randomBytes(32);
const ctx = { workspaceId: 'ws-1', integrationId: 'int-1', kind: 'CONSUMER_SECRET' };

describe('integration secret box (SEC-018)', () => {
  const keys = {
    current: 2,
    byVersion: new Map([
      [1, key()],
      [2, key()],
    ]),
  };

  it('round-trips and never repeats a nonce', () => {
    const a = sealSecret(keys, ctx, 'cs_fictional_secret');
    const b = sealSecret(keys, ctx, 'cs_fictional_secret');
    expect(a.keyVersion).toBe(2);
    expect(a.ciphertext).toMatch(/^v2\./);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.ciphertext).not.toContain('cs_fictional');
    expect(openSecret(keys, ctx, a.ciphertext)).toBe('cs_fictional_secret');
  });

  it('refuses a tampered ciphertext or tag', () => {
    const { ciphertext } = sealSecret(keys, ctx, 'value');
    const parts = ciphertext.split('.');
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    for (const index of [1, 2, 3]) {
      const copy = [...parts];
      copy[index] = flip(copy[index] ?? '');
      expect(() => openSecret(keys, ctx, copy.join('.'))).toThrow(SecretBoxError);
    }
  });

  it('binds the value to its workspace, integration and kind (copying a row does not decrypt)', () => {
    const { ciphertext } = sealSecret(keys, ctx, 'value');
    for (const other of [
      { ...ctx, workspaceId: 'ws-2' },
      { ...ctx, integrationId: 'int-2' },
      { ...ctx, kind: 'WEBHOOK_SECRET' },
    ]) {
      expect(() => openSecret(keys, other, ciphertext)).toThrow(SecretBoxError);
    }
  });

  it('opens values sealed under a previous key version; refuses an unknown version', () => {
    const old = sealSecret({ current: 1, byVersion: keys.byVersion }, ctx, 'old');
    expect(openSecret(keys, ctx, old.ciphertext)).toBe('old');
    const onlyNew = { current: 2, byVersion: new Map([[2, keys.byVersion.get(2)!]]) };
    expect(() => openSecret(onlyNew, ctx, old.ciphertext)).toThrow(/version 1/);
    expect(() => openSecret(keys, ctx, 'not-a-secret')).toThrow(SecretBoxError);
  });
});

describe('integration configuration (DR-053 D-3)', () => {
  const base = {
    APP_ENV: 'production',
    DATABASE_URL: 'postgresql://ob_app:Xk2f9qLm@db.internal:5432/orderbridge', // secret-scan: allow (fictional)
    SESSION_SECRET: randomBytes(32).toString('base64url'),
    APP_ORIGINS: 'https://app.orderbridge.invalid',
    PUBLIC_APP_URL: 'https://app.orderbridge.invalid',
    COOKIE_SECURE: 'true',
    MAIL_TRANSPORT: 'disabled',
  };
  const problems = (env: Record<string, string>) => {
    try {
      loadConfig(env);
      return [];
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
  };

  it('refuses the development SSRF exception outside development and test', () => {
    expect(
      problems({ ...base, INTEGRATION_DEV_ALLOWED_ORIGINS: 'http://localhost:8090' }).join(),
    ).toMatch(/INTEGRATION_DEV_ALLOWED_ORIGINS/);
  });

  it('refuses a key that is not 32 bytes and accepts versioned previous keys', () => {
    expect(problems({ ...base, INTEGRATION_ENCRYPTION_KEY: 'short' }).join()).toMatch(
      /INTEGRATION_ENCRYPTION_KEY/,
    );
    const config = loadConfig({
      ...base,
      INTEGRATION_ENCRYPTION_KEY: key().toString('base64url'),
      INTEGRATION_ENCRYPTION_KEY_VERSION: '3',
      INTEGRATION_ENCRYPTION_PREVIOUS_KEYS: `2:${key().toString('base64url')}`,
    });
    expect(config.integrations.keys?.current).toBe(3);
    expect([...(config.integrations.keys?.byVersion.keys() ?? [])].sort()).toEqual([2, 3]);
    expect(config.integrations.devAllowedOrigins).toEqual([]);
  });

  it('runs without a key (integrations then report "not configured")', () => {
    expect(loadConfig(base).integrations.keys).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------
// SSRF guard (T-031, SEC-017)
// ------------------------------------------------------------------------------------------------

const answers =
  (...list: string[]): Resolver =>
  async () =>
    list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

async function unsafeCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ACCEPTED';
  } catch (error) {
    if (error instanceof UnsafeUrlError) return error.code;
    throw error;
  }
}

describe('T-031 store URL guard (SSRF)', () => {
  it.each([
    ['not a url', 'URL_INVALID'],
    ['http://shop.example.com', 'URL_NOT_HTTPS'],
    ['ftp://shop.example.com', 'URL_NOT_HTTPS'],
    ['https://user:pw@shop.example.com', 'URL_HAS_CREDENTIALS'],
    ['https://shop.example.com/wp', 'URL_HAS_PATH'],
    ['https://shop.example.com/?a=1', 'URL_HAS_PATH'],
    ['https://shop.example.com/#x', 'URL_HAS_PATH'],
    ['https://127.0.0.1', 'URL_IP_LITERAL'],
    ['https://[::1]', 'URL_IP_LITERAL'],
    ['https://2130706433', 'URL_IP_LITERAL'], // decimal IPv4, normalized by WHATWG URL to 127.0.0.1
    ['https://localhost', 'URL_IP_LITERAL'],
    ['https://shop.example.com:8443', 'URL_PORT'],
  ])('rejects %s (%s)', (input, code) => {
    expect(() => normalizeStoreUrl(input, [])).toThrow(
      expect.objectContaining({ code }) as unknown as Error,
    );
  });

  it('normalizes a store address to its origin', () => {
    expect(normalizeStoreUrl(' https://Shop.Example.com/ ', [])).toBe('https://shop.example.com');
  });

  it.each([
    '10.1.2.3',
    '127.0.0.1',
    '169.254.169.254', // cloud metadata
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a00:1',
    '::127.0.0.1', // IPv4-compatible
    '::7f00:1',
    '::a9fe:a9fe',
    '64:ff9b:1::a00:1', // local-use NAT64
    '2002:7f00:1::1', // 6to4 of 127.0.0.1
    '2002:a9fe:a9fe::1', // 6to4 of the metadata address
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', // Teredo
  ])('treats %s as not public', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c', '::ffff:5db8:d70e'])(
    'treats %s as public',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it('refuses when any resolved address is private, and when DNS fails', async () => {
    const url = 'https://shop.example.com';
    expect(await unsafeCode(checkStoreTarget(url, [], answers('93.184.215.14', '10.0.0.5')))).toBe(
      'ADDRESS_NOT_PUBLIC',
    );
    expect(await unsafeCode(checkStoreTarget(url, [], answers('169.254.169.254')))).toBe(
      'ADDRESS_NOT_PUBLIC',
    );
    expect(await unsafeCode(checkStoreTarget(url, [], answers()))).toBe('DNS_FAILED');
    expect(
      await unsafeCode(
        checkStoreTarget(url, [], async () => {
          throw new Error('ENOTFOUND');
        }),
      ),
    ).toBe('DNS_FAILED');
  });

  it('pins the checked address', async () => {
    const target = await checkStoreTarget('https://shop.example.com', [], answers('93.184.215.14'));
    expect(target).toMatchObject({
      origin: 'https://shop.example.com',
      protocol: 'https:',
      port: 443,
      pinnedAddress: { address: '93.184.215.14', family: 4 },
      devException: false,
    });
  });

  it('honours only exact development origins', async () => {
    const dev = ['http://localhost:8090'];
    const target = await checkStoreTarget('http://localhost:8090', dev, answers());
    expect(target).toMatchObject({ devException: true, protocol: 'http:', port: 8090 });
    expect(target.pinnedAddress).toBeUndefined();
    expect(await unsafeCode(checkStoreTarget('http://localhost:8091', dev, answers()))).toBe(
      'URL_NOT_HTTPS',
    );
  });
});

// ------------------------------------------------------------------------------------------------
// WooCommerce REST client (docs/08 §6) against a local fake server
// ------------------------------------------------------------------------------------------------

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
let handler: Handler = (_req, res) => res.end();
let hits = 0;
let server: http.Server;
let port = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits += 1;
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** A host name that does not resolve: the request only works because the address is pinned. */
const pinnedLocal = (): CheckedTarget => ({
  origin: `http://rebind-check.invalid:${port}`,
  hostname: 'rebind-check.invalid',
  protocol: 'http:',
  port,
  pinnedAddress: { address: '127.0.0.1', family: 4 },
  devException: false,
});
const creds = { consumerKey: 'ck_fictional', consumerSecret: 'cs_fictional' };
const now = () => new Date('2026-11-15T12:00:00Z');

describe('T-031 pinned transport (DNS rebinding, redirects, size)', () => {
  it('connects to the checked address, never a fresh DNS answer', async () => {
    let host = '';
    handler = (req, res) => {
      host = req.headers.host ?? '';
      res.setHeader('content-type', 'application/json');
      res.end('[]');
    };
    await new WooClient(pinnedLocal(), creds, pinnedTransport, now).testAccess();
    expect(host).toBe(`rebind-check.invalid:${port}`);
  });

  it('does not follow a redirect (one request, REDIRECT error)', async () => {
    hits = 0;
    handler = (_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', 'http://169.254.169.254/latest/meta-data/');
      res.end();
    };
    const error = await new WooClient(pinnedLocal(), creds, pinnedTransport, now)
      .testAccess()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WooHttpError);
    expect((error as WooHttpError).kind).toBe('REDIRECT');
    expect(hits).toBe(1);
  });

  it('stops reading a response larger than the cap', async () => {
    const chunk = Buffer.alloc(1024 * 1024, 32);
    handler = (_req, res) => {
      res.on('error', () => undefined); // the client hangs up mid-body, by design
      res.setHeader('content-type', 'application/json');
      for (let i = 0; i < 6; i += 1) res.write(chunk);
      res.end();
    };
    const error = await new WooClient(pinnedLocal(), creds, pinnedTransport, now)
      .testAccess()
      .catch((e: unknown) => e);
    expect((error as WooHttpError).kind).toBe('BAD_RESPONSE');
    expect(WOO_LIMITS.maxResponseBytes).toBe(5 * 1024 * 1024);
  });

  it('gives up on a store that accepts the request and never finishes (T-029 timeout)', async () => {
    let answered = false;
    let settled = false;
    handler = (_req, res) => {
      res.on('error', () => undefined); // the client hangs up, by design
      res.setHeader('content-type', 'application/json');
      res.write('['); // headers and one byte, then nothing more
      answered = true;
    };
    // Only the total-time timer is faked; sockets and the server run normally.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const pending = new WooClient(pinnedLocal(), creds, pinnedTransport, now)
        .testAccess()
        .catch((e: unknown) => e)
        .finally(() => {
          settled = true;
        });
      while (!answered) await new Promise((resolve) => setImmediate(resolve));
      vi.advanceTimersByTime(WOO_LIMITS.totalTimeoutMs - 1);
      await new Promise((resolve) => setImmediate(resolve));
      expect(settled).toBe(false); // still waiting one millisecond before the limit
      vi.advanceTimersByTime(1);
      const error = await pending;
      expect(error).toBeInstanceOf(WooHttpError);
      expect((error as WooHttpError).kind).toBe('TIMEOUT');
      expect((error as WooHttpError).transient).toBe(true);
      expect(WOO_LIMITS.totalTimeoutMs).toBe(30_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports an unreachable store as a transient network error', async () => {
    const closed: CheckedTarget = { ...pinnedLocal(), port: 1 };
    const error = await new WooClient(closed, creds, pinnedTransport, now)
      .testAccess()
      .catch((e: unknown) => e);
    expect((error as WooHttpError).kind).toBe('NETWORK');
    expect((error as WooHttpError).transient).toBe(true);
  });
});

const httpsTarget: CheckedTarget = {
  origin: 'https://shop.example.com',
  hostname: 'shop.example.com',
  protocol: 'https:',
  port: 443,
  pinnedAddress: { address: '93.184.215.14', family: 4 },
  devException: false,
};

function fake(
  response: Partial<HttpResponse>,
  seen: { path?: string; headers?: Record<string, string> } = {},
): Transport {
  return async (_target, request) => {
    seen.path = request.path;
    seen.headers = request.headers;
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('[]'),
      ...response,
    };
  };
}

describe('WooCommerce client responses (FR-047, docs/08 §6)', () => {
  it('uses Basic auth over HTTPS only, with read-only query parameters', async () => {
    const seen: { path?: string; headers?: Record<string, string> } = {};
    const page = await new WooClient(
      httpsTarget,
      creds,
      fake({ headers: { 'content-type': 'application/json', 'x-wp-totalpages': '3' } }, seen),
      now,
    ).ordersPage(new Date('2026-11-15T10:00:00.123Z'), 2);
    expect(page.totalPages).toBe(3);
    expect(seen.headers?.authorization).toBe(
      `Basic ${Buffer.from('ck_fictional:cs_fictional').toString('base64')}`,
    );
    const query = new URLSearchParams(seen.path?.split('?')[1]);
    expect(query.get('modified_after')).toBe('2026-11-15T10:00:00');
    expect(query.get('dates_are_gmt')).toBe('true');
    expect(query.get('orderby')).toBe('modified');
    expect(query.get('order')).toBe('asc');
    expect(query.get('page')).toBe('2');
    expect(seen.path).not.toContain('consumer_secret');
  });

  it('signs plain-HTTP development requests with OAuth 1.0a and sends no Basic header', async () => {
    const seen: { path?: string; headers?: Record<string, string> } = {};
    const devTarget: CheckedTarget = {
      origin: 'http://localhost:8090',
      hostname: 'localhost',
      protocol: 'http:',
      port: 8090,
      devException: true,
    };
    await new WooClient(devTarget, creds, fake({}, seen), now).testAccess();
    expect(seen.headers?.authorization).toBeUndefined();
    const query = new URLSearchParams(seen.path?.split('?')[1]);
    expect(query.get('oauth_consumer_key')).toBe('ck_fictional');
    expect(query.get('oauth_signature_method')).toBe('HMAC-SHA256');
    expect(query.get('oauth_timestamp')).toBe(String(Date.parse('2026-11-15T12:00:00Z') / 1000));
    expect(query.get('oauth_signature')).toBeTruthy();
  });

  it('computes the OAuth 1.0a signature over the sorted, encoded parameters', () => {
    const query = oauth1Query({
      method: 'get',
      baseUrl: 'http://localhost:8090/wp-json/wc/v3/orders',
      params: { per_page: '1', a: "x y!'" },
      consumerKey: 'ck',
      consumerSecret: 'cs',
      timestamp: 1700000000,
      nonce: 'n1',
    });
    const normalized =
      'a=x%20y%21%27&oauth_consumer_key=ck&oauth_nonce=n1&oauth_signature_method=HMAC-SHA256&oauth_timestamp=1700000000&per_page=1';
    const base = `GET&${encodeURIComponent('http://localhost:8090/wp-json/wc/v3/orders')}&${encodeURIComponent(normalized)}`;
    const expected = createHmac('sha256', 'cs&').update(base).digest('base64');
    expect(query).toBe(`${normalized}&oauth_signature=${encodeURIComponent(expected)}`);
  });

  it.each([
    [401, 'CREDENTIAL', false],
    // R-042: a bare 403 (no WordPress error code) is a firewall, not the key.
    [403, 'BLOCKED', true],
    [404, 'NOT_FOUND', false],
    [429, 'RATE_LIMITED', true],
    [500, 'SERVER', true],
    [503, 'SERVER', true],
    [408, 'SERVER', true],
    [400, 'BAD_RESPONSE', false],
    [301, 'REDIRECT', false],
  ] as const)('maps HTTP %i to %s (transient %s)', async (status, kind, transient) => {
    const error = await new WooClient(httpsTarget, creds, fake({ status }), now)
      .testAccess()
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ kind, status });
    expect((error as WooHttpError).transient).toBe(transient);
  });

  it.each([
    [
      'application/json; charset=UTF-8',
      '{"code":"woocommerce_rest_cannot_view","data":{"status":403}}',
      'CREDENTIAL',
    ],
    ['application/json', '{"code":"rest_forbidden"}', 'CREDENTIAL'],
    ['text/html', '<html>Access denied</html>', 'BLOCKED'],
    ['application/json', '{"error":"blocked by policy"}', 'BLOCKED'],
    ['application/json', '{"code":"waf_denied"}', 'BLOCKED'],
    ['application/json', '[', 'BLOCKED'],
    ['text/plain', '{"code":"woocommerce_rest_cannot_view"}', 'BLOCKED'],
  ] as const)('R-042: a 403 with %s body %s is %s', async (type, body, kind) => {
    const error = await new WooClient(
      httpsTarget,
      creds,
      fake({ status: 403, headers: { 'content-type': type }, body: Buffer.from(body) }),
      now,
    )
      .testAccess()
      .catch((e: unknown) => e as WooHttpError);
    expect(error).toMatchObject({ kind, status: 403 });
  });

  it('honours Retry-After on 429, capped at 15 minutes', async () => {
    const error = await new WooClient(
      httpsTarget,
      creds,
      fake({ status: 429, headers: { 'retry-after': '120' } }),
      now,
    )
      .testAccess()
      .catch((e: unknown) => e as WooHttpError);
    expect((error as WooHttpError).retryAfterMs).toBe(120_000);
    expect(parseRetryAfter('86400', now())).toBe(15 * 60_000);
    expect(parseRetryAfter('Sun, 15 Nov 2026 12:01:00 GMT', now())).toBe(60_000);
    expect(parseRetryAfter('soon', now())).toBeUndefined();
    expect(parseRetryAfter(undefined, now())).toBeUndefined();
  });

  it('refuses non-JSON, malformed JSON and unexpected shapes', async () => {
    for (const response of [
      { headers: { 'content-type': 'text/html' }, body: Buffer.from('<html>') },
      { body: Buffer.from('[') },
      { body: Buffer.from('{"orders":[]}') },
      { body: Buffer.from(JSON.stringify(Array.from({ length: 51 }, () => ({})))) },
    ]) {
      const error = await new WooClient(httpsTarget, creds, fake(response), now)
        .ordersPage(new Date(0), 1)
        .catch((e: unknown) => e);
      expect((error as WooHttpError).kind).toBe('BAD_RESPONSE');
    }
  });

  it('treats a missing or absurd total-pages header as one page', async () => {
    for (const value of [undefined, 'abc', '-1', '1e9']) {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (value) headers['x-wp-totalpages'] = value;
      const page = await new WooClient(httpsTarget, creds, fake({ headers }), now).ordersPage(
        new Date(0),
        1,
      );
      expect(page.totalPages).toBe(1);
    }
  });
});

// ------------------------------------------------------------------------------------------------
// Order normalizer (DR-016 / D-1, D-4)
// ------------------------------------------------------------------------------------------------

/** A fictional WooCommerce order in the documented REST v3 shape (INT-WOO-V01 checks it live). */
function wooOrder(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 5001,
    status: 'processing',
    currency: 'EGP',
    date_created_gmt: '2026-11-15T08:00:00',
    date_modified_gmt: '2026-11-15T08:05:00',
    payment_method: 'cod',
    customer_id: 42,
    total: '1250.50',
    total_tax: '0.00',
    shipping_total: '50.00',
    discount_total: '100.00',
    billing: {
      first_name: 'Nour',
      last_name: 'Fictional',
      phone: '01000000123',
      address_1: '1 Example Street',
      city: 'Nasr City',
      state: 'Cairo',
      country: 'EG',
    },
    shipping: { first_name: '', last_name: '', address_1: '', city: '', state: '' },
    line_items: [
      { name: 'Linen shirt', sku: 'FX-SHIRT', quantity: 2, subtotal: '600.00' },
      { name: 'Canvas bag', sku: '', quantity: 1, subtotal: '700.50' },
    ],
    fee_lines: [],
    ...overrides,
  };
}

function ok(payload: unknown): NormalizedWooOrder {
  const result = normalizeWooOrder(payload);
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.detail}`);
  return result.order;
}

function reason(payload: unknown): string {
  const result = normalizeWooOrder(payload);
  return result.ok ? 'OK' : result.reason;
}

describe('WooCommerce order normalizer (D-4)', () => {
  it('maps a COD order exactly into piasters', () => {
    const order = ok(wooOrder());
    expect(order).toMatchObject({
      externalId: '5001',
      sourceStatus: 'processing',
      intent: { kind: 'SET', status: 'CONFIRMED' },
      paymentMethod: 'COD',
      currency: 'EGP',
      itemsSubtotalMinor: 130050n,
      shippingChargedToCustomerMinor: 5000n,
      discountMinor: 10000n,
      codAmountDueMinor: 125050n,
      prepaidAmountMinor: 0n,
    });
    expect(order.items).toEqual([
      { lineNo: 1, sku: 'FX-SHIRT', name: 'Linen shirt', quantity: 2, unitPriceMinor: 30000n },
      { lineNo: 2, sku: null, name: 'Canvas bag', quantity: 1, unitPriceMinor: 70050n },
    ]);
    expect(order.customer).toEqual({
      externalCustomerId: '42',
      name: 'Nour Fictional',
      phone: '01000000123',
      address: { line1: '1 Example Street', city: 'Nasr City', governorate: 'Cairo' },
    });
    expect(order.createdAt.toISOString()).toBe('2026-11-15T08:00:00.000Z');
    expect(order.projectionSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('treats any non-COD payment method as prepaid; a guest has no customer ID', () => {
    const order = ok(wooOrder({ payment_method: 'paymob_card', customer_id: 0 }));
    expect(order.paymentMethod).toBe('PREPAID');
    expect(order.prepaidAmountMinor).toBe(125050n);
    expect(order.codAmountDueMinor).toBe(0n);
    expect(order.customer.externalCustomerId).toBeNull();
  });

  it('prefers the shipping address and keeps billing as the fallback', () => {
    const order = ok(
      wooOrder({
        shipping: { first_name: 'Omar', last_name: 'Sample', city: 'Giza', state: 'Giza' },
      }),
    );
    expect(order.customer.name).toBe('Omar Sample');
    expect(order.customer.address).toEqual({
      line1: '1 Example Street',
      city: 'Giza',
      governorate: 'Giza',
    });
  });

  it('quarantines non-EGP orders and never converts them', () => {
    expect(reason(wooOrder({ currency: 'USD' }))).toBe('UNSUPPORTED_CURRENCY');
  });

  it.each([
    [{ total: '1250.505' }, 'INVALID_AMOUNT'],
    [{ total: '-5.00' }, 'INVALID_AMOUNT'],
    [{ total: '1.2e3' }, 'INVALID_AMOUNT'],
    [{ shipping_total: '50.001' }, 'INVALID_AMOUNT'],
    [{ total_tax: '10.00', total: '1260.50' }, 'UNSUPPORTED_TOTALS'],
    // Tax or fee lines are refused even when the remaining figures happen to reconcile.
    [{ total_tax: '10.00' }, 'UNSUPPORTED_TOTALS'],
    [{ fee_lines: [{ name: 'Gift wrap', total: '0.00' }] }, 'UNSUPPORTED_TOTALS'],
    [{ fee_lines: [{ name: 'Gift wrap', total: '5.00' }], total: '1255.50' }, 'UNSUPPORTED_TOTALS'],
    [{ total: '1250.49' }, 'UNSUPPORTED_TOTALS'],
    [{ discount_total: '5000.00', total: '0.00' }, 'UNSUPPORTED_TOTALS'],
    [{ line_items: [] }, 'NO_ITEMS'],
    [
      { line_items: [{ name: 'Odd', sku: '', quantity: 3, subtotal: '100.00' }], total: '50.00' },
      'UNIT_PRICE_NOT_EXACT',
    ],
    [{ line_items: [{ name: 'X', quantity: 0, subtotal: '0.00' }] }, 'MALFORMED_PAYLOAD'],
    [{ line_items: [{ name: 'X', quantity: 1.5, subtotal: '1.00' }] }, 'MALFORMED_PAYLOAD'],
    [{ line_items: [{ name: '   ', quantity: 1, subtotal: '1.00' }] }, 'MALFORMED_PAYLOAD'],
    [{ id: '5001' }, 'MALFORMED_PAYLOAD'],
    [{ status: 'Processing!' }, 'MALFORMED_PAYLOAD'],
    [{ date_modified_gmt: 'yesterday' }, 'MALFORMED_PAYLOAD'],
    [{ billing: { first_name: 'x'.repeat(200) } }, 'FIELD_TOO_LONG'],
  ])('quarantines %j as %s', (overrides, expected) => {
    expect(reason(wooOrder(overrides))).toBe(expected);
  });

  it('quarantines more than 100 lines (the order item limit)', () => {
    const lines = Array.from({ length: 101 }, () => ({ name: 'A', quantity: 1, subtotal: '1.00' }));
    expect(reason(wooOrder({ line_items: lines }))).toBe('TOO_MANY_ITEMS');
  });

  it('rejects a non-object payload', () => {
    expect(reason(null)).toBe('MALFORMED_PAYLOAD');
    expect(reason('[]')).toBe('MALFORMED_PAYLOAD');
  });

  it('strips control characters from text', () => {
    const order = ok(
      wooOrder({
        line_items: [{ name: 'Linen\u0000 shirt\u001b', quantity: 1, subtotal: '1300.50' }],
      }),
    );
    expect(order.items[0]?.name).toBe('Linen shirt');
  });

  it('hashes business content only: date_modified alone does not change it, a status or amount does', () => {
    const base = ok(wooOrder()).projectionSha256;
    expect(ok(wooOrder({ date_modified_gmt: '2026-11-15T09:00:00' })).projectionSha256).toBe(base);
    expect(ok(wooOrder({ status: 'on-hold' })).projectionSha256).not.toBe(base);
    expect(ok(wooOrder({ shipping_total: '60.00', total: '1260.50' })).projectionSha256).not.toBe(
      base,
    );
  });

  it('separates a status-only change from a commercial edit', () => {
    const a = ok(wooOrder());
    expect(commercialContentChanged(a, ok(wooOrder({ status: 'completed' })))).toBe(false);
    expect(
      commercialContentChanged(a, ok(wooOrder({ shipping_total: '60.00', total: '1260.50' }))),
    ).toBe(true);
    expect(
      commercialContentChanged(
        a,
        ok(wooOrder({ billing: { first_name: 'Other', phone: '01000000123' } })),
      ),
    ).toBe(true);
  });

  it('parses WooCommerce GMT dates as UTC and refuses other formats', () => {
    expect(parseWooGmt('2026-11-15T08:00:00')?.toISOString()).toBe('2026-11-15T08:00:00.000Z');
    expect(parseWooGmt('2026-11-15T08:00:00Z')?.toISOString()).toBe('2026-11-15T08:00:00.000Z');
    expect(parseWooGmt('2026-11-15T08:00:00+02:00')).toBeNull();
    expect(parseWooGmt('2026-13-40T08:00:00')).toBeNull();
  });
});

describe('real WooCommerce 11.3.0 order (INT-WOO-V01 fixture)', () => {
  const real = JSON.parse(
    readFileSync(
      new URL('../fixtures/woocommerce/order-processing-cod.11.3.0.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;

  it('normalizes the payload a real store sends: COD, piasters, governorate name', () => {
    const order = ok(real);
    expect(order.externalId).toBe('33');
    expect(order.paymentMethod).toBe('COD');
    expect(order.items).toEqual([
      {
        lineNo: 1,
        sku: 'FIC-LANTERN',
        name: 'Fictional Brass Lantern',
        quantity: 1,
        unitPriceMinor: 45000n,
      },
    ]);
    expect(order).toMatchObject({
      currency: 'EGP',
      itemsSubtotalMinor: 45000n,
      shippingChargedToCustomerMinor: 0n,
      discountMinor: 0n,
      codAmountDueMinor: 45000n,
      prepaidAmountMinor: 0n,
      sourceStatus: 'processing',
      intent: { kind: 'SET', status: 'CONFIRMED' },
    });
    expect(order.customer.address).toEqual({
      line1: '12 Example Street, Apt 4',
      city: 'Nasr City',
      governorate: 'Cairo',
    });
  });
});

describe('inbox facts read from an untrusted store object (webhook and backfill)', () => {
  it('keeps a positive safe integer id and a valid GMT time, nothing else', () => {
    expect(wooResourceFacts({ id: 41, date_modified_gmt: '2026-11-15T10:00:00' })).toEqual({
      resourceId: '41',
      modified: new Date('2026-11-15T10:00:00Z'),
    });
    for (const id of [0, -1, 1.5, '41', 2 ** 53, null, undefined]) {
      expect(wooResourceFacts({ id }).resourceId).toBeNull();
    }
    expect(wooResourceFacts({ id: 1, date_modified_gmt: 'yesterday' }).modified).toBeNull();
    expect(wooResourceFacts({ id: 1, date_modified_gmt: 1_700_000_000 }).modified).toBeNull();
    for (const value of [null, [], 'order', 41, [{ id: 41 }]]) {
      expect(wooResourceFacts(value)).toEqual({ resourceId: null, modified: null });
    }
  });
});

describe('Egyptian governorate codes (INT-WOO-V01)', () => {
  it('turns the codes WooCommerce sends for Egypt into names', () => {
    expect(governorateName('EGC', 'EG')).toBe('Cairo');
    expect(governorateName('EGGZ', 'eg')).toBe('Giza');
    expect(governorateName('EGALX', 'EG')).toBe('Alexandria');
  });
  it('passes through names, unknown codes, other countries and inherited keys', () => {
    expect(governorateName('Cairo', 'EG')).toBe('Cairo');
    expect(governorateName('EGXX', 'EG')).toBe('EGXX');
    expect(governorateName('EGC', 'SA')).toBe('EGC');
    expect(governorateName('EGC', null)).toBe('EGC');
    expect(governorateName('toString', 'EG')).toBe('toString');
    expect(governorateName(null, 'EG')).toBeNull();
  });
  it('maps the shipping state with the shipping country', () => {
    const order = ok(
      wooOrder({
        billing: { state: 'EGALX', country: 'EG', phone: '01001234567' },
        shipping: {
          first_name: 'Omar',
          last_name: 'Sample',
          city: 'Nasr City',
          state: 'EGC',
          country: 'EG',
        },
      }),
    );
    expect(order.customer.address.governorate).toBe('Cairo');
  });
});

describe('DR-016 status mapping (D-1)', () => {
  it.each([
    ['pending', 'NOT_INGESTED'],
    ['failed', 'NOT_INGESTED'],
    ['checkout-draft', 'NOT_INGESTED'],
    ['processing', 'SET'],
    ['on-hold', 'SET'],
    ['completed', 'COMPLETED'],
    ['cancelled', 'CANCELLED'],
    ['refunded', 'CANCELLED'],
    ['awaiting-pickup', 'UNMAPPED'],
  ])('%s → %s', (status, kind) => {
    expect(wooStatusIntent(status).kind).toBe(kind);
  });

  it('maps on-hold to ON_HOLD', () => {
    expect(wooStatusIntent('on-hold')).toEqual({ kind: 'SET', status: 'ON_HOLD' });
  });
});
