import { describe, expect, it } from 'vitest';
import { manualOrderBody } from '../fixtures/orders.js';
import { makeApp, signedInUser } from './harness.js';
import { base, key } from './m3-harness.js';
import { connectStore, deliver, fakeStore, publicIdOf, sign, wooOrder } from './m6-harness.js';

/**
 * T-040 beyond sign-in (M7 slice 9): customer contact details, storefront credentials and webhook
 * signatures never reach the log stream, on success or on refusal. Fictional values only.
 */
describe('logs never contain customer data or integration secrets (T-040)', () => {
  it('order PII, REST keys, webhook secret and signatures stay out of the logs', async () => {
    const store = fakeStore();
    const t = makeApp({}, { integrationNet: store.net });
    const owner = await signedInUser(t, 'logs-ops');
    const ws = await owner.createWorkspace();

    const phone = '01009876543';
    const line1 = '7 Fictional Lane, Floor 3';
    const order = await owner.post(
      `${base(ws)}/orders`,
      manualOrderBody({
        customer: {
          name: 'Fictional Log Person',
          phone,
          address: { line1, city: 'Nasr City', governorate: 'Cairo' },
        },
      }),
      key(),
    );
    expect(order.status, order.text).toBe(201);
    // A rejected request with the same data (validation error) is logged too.
    const bad = await owner.post(
      `${base(ws)}/orders`,
      manualOrderBody({
        customer: { name: 'Fictional Log Person', phone, address: { line1, city: 'Nasr City' } },
        currency: 'XXX',
      }),
      key(),
    );
    expect(bad.status).toBe(422);

    const { res, webhookSecret, integration } = await connectStore(owner, ws, store);
    expect(res.status, res.text).toBe(201);
    const body = JSON.stringify(wooOrder({ billing: { phone, address_1: line1 } }));
    const good = await deliver(t, publicIdOf(integration.webhookUrl), body, {
      secret: webhookSecret,
    });
    const forged = sign(body, 'not-the-secret');
    const refused = await deliver(t, publicIdOf(integration.webhookUrl), body, {
      signature: forged,
    });
    expect(good.status).toBeLessThan(300);
    expect(refused.status).toBe(401);
    await t.settle();

    const all = t.logs.join('\n');
    expect(all).toMatch(/webhook rejected: bad signature/); // the refusal itself is logged
    for (const secret of [
      phone,
      line1,
      'Fictional Log Person',
      store.accept.consumerKey,
      store.accept.consumerSecret,
      webhookSecret,
      sign(body, webhookSecret),
      forged,
    ]) {
      expect(all, `log contains ${secret.slice(0, 6)}…`).not.toContain(secret);
    }
  });
});
