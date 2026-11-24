/**
 * Fictional demo seed (M8 D-6: FR-053, SEC-028, US-047; DR-058). Fictional data only (CLAUDE.md §1).
 *
 * Builds one fictional merchant workspace by driving the real API in this process, request by
 * request, the way the web app would: five role accounts, orders in every commercial state,
 * shipments fed by a carrier-event CSV, issues in every workflow state, returns and an exchange, a
 * finalized COD statement and a draft one with matched, short and unmatched lines, and a simulated
 * WooCommerce store (`.example` host, injected network, used here only) with a backfill and
 * signed webhooks. Every action leaves its normal audit history. Finally every workspace is marked
 * `is_demo`, which the demo server requires before it starts.
 *
 * Run by `npm run demo:reset` (scripts/demo-reset.mjs), which recreates the `_demo` database,
 * migrates it and passes these variables. Refuses any other database or a non-empty one.
 *   DATABASE_URL            ob_app on the *_demo database
 *   MIGRATOR_DATABASE_URL   ob_migrator on the same database (only to set is_demo)
 *   SESSION_SECRET, INTEGRATION_ENCRYPTION_KEY, DEMO_USER_PASSWORD   from .demo/demo.env
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import type { Express } from 'express';
import { ORDER_IMPORT_TEMPLATE_HEADERS, type Role } from '@orderbridge/contracts';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { BackgroundTasks } from '../src/infra/background.js';
import { createDb, WORKER_DB_ROLE } from '../src/infra/db.js';
import { createLogger } from '../src/infra/logger.js';
import { MemoryMailer } from '../src/infra/mailer.js';
import type { IntegrationNet } from '../src/modules/integrations/index.js';
import type { HttpResponse } from '../src/modules/integrations/woo-client.js';
import { Worker } from '../src/worker/runtime.js';

// ---------------------------------------------------------------------------------------------
// Safety checks: only an empty *_demo database.

function refuse(reason: string): never {
  process.stderr.write(`Demo seed refused: ${reason}\n`);
  process.exit(1);
}

const dbNameOf = (url: string) => {
  try {
    return new URL(url).pathname.slice(1);
  } catch {
    return '';
  }
};
const DEMO_DB = /^[a-z][a-z0-9_]{0,40}_demo$/;
const databaseUrl = process.env.DATABASE_URL ?? '';
const migratorUrl = process.env.MIGRATOR_DATABASE_URL ?? '';
const password = process.env.DEMO_USER_PASSWORD ?? '';
if (!DEMO_DB.test(dbNameOf(databaseUrl))) refuse('DATABASE_URL must name a *_demo database.');
if (dbNameOf(migratorUrl) !== dbNameOf(databaseUrl))
  refuse('MIGRATOR_DATABASE_URL must name the same *_demo database.');
if (password.length < 12) refuse('DEMO_USER_PASSWORD must be at least 12 characters.');

const ORIGIN = 'http://localhost:4173';
const config = loadConfig({
  APP_ENV: 'development',
  DATABASE_URL: databaseUrl,
  SESSION_SECRET: process.env.SESSION_SECRET ?? '',
  INTEGRATION_ENCRYPTION_KEY: process.env.INTEGRATION_ENCRYPTION_KEY ?? '',
  APP_ORIGINS: ORIGIN,
  PUBLIC_APP_URL: ORIGIN,
  COOKIE_SECURE: 'false',
  MAIL_TRANSPORT: 'memory',
  LOG_LEVEL: 'warn',
  // One process sends every request of the seed from one address.
  RATE_LIMIT_GLOBAL_PER_MINUTE: '100000',
  RATE_LIMIT_AUTH_PER_15_MIN: '1000',
  RATE_LIMIT_NAMESPACE: `demo-seed-${randomBytes(4).toString('hex')}`,
});

const db = createDb(databaseUrl);
const workerDb = createDb(databaseUrl, { role: WORKER_DB_ROLE });
const existing = await db.$queryRaw<
  { count: bigint }[]
>`SELECT count(*) AS "count" FROM "workspaces"`;
if ((existing[0]?.count ?? 0n) > 0n) {
  await db.$disconnect();
  await workerDb.$disconnect();
  refuse('the database already holds workspaces. Run `npm run demo:reset` for a fresh one.');
}

// ---------------------------------------------------------------------------------------------
// The simulated WooCommerce store: answers on an injected network, used by this seed only. The
// demo server itself refuses every outbound storefront call (demoIntegrationNet).

const STORE_URL = 'https://nile-crafts-shop.example';
const storeCredentials = {
  consumerKey: `ck_${randomBytes(20).toString('hex')}`,
  consumerSecret: `cs_${randomBytes(20).toString('hex')}`,
};
const storeOrders: Record<string, unknown>[] = [];
const storeNet: IntegrationNet = {
  // 93.184.215.14 is a public documentation-range-like address; nothing is ever sent to it.
  resolve: async () => [{ address: '93.184.215.14', family: 4 }],
  transport: async (_target, req): Promise<HttpResponse> => {
    const expected = `Basic ${Buffer.from(`${storeCredentials.consumerKey}:${storeCredentials.consumerSecret}`).toString('base64')}`;
    if (req.headers.authorization !== expected) {
      return {
        status: 401,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{"code":"woocommerce_rest_cannot_view"}'),
      };
    }
    const url = new URL(req.path, STORE_URL);
    const perPage = Number(url.searchParams.get('per_page') ?? '10');
    const page = Number(url.searchParams.get('page') ?? '1');
    const after = url.searchParams.get('modified_after');
    const matching = storeOrders
      .filter((order) => !after || String(order.date_modified_gmt) > after)
      .sort((a, b) => String(a.date_modified_gmt).localeCompare(String(b.date_modified_gmt)));
    return {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=UTF-8',
        'x-wp-total': String(matching.length),
        'x-wp-totalpages': String(Math.max(1, Math.ceil(matching.length / perPage))),
      },
      body: Buffer.from(JSON.stringify(matching.slice((page - 1) * perPage, page * perPage))),
    };
  },
};

// ---------------------------------------------------------------------------------------------
// The app, in this process, and a worker driven tick by tick.

const logger = createLogger('warn', process.stderr);
/** The seed's clock. Moved back only while raising the issues that are already overdue. */
let clockOffsetMs = 0;
const seedNow = () => new Date(Date.now() + clockOffsetMs);
const mailer = new MemoryMailer();
const background = new BackgroundTasks(logger);
const app: Express = createApp({
  config,
  db,
  logger,
  mailer,
  background,
  now: seedNow,
  integrationNet: storeNet,
});
const worker = new Worker({
  db: workerDb,
  logger,
  now: seedNow,
  workerId: `demo-seed-${randomBytes(3).toString('hex')}`,
  integrations: {
    keys: config.integrations.keys,
    devAllowedOrigins: config.integrations.devAllowedOrigins,
    net: storeNet,
  },
});

