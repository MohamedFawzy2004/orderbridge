import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { BackfillContext, IntegrationNet } from '../../src/modules/integrations/index.js';
import type { HttpRequest, HttpResponse } from '../../src/modules/integrations/woo-client.js';
import type { Client, TestApp } from './harness.js';

/**
 * M6 test helpers: a fictional WooCommerce store behind an injected network seam (no real DNS or
 * HTTP), signed webhook deliveries and order payloads. Every store host is a reserved `.example`
 * name and every value is invented.
 */

export const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}`;
export const key = () => ({ 'Idempotency-Key': randomUUID() });

export const randomCk = () => `ck_${randomBytes(20).toString('hex')}`;
export const randomCs = () => `cs_${randomBytes(20).toString('hex')}`;
export const randomWebhookSecret = () => randomBytes(24).toString('base64url');

export interface FakeStore {
  net: IntegrationNet;
  /** Credentials the store accepts (Basic auth); anything else gets 401. */
  accept: { consumerKey: string; consumerSecret: string };
  /** Orders served by the orders endpoint, oldest modified first. */
  orders: Record<string, unknown>[];
  requests: HttpRequest[];
  /** Overrides the next responses (FIFO), e.g. a 429 or a 503. */
  queued: Partial<HttpResponse>[];
  addresses: string[];
}

/** A store on a public address that answers like WooCommerce REST v3 (documented shape). */
export function fakeStore(): FakeStore {
  const store: FakeStore = {
    accept: { consumerKey: randomCk(), consumerSecret: randomCs() },
    orders: [],
    requests: [],
    queued: [],
    addresses: ['93.184.215.14'],
    net: {
      resolve: async () =>
        store.addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
      transport: async (_target, req) => {
        const expected = `Basic ${Buffer.from(`${store.accept.consumerKey}:${store.accept.consumerSecret}`).toString('base64')}`;
        const own = req.headers.authorization === expected;
        // Requests from other tests' connections (stale jobs) are refused and not recorded, so
        // they never consume this store's queued responses or appear in its request log.
        if (own) store.requests.push(req);
        const next = own ? store.queued.shift() : undefined;
        if (next) {
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: Buffer.from('[]'),
            ...next,
          };
        }
        if (!own) {
          return {
            status: 401,
            headers: { 'content-type': 'application/json' },
            body: Buffer.from('{"code":"woocommerce_rest_cannot_view"}'),
          };
        }
        const url = new URL(req.path, 'https://store.example');
        const perPage = Number(url.searchParams.get('per_page') ?? '10');
        const page = Number(url.searchParams.get('page') ?? '1');
        const after = url.searchParams.get('modified_after');
        // WooCommerce sorts by modification time as asked (orderby=modified, order=asc).
        const matching = store.orders
          .filter((order) => !after || String(order.date_modified_gmt) > after)
          .sort((a, b) => String(a.date_modified_gmt).localeCompare(String(b.date_modified_gmt)));
        const slice = matching.slice((page - 1) * perPage, page * perPage);
        return {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=UTF-8',
            'x-wp-total': String(matching.length),
            'x-wp-totalpages': String(Math.max(1, Math.ceil(matching.length / perPage))),
          },
          body: Buffer.from(JSON.stringify(slice)),
        };
      },
    },
  };
  return store;
}

let storeCounter = 0;
export const storeUrl = () =>
  `https://store-${process.pid}-${++storeCounter}-${randomUUID().slice(0, 6)}.example`;

export async function connectStore(
  owner: Client,
  workspaceId: string,
  store: FakeStore,
  overrides: Record<string, unknown> = {},
) {
  const webhookSecret = randomWebhookSecret();
  const res = await owner.post(
    `${base(workspaceId)}/integrations/woocommerce`,
    {
      name: 'Fictional Linen Shop',
      storeUrl: storeUrl(),
      consumerKey: store.accept.consumerKey,
      consumerSecret: store.accept.consumerSecret,
      webhookSecret,
      ...overrides,
    },
    key(),
  );
  return {
    res,
    webhookSecret,
    integration: res.body?.data as Record<string, unknown> & {
      id: string;
      webhookUrl: string;
      version: number;
    },
  };
}

export function publicIdOf(webhookUrl: string): string {
  return webhookUrl.split('/').pop() ?? '';
}

export const sign = (body: Buffer | string, secret: string) =>
  createHmac('sha256', secret).update(body).digest('base64');

/** Delivers a webhook like WooCommerce does: no cookie, no Origin, signed raw body. */
export function deliver(
  t: TestApp,
  publicId: string,
  body: string | Buffer,
  options: {
    secret?: string;
    signature?: string | null;
    topic?: string;
    contentType?: string;
    /** `null` sends no delivery ID header (T-025). */
    deliveryId?: string | null;
  } = {},
) {
  const raw = typeof body === 'string' ? Buffer.from(body) : body;
  const req = request(t.app)
    .post(`/api/v1/webhooks/woocommerce/${publicId}`)
    .set('Content-Type', options.contentType ?? 'application/json')
    .set('X-WC-Webhook-Topic', options.topic ?? 'order.updated')
    .set('X-WC-Webhook-Resource', 'order')
    .set('X-WC-Webhook-Event', 'updated')
    .set('X-WC-Webhook-ID', '7');
  if (options.deliveryId !== null) {
    req.set('X-WC-Webhook-Delivery-ID', options.deliveryId ?? randomBytes(16).toString('hex'));
  }
  const signature =
    options.signature === undefined
      ? options.secret
        ? sign(raw, options.secret)
        : null
      : options.signature;
  if (signature) req.set('X-WC-Webhook-Signature', signature);
  // Send the exact bytes as text: superagent would re-serialize a Buffer under a JSON content type.
  return req.send(raw.toString('utf8'));
}

/** A fictional WooCommerce order (REST v3 / webhook payload shape). */
export function wooOrder(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
    shipping: {},
    line_items: [
      { name: 'Linen shirt', sku: 'FX-SHIRT', quantity: 2, subtotal: '600.00' },
      { name: 'Canvas bag', sku: '', quantity: 1, subtotal: '700.50' },
    ],
    fee_lines: [],
    ...overrides,
  };
}

/** What a worker needs to run this store's backfills (the test's own key and network seam). */
export function backfillContext(t: TestApp, store: FakeStore): BackfillContext {
  return {
    keys: t.config.integrations.keys,
    devAllowedOrigins: t.config.integrations.devAllowedOrigins,
    net: store.net,
  };
}

/** Formats a time as WooCommerce's `date_modified_gmt` (no zone, seconds precision). */
export const wooGmt = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, '');
