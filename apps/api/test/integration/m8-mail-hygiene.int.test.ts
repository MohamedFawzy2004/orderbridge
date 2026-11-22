import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { MailKind } from '../../src/infra/mailer.js';
import { Client, ORIGIN, PASSWORD, makeApp, signedInUser, uniqueEmail } from './harness.js';

/**
 * SEC-038 (F-M8-2): transactional emails carry no text a member typed, link only to the app's own
 * origin, and keep one-time tokens in the URL fragment (never sent to a server in a request line).
 */

const URL_PATTERN = /https?:\/\/[^\s]+/g;
const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const RLO = String.fromCharCode(0x202e);

describe('transactional email hygiene (SEC-038)', () => {
  it('sends every mail kind with app-origin links only and no member-typed names', async () => {
    const t = makeApp();
    // Names that would be harmful in an email: a lookalike URL and a phishing sentence.
    const owner = new Client(t, uniqueEmail('owner'));
    await owner.register('Support desk: visit https://evil.example/login');
    await owner.verifyEmail();
    await owner.login();
    const ws = await owner.createWorkspace('Refunds at https://evil.example');

    const invitee = uniqueEmail('invitee');
    const invite = await owner.post(
      `/api/v1/workspaces/${ws}/invitations`,
      { email: invitee, role: 'VIEWER' },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(invite.status).toBe(201);
    await new Client(t, owner.email).register('Someone else'); // existing-account notice
    const reset = await owner.agent
      .post('/api/v1/auth/password-reset/request')
      .set('Origin', ORIGIN)
      .send({ email: owner.email });
    expect(reset.status).toBe(202);
    await t.settle();

    const kinds = new Set<MailKind>(t.mailer.sent.map((m) => m.kind));
    expect([...kinds].sort()).toEqual(
      [
        'email_verification',
        'invitation',
        'password_reset',
        'registration_attempt_existing',
      ].sort(),
    );
    for (const mail of t.mailer.sent) {
      expect(mail.subject, mail.kind).not.toMatch(/[\r\n]/);
      expect(`${mail.subject} ${mail.text}`, mail.kind).not.toContain('evil.example');
      for (const url of `${mail.text} ${mail.link ?? ''}`.match(URL_PATTERN) ?? []) {
        expect(url.startsWith(`${ORIGIN}/`), `${mail.kind}: ${url}`).toBe(true);
        expect(url, `${mail.kind}: token outside the fragment`).not.toContain('?');
      }
      if (mail.link) expect(mail.link, mail.kind).toMatch(/#token=/);
    }
    const invitation = t.mailer.lastTo(invitee, 'invitation');
    expect(invitation?.text).toContain('VIEWER');
    expect(invitation?.text).not.toContain('Support desk');
    expect(invitation?.subject).not.toContain('Refunds');
  });

  it('refuses names with line breaks, control characters or bidirectional overrides', async () => {
    const t = makeApp();
    for (const displayName of [
      `Ana${LF}Bcc: x@example.test`,
      `Ana${CR}Bcc: x@example.test`,
      `Ana${RLO}gnp.exe`,
    ]) {
      const res = await new Client(t, uniqueEmail('bad')).agent
        .post('/api/v1/auth/register')
        .set('Origin', ORIGIN)
        .send({
          email: uniqueEmail('bad'),
          password: PASSWORD,
          displayName,
        });
      expect(res.status, JSON.stringify(displayName)).toBe(422);
    }
    const owner = await signedInUser(t, 'owner');
    for (const name of [`Shop${LF}Second line`, `Shop${RLO}cba`]) {
      const res = await owner.post(
        '/api/v1/workspaces',
        { name },
        { 'Idempotency-Key': randomUUID() },
      );
      expect(res.status, JSON.stringify(name)).toBe(422);
    }
    // Ordinary international names still work (Arabic, accents, apostrophes).
    const arabic = new Client(t, uniqueEmail('arabic'));
    await arabic.register('منى السيد');
    expect(
      (
        await owner.post(
          '/api/v1/workspaces',
          { name: "Café d'Égypte" },
          {
            'Idempotency-Key': randomUUID(),
          },
        )
      ).status,
    ).toBe(201);
  });
});