/** Runs the worker until this workspace has no unpublished outbox row and no due job. */
async function settle(workspaceId: string) {
  for (let i = 0; i < 300; i += 1) {
    await worker.tick({ forceSweeps: i === 0 });
    const [row] = await db.$queryRaw<{ pending: bigint }[]>`
      SELECT (SELECT count(*) FROM "outbox_events"
               WHERE "workspace_id" = ${workspaceId}::uuid AND "published_at" IS NULL)
           + (SELECT count(*) FROM "jobs"
               WHERE "workspace_id" = ${workspaceId}::uuid AND "status" IN ('QUEUED', 'RUNNING')
                 AND "run_at" <= now()) AS "pending"`;
    if (row?.pending === 0n) return;
  }
  throw new Error('the worker did not settle');
}

type Body = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- API responses are checked by status
type Data = any;

/** A signed-in browser-like client: cookie, Origin, CSRF header and an Idempotency-Key per write. */
class Member {
  readonly agent = request.agent(app);
  csrf = '';
  userId = '';
  constructor(
    readonly email: string,
    readonly displayName: string,
  ) {}

  private async check(res: request.Response, what: string, status: number): Promise<Data> {
    if (res.status !== status) {
      throw new Error(`${what}: expected ${status}, got ${res.status} ${res.text.slice(0, 600)}`);
    }
    return res.body?.data;
  }

  get(path: string): Promise<Data> {
    return this.agent.get(`/api/v1${path}`).then((res) => this.check(res, `GET ${path}`, 200));
  }

  post(path: string, body: Body = {}, status = 200): Promise<Data> {
    return this.agent
      .post(`/api/v1${path}`)
      .set({ Origin: ORIGIN, 'X-OB-CSRF': this.csrf, 'Idempotency-Key': randomUUID() })
      .send(body)
      .then((res) => this.check(res, `POST ${path}`, status));
  }

  put(path: string, body: Body = {}, status = 200): Promise<Data> {
    return this.agent
      .put(`/api/v1${path}`)
      .set({ Origin: ORIGIN, 'X-OB-CSRF': this.csrf, 'Idempotency-Key': randomUUID() })
      .send(body)
      .then((res) => this.check(res, `PUT ${path}`, status));
  }

  upload(path: string, csv: string, status = 201): Promise<Data> {
    return this.agent
      .post(`/api/v1${path}`)
      .set({
        Origin: ORIGIN,
        'X-OB-CSRF': this.csrf,
        'Idempotency-Key': randomUUID(),
        'Content-Type': 'text/csv',
      })
      .send(Buffer.from(csv, 'utf8'))
      .then((res) => this.check(res, `upload ${path}`, status));
  }

  /** Sign-up, email confirmation (link from the in-memory mailbox) and sign-in. */
  async join() {
    const reg = await this.agent
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email: this.email, password, displayName: this.displayName });
    await this.check(reg, `register ${this.email}`, 202);
    await background.drain();
    const token = mailer.lastTo(this.email, 'email_verification')?.link?.split('#token=')[1];
    if (!token) throw new Error(`no verification mail for ${this.email}`);
    const verify = await this.agent
      .post('/api/v1/auth/email-verification/confirm')
      .set('Origin', ORIGIN)
      .send({ token });
    await this.check(verify, `verify ${this.email}`, 200);
    const login = await this.agent
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: this.email, password });
    const data = await this.check(login, `login ${this.email}`, 200);
    this.csrf = data.csrfToken;
    this.userId = data.user.id;
  }
}

// ---------------------------------------------------------------------------------------------
// Fictional content.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const startedAt = Date.now();
const hoursAgo = (hours: number) => new Date(startedAt - hours * HOUR);
const iso = (date: Date) => date.toISOString();
const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

const DOMAIN = 'demo.orderbridge.test';
const PEOPLE: { key: Role; local: string; displayName: string }[] = [
  { key: 'OWNER', local: 'owner', displayName: 'Salma Hassan (fictional owner)' },
  { key: 'OPERATIONS_MANAGER', local: 'ops', displayName: 'Karim Adel (fictional operations)' },
  { key: 'SUPPORT_AGENT', local: 'support', displayName: 'Nour Samir (fictional support)' },
  { key: 'FINANCE', local: 'finance', displayName: 'Omar Fathy (fictional finance)' },
  { key: 'VIEWER', local: 'viewer', displayName: 'Laila Mostafa (fictional viewer)' },
];

const PRODUCTS = {
  THROW: { sku: 'NC-THROW', name: 'Handwoven cotton throw', unitPriceMinor: 85_000n },
  CUP: { sku: 'NC-CUP', name: 'Ceramic coffee cup', unitPriceMinor: 18_000n },
  LANTERN: { sku: 'NC-LANTERN', name: 'Brass lantern', unitPriceMinor: 62_000n },
  BASKET: { sku: 'NC-BASKET', name: 'Palm-leaf basket', unitPriceMinor: 27_500n },
  RUNNER: { sku: 'NC-RUNNER', name: 'Linen table runner', unitPriceMinor: 39_000n },
  SOAP: { sku: 'NC-SOAP', name: 'Olive-oil soap set', unitPriceMinor: 12_000n },
} as const;
type Product = keyof typeof PRODUCTS;

const CUSTOMERS = [
  ['Hana Ibrahim', 'Nasr City', 'Cairo'],
  ['Youssef Kamal', 'Dokki', 'Giza'],
  ['Mariam Lotfy', 'Smouha', 'Alexandria'],
  ['Ahmed Fouad', 'Heliopolis', 'Cairo'],
  ['Rania Gaber', 'Mansoura', 'Dakahlia'],
  ['Tarek Nabil', 'Maadi', 'Cairo'],
  ['Dina Sherif', 'Sheikh Zayed', 'Giza'],
  ['Mostafa Ragab', 'Banha', 'Qalyubia'],
  ['Farida Zaki', 'Zamalek', 'Cairo'],
  ['Hossam Wahba', 'Miami', 'Alexandria'],
  ['Salma Rashad', 'Tanta', 'Gharbia'],
  ['Ali Mansour', '6th of October', 'Giza'],
] as const;

/**
 * Network spread: [name, city, governorate, via the second courier, scenario]. All fictional.
 * Weighted like real Egyptian e-commerce (Greater Cairo and the Delta first) but reaching every
 * region, including one Arabic-spelled governorate to exercise the matcher.
 */
const NETWORK: [string, string, string, boolean, Scenario][] = [
  ['Nour Hamdy', 'Shubra', 'Cairo', false, { kind: 'delivered', daysAgo: 2 }],
  ['Karim Adel', 'New Cairo', 'Cairo', true, { kind: 'delivered', daysAgo: 3 }],
  ['Laila Samir', 'Abbassia', 'Cairo', false, { kind: 'inTransit' }],
  ['Omar Hegazy', 'Haram', 'Giza', true, { kind: 'delivered', daysAgo: 2 }],
  ['Yasmin Fathy', 'Mohandessin', 'Giza', false, { kind: 'outForDelivery' }],
  ['Sherif Badawi', 'Sidi Gaber', 'Alexandria', true, { kind: 'delivered', daysAgo: 4 }],
  ['Habiba Saad', 'Agami', 'Alexandria', false, { kind: 'failed', daysAgo: 1 }],
  ['Adham Rizk', 'Talkha', 'Dakahlia', true, { kind: 'delivered', daysAgo: 3 }],
  ['Malak Osman', 'Zagazig', 'Sharqia', true, { kind: 'delivered', daysAgo: 2 }],
  ['Ziad Morsi', '10th of Ramadan', 'الشرقية', true, { kind: 'inTransit' }],
  ['Jana Helmy', 'Mahalla', 'Gharbia', false, { kind: 'delivered', daysAgo: 5 }],
  ['Seif Abdallah', 'Shebin El Kom', 'Monufia', true, { kind: 'outForDelivery' }],
  ['Rana Khalil', 'Damanhour', 'Beheira', true, { kind: 'delivered', daysAgo: 4 }],
  ['Hamza Lotfi', 'Desouk', 'Kafr El Sheikh', true, { kind: 'failed', daysAgo: 2 }],
  ['Mai Barakat', 'Ras El Bar', 'Damietta', false, { kind: 'delivered', daysAgo: 3 }],
  ['Khaled Soliman', 'Shubra El Kheima', 'Qalyubia', false, { kind: 'inTransit' }],
  ['Aya Gamal', 'Port Fouad', 'Port Said', true, { kind: 'delivered', daysAgo: 2 }],
  ['Bassel Nasser', 'Ismailia City', 'Ismailia', true, { kind: 'outForDelivery' }],
  ['Nada Saber', 'Ain Sokhna', 'Suez', false, { kind: 'delivered', daysAgo: 5 }],
  ['Mohab Fawzi', 'Faiyum City', 'Faiyum', false, { kind: 'inTransit' }],
  ['Hend Mahmoud', 'Beni Suef City', 'Beni Suef', true, { kind: 'delivered', daysAgo: 4 }],
  ['Ramy Galal', 'Minya City', 'Minya', false, { kind: 'failed', daysAgo: 1 }],
  ['Sara Wagdy', 'Asyut City', 'Asyut', true, { kind: 'delivered', daysAgo: 3 }],
  ['Tamer Ezz', 'Akhmim', 'Sohag', false, { kind: 'inTransit' }],
  ['Reem Fikry', 'Nag Hammadi', 'Qena', true, { kind: 'outForDelivery' }],
  ['Fady Mikhail', 'Karnak', 'Luxor', false, { kind: 'delivered', daysAgo: 4 }],
  ['Noha Aziz', 'Kom Ombo', 'Aswan', true, { kind: 'delivered', daysAgo: 5 }],
  ['Amr Shaker', 'Hurghada', 'Red Sea', false, { kind: 'delivered', daysAgo: 3 }],
  ['Dalia Hosny', 'Marsa Matrouh', 'Matrouh', true, { kind: 'inTransit' }],
  ['Islam Fouda', 'Sharm El Sheikh', 'South Sinai', false, { kind: 'outForDelivery' }],
  ['Mona Taha', 'El Arish', 'North Sinai', true, { kind: 'inTransit' }],
  ['Wael Habib', 'Kharga', 'New Valley', false, { kind: 'delivered', daysAgo: 6 }],
  ['Ola Hassan', 'Garden City', 'Cairo', true, { kind: 'delivered', daysAgo: 1 }],
  ['Mazen Ali', 'Faisal', 'Giza', true, { kind: 'failed', daysAgo: 1 }],
  ['Rawan Emad', 'Mansoura', 'Dakahlia', false, { kind: 'inTransit' }],
  ['Hazem Yehia', 'Tanta', 'Gharbia', true, { kind: 'delivered', daysAgo: 2 }],
];

type Scenario =
  | { kind: 'draft' }
  | { kind: 'confirmed' }
  | { kind: 'onHold' }
  | { kind: 'cancelled' }
  | { kind: 'processing' }
  | { kind: 'labelOnly' }
  | { kind: 'delivered'; daysAgo: number }
  | { kind: 'failed'; daysAgo: number }
  | { kind: 'returnToOrigin' }
  | { kind: 'inTransit'; unmapped?: boolean }
  | { kind: 'outForDelivery' };

interface Plan {
  ref: string;
  items: [Product, number][];
  discountMinor?: bigint;
  scenario: Scenario;
}

const PLANS: Plan[] = [
  { ref: 'D1', items: [['THROW', 1]], scenario: { kind: 'delivered', daysAgo: 9 } },
  { ref: 'D2', items: [['CUP', 4]], scenario: { kind: 'delivered', daysAgo: 8 } },
  {
    ref: 'D3',
    items: [
      ['LANTERN', 1],
      ['SOAP', 2],
    ],
    scenario: { kind: 'delivered', daysAgo: 7 },
  },
  { ref: 'D4', items: [['BASKET', 2]], scenario: { kind: 'delivered', daysAgo: 6 } },
  {
    ref: 'D5',
    items: [
      ['RUNNER', 1],
      ['CUP', 2],
    ],
    discountMinor: 2_500n,
    scenario: { kind: 'delivered', daysAgo: 4 },
  },
  {
    ref: 'D6',
    items: [
      ['THROW', 1],
      ['BASKET', 1],
    ],
    scenario: { kind: 'delivered', daysAgo: 3 },
  },
  { ref: 'F1', items: [['LANTERN', 1]], scenario: { kind: 'failed', daysAgo: 2 } },
  { ref: 'F2', items: [['SOAP', 3]], scenario: { kind: 'failed', daysAgo: 1 } },
  { ref: 'R1', items: [['RUNNER', 2]], scenario: { kind: 'returnToOrigin' } },
  { ref: 'T1', items: [['CUP', 6]], scenario: { kind: 'inTransit' } },
  { ref: 'T2', items: [['BASKET', 1]], scenario: { kind: 'inTransit', unmapped: true } },
  { ref: 'O1', items: [['THROW', 2]], scenario: { kind: 'outForDelivery' } },
  { ref: 'L1', items: [['LANTERN', 2]], scenario: { kind: 'labelOnly' } },
  {
    ref: 'P1',
    items: [
      ['SOAP', 1],
      ['CUP', 1],
    ],
    scenario: { kind: 'processing' },
  },
  { ref: 'P2', items: [['RUNNER', 1]], scenario: { kind: 'processing' } },
  { ref: 'C1', items: [['BASKET', 3]], scenario: { kind: 'confirmed' } },
  { ref: 'C2', items: [['THROW', 1]], scenario: { kind: 'confirmed' } },
  { ref: 'H1', items: [['LANTERN', 1]], scenario: { kind: 'onHold' } },
  { ref: 'X1', items: [['CUP', 2]], scenario: { kind: 'cancelled' } },
  { ref: 'N1', items: [['SOAP', 2]], scenario: { kind: 'draft' } },
  {
    ref: 'N2',
    items: [
      ['RUNNER', 1],
      ['SOAP', 1],
    ],
    scenario: { kind: 'draft' },
  },
];

const SHIPPING_MINOR = 5_000n;
const FIXED_FEE_MINOR = 3_500n;

function orderBody(plan: Plan, index: number, placedAt: Date) {
  const [name, city, governorate] = CUSTOMERS[index % CUSTOMERS.length] ?? CUSTOMERS[0];
  const items = plan.items.map(([product, quantity]) => ({ ...PRODUCTS[product], quantity }));
  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPriceMinor * BigInt(item.quantity),
    0n,
  );
  const discount = plan.discountMinor ?? 0n;
  const due = subtotal + SHIPPING_MINOR - discount;
  return {
    due,
    body: {
      customer: {
        name,
        phone: `0100${String(7_000_000 + index * 137).padStart(7, '0')}`,
        address: { line1: `${12 + index} Fictional Garden Street`, city, governorate },
      },
      items: items.map((item) => ({
        sku: item.sku,
        name: item.name,
        quantity: item.quantity,
        unitPriceMinor: String(item.unitPriceMinor),
      })),
      paymentMethod: 'COD',
      shippingChargedToCustomerMinor: String(SHIPPING_MINOR),
      discountMinor: String(discount),
      codAmountDueMinor: String(due),
      prepaidAmountMinor: '0',
      currency: 'EGP',
      placedAt: iso(placedAt),
    },
  };
}

/** Carrier events (fictional codes, mapped below) relative to the seed time. */
function eventsFor(scenario: Scenario): [string, number][] {
  switch (scenario.kind) {
    case 'delivered': {
      const h = scenario.daysAgo * 24;
      return [
        ['PICKED', h + 50],
        ['TRANSIT', h + 26],
        ['OFD', h + 6],
        ['DELIVERED', h],
      ];
    }
    case 'failed': {
      const h = scenario.daysAgo * 24;
      return [
        ['PICKED', h + 30],
        ['OFD', h + 8],
        ['FAILED', h],
      ];
    }
    case 'returnToOrigin':
      return [
        ['PICKED', 150],
        ['OFD', 126],
        ['FAILED', 120],
        ['RTO', 70],
      ];
    case 'inTransit':
      return scenario.unmapped
        ? [
            ['PICKED', 40],
            ['HUB_HOLD', 20],
          ]
        : [
            ['PICKED', 30],
            ['TRANSIT', 12],
          ];
    case 'outForDelivery':
      return [
        ['PICKED', 28],
        ['TRANSIT', 14],
        ['OFD', 3],
      ];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// The seed.

const counts: Record<string, number> = {};
const count = (what: string, by = 1) => (counts[what] = (counts[what] ?? 0) + by);

try {
  // People and the workspace (sign-up, invitations and acceptance through the API).
  const people = Object.fromEntries(
    PEOPLE.map((p) => [p.key, new Member(`${p.local}@${DOMAIN}`, p.displayName)]),
  ) as Record<Role, Member>;
  for (const person of Object.values(people)) await person.join();
  const {
    OWNER: owner,
    OPERATIONS_MANAGER: ops,
    SUPPORT_AGENT: support,
    FINANCE: finance,
  } = people;
  const workspace = await owner.post(
    '/workspaces',
    { name: 'Nile Crafts Demo Store (fictional)' },
    201,
  );
  const ws: string = workspace.id;
  const W = `/workspaces/${ws}`;
  for (const role of ['OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
    const member = people[role];
    await owner.post(`${W}/invitations`, { email: member.email, role }, 201);
    await background.drain();
    const token = mailer.lastTo(member.email, 'invitation')?.link?.split('#token=')[1];
    if (!token) throw new Error(`no invitation mail for ${member.email}`);
    await member.post('/invitations/accept', { token });
  }
  count('members', PEOPLE.length);

  // Carrier with its status mapping, and the COD fee terms (finance).
  const carrier = await owner.post(
    `${W}/carrier-accounts`,
    { carrierCode: 'GENERIC_CSV', displayName: 'Fictional Express Courier', adapterMode: 'CSV' },
    201,
  );
  const carrierId: string = carrier.id;
  await owner.post(
    `${W}/carrier-accounts/${carrierId}/status-mappings/versions`,
    {
      entries: [
        { rawCode: 'PICKED', normalizedStatus: 'PICKED_UP' },
        { rawCode: 'TRANSIT', normalizedStatus: 'IN_TRANSIT' },
        { rawCode: 'OFD', normalizedStatus: 'OUT_FOR_DELIVERY' },
        { rawCode: 'FAILED', normalizedStatus: 'DELIVERY_FAILED' },
        { rawCode: 'DELIVERED', normalizedStatus: 'DELIVERED' },
        { rawCode: 'RTO', normalizedStatus: 'RETURN_INITIATED' },
        { rawCode: 'RETURNED', normalizedStatus: 'RETURNED' },
      ],
      basedOnVersion: 0,
    },
    201,
  );
  await finance.post(
    `${W}/carrier-accounts/${carrierId}/fee-agreements`,
    {
      fixedFeeMinor: String(FIXED_FEE_MINOR),
      percentFeeBps: 0,
      effectiveFrom: dateOnly(new Date(startedAt - 60 * DAY)),
      basedOnVersion: 0,
    },
    201,
  );

  // Orders (operations manager), moved through their commercial states.
  interface Placed {
    plan: Plan;
    order: Data;
    due: bigint;
    tracking?: string;
    shipmentId?: string;
  }
  const placed: Record<string, Placed> = {};
  const move = async (entry: Placed, to: string, reason?: string) => {
    entry.order = await ops.post(`${W}/orders/${entry.order.id}/transitions`, {
      to,
      expectedVersion: entry.order.version,
      ...(reason ? { reason } : {}),
    });
  };
  for (const [index, plan] of PLANS.entries()) {
    const daysBack =
      plan.scenario.kind === 'delivered' ? plan.scenario.daysAgo + 3 : (index % 4) + 1;
    const { body, due } = orderBody(plan, index, hoursAgo(daysBack * 24 + index));
    const entry: Placed = { plan, order: await ops.post(`${W}/orders`, body, 201), due };
    placed[plan.ref] = entry;
    count('orders');
    const kind = plan.scenario.kind;
    if (kind === 'draft') continue;
    await move(entry, 'CONFIRMED');
    if (kind === 'confirmed') continue;
    if (kind === 'cancelled') {
      await move(entry, 'CANCELLED', 'Customer asked to cancel before packing (fictional).');
      continue;
    }
    if (kind === 'onHold') {
      await move(entry, 'ON_HOLD', 'Waiting for the customer to confirm the address (fictional).');
      continue;
    }
    await move(entry, 'PROCESSING');
    if (kind === 'processing') continue;
    entry.tracking = `NCX${String(48_210 + index * 7)}EG`;
    const shipment = await ops.post(
      `${W}/orders/${entry.order.id}/shipments`,
      { carrierAccountId: carrierId, trackingNumber: entry.tracking },
      201,
    );
    entry.shipmentId = shipment.id;
    count('shipments');
  }

  // Carrier events: one CSV through upload → preview → commit, as a manager would import it.
  const rows: string[] = ['tracking_number,status,occurred_at,sequence'];
  for (const entry of Object.values(placed)) {
    if (!entry.tracking) continue;
    for (const [sequence, [code, hours]] of eventsFor(entry.plan.scenario).entries()) {
      rows.push(`${entry.tracking},${code},${iso(hoursAgo(hours))},${sequence + 1}`);
    }
  }
  const batch = await ops.upload(
    `${W}/shipment-event-imports?carrierAccountId=${carrierId}&fileName=fictional-courier-events.csv`,
    `${rows.join('\n')}\n`,
  );
  const eventPreview = await ops.post(`${W}/shipment-event-imports/${batch.id}/preview`, {
    encoding: batch.detectedEncoding,
    delimiter: batch.detectedDelimiter,
    dateFormat: 'ISO',
    mapping: {
      trackingNumber: 'tracking_number',
      status: 'status',
      occurredAt: 'occurred_at',
      sequence: 'sequence',
    },
    expectedVersion: batch.version,
  });
  await ops.post(`${W}/shipment-event-imports/${batch.id}/commit`, {
    mode: 'VALID_ROWS_ONLY',
    previewRevision: eventPreview.previewRevision,
    expectedVersion: eventPreview.version,
  });
  count('carrier events', rows.length - 1);
  await settle(ws); // exception rules raise the delivery issues

  // Issues: the rule-raised ones, worked by the team, and manual ones, so every state appears.
  const listIssues = async (): Promise<Data[]> => owner.get(`${W}/exceptions?limit=100`);
  const issue = (id: string): Promise<Data> => owner.get(`${W}/exceptions/${id}`);
  const raised = await listIssues();
  const ofType = (type: string) => raised.filter((item: Data) => item.type === type);
  const [failedA, failedB] = ofType('DELIVERY_FAILED');
  const [rto] = ofType('RETURN_TO_ORIGIN');
  if (failedA) {
    // Assigned to support, worked, now waiting on the courier.
    let item = await ops.post(`${W}/exceptions/${failedA.id}/assign`, {
      assigneeUserId: support.userId,
      expectedVersion: failedA.version,
    });
    item = await support.post(`${W}/exceptions/${item.id}/transitions`, {
      to: 'IN_PROGRESS',
      expectedVersion: item.version,
    });
    await support.post(
      `${W}/exceptions/${item.id}/notes`,
      { body: 'Called the customer (fictional): available tomorrow after 4 pm.' },
      201,
    );
    item = await issue(item.id);
    await support.post(`${W}/exceptions/${item.id}/transitions`, {
      to: 'WAITING_EXTERNAL',
      note: 'Asked the courier to reschedule delivery for tomorrow afternoon.',
      followUpAt: iso(new Date(startedAt + 20 * HOUR)),
      expectedVersion: item.version,
    });
  }
  if (failedB) {
    // Left open and escalated: nobody owns it yet.
    await ops.post(`${W}/exceptions/${failedB.id}/escalate`, {
      severity: 'S1',
      reason: 'Second failed attempt for a high-value order (fictional).',
      expectedVersion: failedB.version,
    });
  }
  if (rto) {
    await ops.post(`${W}/exceptions/${rto.id}/assign`, {
      assigneeUserId: ops.userId,
      expectedVersion: rto.version,
    });
  }

  const manual = (title: string, category: string, severity: string, ref?: string, note?: string) =>
    ops.post(
      `${W}/exceptions`,
      {
        title,
        category,
        severity,
        ...(ref ? { orderId: placed[ref]?.order.id } : {}),
        ...(note ? { note } : {}),
      },
      201,
    );
  // In progress. Raised 3 h ago and picked up 40 min later, so time-to-first-action is real.
  clockOffsetMs = -3 * HOUR;
  let item = await manual(
    'Customer reports a chipped cup in the parcel',
    'LOGISTICS',
    'S3',
    'D2',
    'Photo received by phone (fictional); checking packing notes.',
  );
  clockOffsetMs = -140 * 60_000;
  item = await ops.post(`${W}/exceptions/${item.id}/assign`, {
    assigneeUserId: support.userId,
    expectedVersion: item.version,
  });
  clockOffsetMs = 0;
  await support.post(`${W}/exceptions/${item.id}/transitions`, {
    to: 'IN_PROGRESS',
    expectedVersion: item.version,
  });
  // Resolved, then closed by the manager.
  clockOffsetMs = -26 * HOUR;
  item = await manual('Wrong building number on the address', 'DATA', 'S3', 'H1');
  clockOffsetMs = -25 * HOUR;
  item = await ops.post(`${W}/exceptions/${item.id}/assign`, {
    assigneeUserId: null,
    expectedVersion: item.version,
  });
  item = await ops.post(`${W}/exceptions/${item.id}/transitions`, {
    to: 'IN_PROGRESS',
    expectedVersion: item.version,
  });
  item = await ops.post(`${W}/exceptions/${item.id}/transitions`, {
    to: 'RESOLVED',
    resolutionCode: 'DATA_CORRECTED',
    note: 'Customer confirmed building 14, not 41.',
    expectedVersion: item.version,
  });
  clockOffsetMs = 0;
  await ops.post(`${W}/exceptions/${item.id}/transitions`, {
    to: 'CLOSED',
    expectedVersion: item.version,
  });
  // Resolved (not yet closed).
  clockOffsetMs = -8 * HOUR;
  item = await manual('Gift note missing from the order', 'COMMERCIAL', 'S4', 'D3');
  clockOffsetMs = -450 * 60_000;
  item = await ops.post(`${W}/exceptions/${item.id}/assign`, {
    assigneeUserId: null,
    expectedVersion: item.version,
  });
  item = await ops.post(`${W}/exceptions/${item.id}/transitions`, {
    to: 'IN_PROGRESS',
    expectedVersion: item.version,
  });
  await ops.post(`${W}/exceptions/${item.id}/transitions`, {
    to: 'RESOLVED',
    resolutionCode: 'OTHER',
    note: 'Sent the gift note text to the customer by message (fictional).',
    expectedVersion: item.version,
  });
  clockOffsetMs = 0;
  // Open and snoozed until the courier's weekly report.
  // Raised 2 h ago and snoozed 20 min later.
  clockOffsetMs = -2 * HOUR;
  item = await manual('Courier invoice shows an unexpected surcharge', 'LOGISTICS', 'S4', 'D4');
  clockOffsetMs = -100 * 60_000;
  await ops.post(`${W}/exceptions/${item.id}/snooze`, {
    until: iso(new Date(startedAt + 2 * DAY)),
    reason: 'Waiting for the weekly courier report.',
    expectedVersion: item.version,
  });
  clockOffsetMs = 0;
  // Plainly open.
  await manual('Customer asks to combine two orders into one delivery', 'COMMERCIAL', 'S3', 'P1');
  // Overdue: raised days ago (the seed clock is moved back for these only) and still not done,
  // so the SLA sweep marks them breached (SS-01).
  clockOffsetMs = -5 * DAY;
  await manual(
    'Customer says one basket arrived crushed',
    'LOGISTICS',
    'S2',
    'D4',
    'Customer sent a photo by message (fictional).',
  );
  clockOffsetMs = -60 * HOUR;
  item = await manual(
    'Courier marked delivered but the customer has no parcel',
    'LOGISTICS',
    'S1',
    'D6',
  );
  clockOffsetMs = -60 * HOUR + 25 * 60_000; // assigned 25 min after it was raised
  await ops.post(`${W}/exceptions/${item.id}/assign`, {
    assigneeUserId: support.userId,
    expectedVersion: item.version,
  });
  clockOffsetMs = 0;
  await settle(ws);
  count('issues', (await listIssues()).length);

  // Returns and an exchange on delivered orders.
  const returnOf = async (ref: string, product: Product, quantity: number, reasonCode: string) => {
    const order = await owner.get(`${W}/orders/${placed[ref]?.order.id}`);
    const line = order.items.find((it: Data) => it.sku === PRODUCTS[product].sku);
    return support.post(
      `${W}/orders/${order.id}/returns`,
      { items: [{ orderItemId: line.id, quantity, reasonCode }] },
      201,
    );
  };
  const act = (who: Member, ret: Data, body: Body) =>
    who.post(`${W}/returns/${ret.id}/transitions`, { expectedVersion: ret.version, ...body });
  const receiveAndInspect = async (ret: Data, condition: string) => {
    const received = await support.post(`${W}/returns/${ret.id}/receipt`, {
      items: ret.items.map((it: Data) => ({ returnItemId: it.id, receivedQty: it.approvedQty })),
      expectedVersion: ret.version,
    });
    return support.post(`${W}/returns/${ret.id}/inspection`, {
      items: received.items.map((it: Data) => ({ returnItemId: it.id, condition })),
      expectedVersion: received.version,
    });
  };
  // Requested, waiting for review.
  await returnOf('D6', 'BASKET', 1, 'CHANGED_MIND');
  // Approved, parcel on its way back.
  let ret = await returnOf('D1', 'THROW', 1, 'NOT_AS_DESCRIBED');
  await act(ops, ret, { action: 'APPROVE' });
  // Partial: one of the two baskets (the crushed one), approved (SS-08).
  ret = await returnOf('D4', 'BASKET', 1, 'DAMAGED_IN_TRANSIT');
  await act(ops, ret, { action: 'APPROVE' });
  // Refund decision recorded by finance (a decision only: no money moves, DR-007).
  ret = await returnOf('D2', 'CUP', 1, 'DAMAGED_IN_TRANSIT');
  ret = await act(ops, ret, { action: 'APPROVE' });
  ret = await receiveAndInspect(ret, 'DAMAGED');
  await finance.post(`${W}/returns/${ret.id}/resolution`, {
    type: 'REFUND_DECISION',
    refundDecisionMinor: String(PRODUCTS.CUP.unitPriceMinor),
    shippingRefundDecisionMinor: '0',
    expectedVersion: ret.version,
  });
  // Exchange instruction, then closed.
  // Requested 3 days ago (delivered 4 days ago), so the return cycle time is real.
  clockOffsetMs = -3 * DAY;
  ret = await returnOf('D5', 'RUNNER', 1, 'SIZE_OR_FIT');
  clockOffsetMs = -3 * DAY + 2 * HOUR;
  ret = await act(ops, ret, { action: 'APPROVE' });
  clockOffsetMs = -1 * DAY;
  ret = await receiveAndInspect(ret, 'SELLABLE');
  clockOffsetMs = 0;
  ret = await ops.post(`${W}/returns/${ret.id}/resolution`, {
    type: 'EXCHANGE_INSTRUCTION',
    instructionText: 'Send the 180 cm runner instead; customer pays no extra shipping (fictional).',
    expectedVersion: ret.version,
  });
  await act(ops, ret, { action: 'CLOSE' });
  // Rejected.
  ret = await returnOf('D3', 'SOAP', 1, 'CHANGED_MIND');
  await act(ops, ret, {
    action: 'REJECT',
    rejectionReasonCode: 'ITEM_NOT_RETURNABLE',
    reason: 'Opened personal-care items are not returnable under the store policy (fictional).',
  });
  count('returns', 6);
  await settle(ws);

  // COD: a finalized statement (finance imports and finalizes, the owner approves), then a draft
  // with an exact line, a short payment, an unknown tracking number and an undelivered parcel.
  // Statements carry amounts in pounds with two decimals, as a courier file would.
  const pounds = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
  const net = (ref: string) => (placed[ref]?.due ?? 0n) - FIXED_FEE_MINOR;
  const statementRow = (key: string, ref: string | null, collected: bigint, netMinor: bigint) =>
    [
      key,
      ref ? placed[ref]?.tracking : 'NCX99999EG',
      pounds(collected),
      pounds(FIXED_FEE_MINOR),
      '0.00',
      pounds(netMinor),
      'EGP',
      '',
    ].join(',');
  const STATEMENT_HEADER =
    'statement_line_id,tracking_number,collected_amount,fee,other_deductions,net_remitted,currency,final_settlement';
  const importStatement = async (lines: string[], date: Date) => {
    const up = await finance.upload(
      `${W}/cod/statement-imports?carrierAccountId=${carrierId}&fileName=fictional-courier-statement.csv`,
      `${[STATEMENT_HEADER, ...lines].join('\n')}\n`,
    );
    const path = `${W}/cod/statement-imports/${up.id}`;
    const preview = await finance.post(`${path}/preview`, {
      encoding: up.detectedEncoding,
      delimiter: up.detectedDelimiter,
      decimalStyle: 'DOT',
      statementDate: dateOnly(date),
      mapping: {
        lineKey: 'statement_line_id',
        trackingNumber: 'tracking_number',
        collected: 'collected_amount',
        fee: 'fee',
        otherDeductions: 'other_deductions',
        netRemitted: 'net_remitted',
        currency: 'currency',
        finalSettlement: 'final_settlement',
      },
      expectedVersion: up.version,
    });
    const committed = await finance.post(`${path}/commit`, {
      previewRevision: preview.previewRevision,
      expectedVersion: preview.version,
    });
    return committed.statementId as string;
  };
  const minor = (ref: string) => placed[ref]?.due ?? 0n;
  // Imported two days ago and finalized since, so the reconciliation cycle time is real.
  clockOffsetMs = -2 * DAY;
  const finalId = await importStatement(
    [
      statementRow('W1-1', 'D1', minor('D1'), net('D1')),
      statementRow('W1-2', 'D2', minor('D2'), net('D2')),
      statementRow('W1-3', 'D3', minor('D3'), net('D3')),
    ],
    new Date(startedAt - 2 * DAY),
  );
  let statement = await finance.get(`${W}/cod/statements/${finalId}`);
  for (const [who, action, offset] of [
    [finance, 'SUBMIT', -30 * HOUR],
    [owner, 'APPROVE', -26 * HOUR],
    [finance, 'FINALIZE', -25 * HOUR],
  ] as const) {
    clockOffsetMs = offset;
    statement = await who.post(`${W}/cod/statements/${finalId}/review`, {
      action,
      expectedVersion: statement.version,
    });
  }
  clockOffsetMs = 0;
  const shortNet = net('D5') - 5_000n;
  await importStatement(
    [
      statementRow('W2-1', 'D4', minor('D4'), net('D4')),
      statementRow('W2-2', 'D5', minor('D5'), shortNet),
      statementRow('W2-3', null, 48_000n, 44_500n),
      statementRow('W2-4', 'T1', minor('T1'), net('T1')),
    ],
    new Date(startedAt - 1 * DAY),
  );
  const waitingId = await importStatement(
    [statementRow('W3-1', 'D6', minor('D6'), net('D6'))],
    new Date(startedAt),
  );
  statement = await finance.get(`${W}/cod/statements/${waitingId}`);
  await finance.post(`${W}/cod/statements/${waitingId}/review`, {
    action: 'SUBMIT',
    expectedVersion: statement.version,
  });
  count('COD statements', 3);
  await settle(ws);

  // WooCommerce: the simulated store holds three orders; connecting it starts a backfill (worker),
  // then the store sends one signed update, a duplicate of it, and a payload with a bad signature.
  const wooOrder = (
    id: number,
    minutesAgo: number,
    status: string,
    first: string,
    city: string,
  ) => ({
    id,
    status,
    currency: 'EGP',
    date_created_gmt: iso(new Date(startedAt - (minutesAgo + 600) * 60_000)).slice(0, 19),
    date_modified_gmt: iso(new Date(startedAt - minutesAgo * 60_000)).slice(0, 19),
    payment_method: 'cod',
    customer_id: 7000 + id,
    total: '1010.00',
    total_tax: '0.00',
    shipping_total: '50.00',
    discount_total: '0.00',
    billing: {
      first_name: first,
      last_name: '(fictional)',
      phone: `0111${String(5_000_000 + id).padStart(7, '0')}`,
      address_1: `${id % 90} Example Corniche Road`,
      city,
      state: 'Cairo',
      country: 'EG',
    },
    shipping: {},
    line_items: [
      { name: 'Handwoven cotton throw', sku: 'NC-THROW', quantity: 1, subtotal: '850.00' },
      { name: 'Olive-oil soap set', sku: 'NC-SOAP', quantity: 1, subtotal: '110.00' },
    ],
    fee_lines: [],
  });
  storeOrders.push(
    wooOrder(9101, 300, 'processing', 'Amira', 'Heliopolis'),
    wooOrder(9102, 240, 'processing', 'Sherif', 'Maadi'),
    wooOrder(9103, 180, 'on-hold', 'Nadia', 'Nasr City'),
  );
  const webhookSecret = randomBytes(24).toString('base64url');
  const integration = await owner.post(
    `${W}/integrations/woocommerce`,
    {
      name: 'Nile Crafts online shop (simulated WooCommerce)',
      storeUrl: STORE_URL,
      consumerKey: storeCredentials.consumerKey,
      consumerSecret: storeCredentials.consumerSecret,
      webhookSecret,
    },
    201,
  );
  await settle(ws);
  const publicId = String(integration.webhookUrl).split('/').pop() ?? '';
  const deliver = (payload: Body, deliveryId: string, signature?: string) => {
    const raw = JSON.stringify(payload);
    return request(app)
      .post(`/api/v1/webhooks/woocommerce/${publicId}`)
      .set('Content-Type', 'application/json')
      .set('X-WC-Webhook-Topic', 'order.updated')
      .set('X-WC-Webhook-Resource', 'order')
      .set('X-WC-Webhook-Event', 'updated')
      .set('X-WC-Webhook-ID', '7')
      .set('X-WC-Webhook-Delivery-ID', deliveryId)
      .set(
        'X-WC-Webhook-Signature',
        signature ?? createHmac('sha256', webhookSecret).update(raw).digest('base64'),
      )
      .send(raw);
  };
  const updated = { ...wooOrder(9101, 5, 'completed', 'Amira', 'Heliopolis') };
  const deliveryId = randomBytes(16).toString('hex');
  const webhookStatuses = [
    (await deliver(updated, deliveryId)).status,
    (await deliver(updated, deliveryId)).status, // a duplicate delivery: no second effect
    (await deliver(updated, randomBytes(16).toString('hex'), 'bm90LWEtdmFsaWQtc2lnbmF0dXJl'))
      .status,
  ];
  // Order 9102 ships in two parcels; then the store reports it cancelled, which OrderBridge cannot
  // apply to an order already with the courier: a storefront conflict for a person (SS-05).
  const storeOrderList: Data[] = await ops.get(`${W}/orders?limit=100&source=WOOCOMMERCE`);
  let split = storeOrderList.find((o: Data) => o.externalId === '9102');
  if (!split) throw new Error('store order 9102 was not imported');
  split = await ops.get(`${W}/orders/${split.id}`);
  if (split.status === 'CONFIRMED') {
    split = await ops.post(`${W}/orders/${split.id}/transitions`, {
      to: 'PROCESSING',
      expectedVersion: split.version,
    });
  }
  const parcels = ['NCX60117EG', 'NCX60118EG'];
  for (const tracking of parcels) {
    await ops.post(
      `${W}/orders/${split.id}/shipments`,
      { carrierAccountId: carrierId, trackingNumber: tracking },
      201,
    );
    count('shipments');
  }
  const parcelRows = ['tracking_number,status,occurred_at,sequence'];
  for (const tracking of parcels) {
    parcelRows.push(`${tracking},PICKED,${iso(hoursAgo(3))},1`);
  }
  const parcelBatch = await ops.upload(
    `${W}/shipment-event-imports?carrierAccountId=${carrierId}&fileName=fictional-courier-events-2.csv`,
    `${parcelRows.join('\n')}\n`,
  );
  const parcelPreview = await ops.post(`${W}/shipment-event-imports/${parcelBatch.id}/preview`, {
    encoding: parcelBatch.detectedEncoding,
    delimiter: parcelBatch.detectedDelimiter,
    dateFormat: 'ISO',
    mapping: {
      trackingNumber: 'tracking_number',
      status: 'status',
      occurredAt: 'occurred_at',
      sequence: 'sequence',
    },
    expectedVersion: parcelBatch.version,
  });
  await ops.post(`${W}/shipment-event-imports/${parcelBatch.id}/commit`, {
    mode: 'VALID_ROWS_ONLY',
    previewRevision: parcelPreview.previewRevision,
    expectedVersion: parcelPreview.version,
  });
  count('carrier events', parcels.length);
  await settle(ws);
  const cancelled = { ...wooOrder(9102, 1, 'cancelled', 'Sherif', 'Maadi') };
  webhookStatuses.push((await deliver(cancelled, randomBytes(16).toString('hex'))).status);
  count('webhook deliveries', webhookStatuses.length);
  await settle(ws);

  // Network spread (final signature): more fictional COD orders shipped to governorates across
  // Egypt by a second fictional courier and the first one, so the Overview map, carrier heatmap
  // and status flow have real counted data outside Cairo. Same API path as above: order →
  // CONFIRMED → PROCESSING → shipment → carrier-event CSV import; failures raise their issues
  // through the exception rules. No positions or routes: only the governorate of the address.
  const delta = await owner.post(
    `${W}/carrier-accounts`,
    { carrierCode: 'GENERIC_CSV', displayName: 'Fictional Delta Courier', adapterMode: 'CSV' },
    201,
  );
  await owner.post(
    `${W}/carrier-accounts/${delta.id}/status-mappings/versions`,
    {
      entries: [
        { rawCode: 'PICKED', normalizedStatus: 'PICKED_UP' },
        { rawCode: 'TRANSIT', normalizedStatus: 'IN_TRANSIT' },
        { rawCode: 'OFD', normalizedStatus: 'OUT_FOR_DELIVERY' },
        { rawCode: 'FAILED', normalizedStatus: 'DELIVERY_FAILED' },
        { rawCode: 'DELIVERED', normalizedStatus: 'DELIVERED' },
        { rawCode: 'RTO', normalizedStatus: 'RETURN_INITIATED' },
        { rawCode: 'RETURNED', normalizedStatus: 'RETURNED' },
      ],
      basedOnVersion: 0,
    },
    201,
  );
  const products = Object.keys(PRODUCTS) as Product[];
  const networkEvents: Record<string, string[]> = { [carrierId]: [], [delta.id]: [] };
  for (const [n, [name, city, governorate, viaDelta, scenario]] of NETWORK.entries()) {
    const index = 100 + n;
    const plan: Plan = {
      ref: `NW${n + 1}`,
      items: [[products[n % products.length] ?? 'CUP', (n % 3) + 1]],
      scenario,
    };
    const { body, due } = orderBody(plan, index, hoursAgo(((n % 9) + 2) * 24 + n));
    const networkBody = {
      ...body,
      customer: {
        name,
        phone: `0111${String(5_000_000 + n * 173).padStart(7, '0')}`,
        address: { line1: `${3 + n} Fictional Canal Street`, city, governorate },
      },
    };
    const entry: Placed = { plan, order: await ops.post(`${W}/orders`, networkBody, 201), due };
    placed[plan.ref] = entry;
    count('orders');
    await move(entry, 'CONFIRMED');
    await move(entry, 'PROCESSING');
    const carrierAccountId = viaDelta ? delta.id : carrierId;
    entry.tracking = `${viaDelta ? 'NDX' : 'NCX'}${String(71_300 + n * 11)}EG`;
    const shipment = await ops.post(
      `${W}/orders/${entry.order.id}/shipments`,
      { carrierAccountId, trackingNumber: entry.tracking },
      201,
    );
    entry.shipmentId = shipment.id;
    count('shipments');
    for (const [sequence, [code, hours]] of eventsFor(scenario).entries()) {
      networkEvents[carrierAccountId]?.push(
        `${entry.tracking},${code},${iso(hoursAgo(hours))},${sequence + 1}`,
      );
    }
  }
  for (const [carrierAccountId, lines] of Object.entries(networkEvents)) {
    if (lines.length === 0) continue;
    const up = await ops.upload(
      `${W}/shipment-event-imports?carrierAccountId=${carrierAccountId}&fileName=fictional-network-events.csv`,
      `${['tracking_number,status,occurred_at,sequence', ...lines].join('\n')}\n`,
    );
    const preview = await ops.post(`${W}/shipment-event-imports/${up.id}/preview`, {
      encoding: up.detectedEncoding,
      delimiter: up.detectedDelimiter,
      dateFormat: 'ISO',
      mapping: {
        trackingNumber: 'tracking_number',
        status: 'status',
        occurredAt: 'occurred_at',
        sequence: 'sequence',
      },
      expectedVersion: up.version,
    });
    await ops.post(`${W}/shipment-event-imports/${up.id}/commit`, {
      mode: 'VALID_ROWS_ONLY',
      previewRevision: preview.previewRevision,
      expectedVersion: preview.version,
    });
    count('carrier events', lines.length);
  }
  await settle(ws);

  // A second fictional merchant with 5,000 orders brought in by CSV (two files, the real import
  // path), for the orders list at volume (SS-04). Same owner; the other members cannot see it.
  const volume = await owner.post('/workspaces', { name: 'Sahara Home Goods (fictional)' }, 201);
  const V = `/workspaces/${volume.id}`;
  const HEADERS = Object.values(ORDER_IMPORT_TEMPLATE_HEADERS);
  const VOLUME_ITEMS = [
    ['SH-LAMP', 'Rattan floor lamp', '1450.00'],
    ['SH-RUG', 'Kilim rug 120 x 180', '2300.00'],
    ['SH-TRAY', 'Copper serving tray', '640.00'],
    ['SH-PILLOW', 'Embroidered cushion cover', '290.00'],
    ['SH-VASE', 'Clay vase', '410.00'],
  ] as const;
  const pad = (n: number) => String(n).padStart(2, '0');
  const volumeCsv = (from: number, to: number) => {
    const lines = [HEADERS.join(',')];
    for (let n = from; n <= to; n += 1) {
      const [name, city, governorate] = CUSTOMERS[n % CUSTOMERS.length] ?? CUSTOMERS[0];
      const [sku, itemName, unit] = VOLUME_ITEMS[n % VOLUME_ITEMS.length] ?? VOLUME_ITEMS[0];
      const qty = (n % 3) + 1;
      const placed = new Date(startedAt - ((n * 7) % (60 * 24)) * HOUR - (n % 60) * 60_000);
      const when = `${dateOnly(placed)} ${pad(placed.getUTCHours())}:${pad(placed.getUTCMinutes())}`;
      const unitMinor = BigInt(unit.replace('.', ''));
      const due = unitMinor * BigInt(qty) + 4_500n;
      lines.push(
        [
          `SH-${String(n).padStart(5, '0')}`,
          when,
          name,
          `0122${String(3_000_000 + n).padStart(7, '0')}`,
          `${(n % 140) + 1} Fictional Palm Street`,
          city,
          governorate,
          'COD',
          'EGP',
          sku,
          itemName,
          String(qty),
          unit,
          '45.00',
          '0',
          pounds(due),
          '0',
        ].join(','),
      );
    }
    return `${lines.join('\n')}\n`;
  };
  for (const [from, to] of [
    [1, 2500],
    [2501, 5000],
  ] as const) {
    const up = await owner.upload(
      `${V}/imports?fileName=sahara-orders-${from}.csv`,
      volumeCsv(from, to),
    );
    const preview = await owner.post(`${V}/imports/${up.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: Object.fromEntries(Object.entries(ORDER_IMPORT_TEMPLATE_HEADERS)),
      expectedVersion: up.version,
    });
    if (preview.counts.valid !== to - from + 1) {
      throw new Error(`volume import: ${preview.counts.valid} valid of ${to - from + 1}`);
    }
    await owner.post(`${V}/imports/${up.id}/commit`, {
      mode: 'ALL_OR_NOTHING',
      previewRevision: preview.previewRevision,
      expectedVersion: preview.version,
    });
    count('volume orders', to - from + 1);
  }
  await settle(volume.id);

  // The demo server starts only when every workspace is a demo workspace (SEC-028).
  const migrator = new pg.Client({ connectionString: migratorUrl });
  await migrator.connect();
  try {
    await migrator.query('UPDATE "workspaces" SET "is_demo" = true WHERE "is_demo" = false');
  } finally {
    await migrator.end();
  }

  const totals = await db.$queryRaw<Record<string, bigint>[]>`
    SELECT (SELECT count(*) FROM "orders") AS "orders",
           (SELECT count(*) FROM "shipments") AS "shipments",
           (SELECT count(*) FROM "shipment_events") AS "shipment_events",
           (SELECT count(*) FROM "exceptions") AS "issues",
           (SELECT count(*) FROM "returns") AS "returns",
           (SELECT count(*) FROM "cod_statements") AS "cod_statements",
           (SELECT count(*) FROM "integrations") AS "integrations",
           (SELECT count(*) FROM "audit_events") AS "audit_events",
           (SELECT count(*) FROM "workspaces" WHERE "is_demo") AS "demo_workspaces"`;
  const summary = Object.entries(totals[0] ?? {})
    .map(([name, value]) => `${name}=${value}`)
    .join(' ');
  process.stdout.write(
    `Demo seeded in ${Math.round((Date.now() - startedAt) / 1000)} s: ${summary}\n` +
      `Webhook responses (signed, duplicate, bad signature): ${webhookStatuses.join(', ')}\n` +
      `Accounts: ${PEOPLE.map((p) => `${p.local}@${DOMAIN}`).join(', ')}\n`,
  );
} finally {
  await background.drain();
  await db.$disconnect();
  await workerDb.$disconnect();
}
