import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  hotp,
  matchTotp,
  otpauthUri,
  totpStep,
} from '../../src/modules/identity/totp.js';
import { openSecret, sealSecret } from '../../src/infra/secret-box.js';
import { randomBytes } from 'node:crypto';

/** RFC 6238 Appendix B: the SHA-1 seed is the ASCII string "12345678901234567890". */
const RFC_SEED = Buffer.from('12345678901234567890', 'ascii');
const at = (unixSeconds: number) => new Date(unixSeconds * 1000);

describe('TOTP (RFC 6238, M7 D-2)', () => {
  it('matches every SHA-1 test vector of RFC 6238 Appendix B (8 digits)', () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, expected] of vectors) {
      expect(hotp(RFC_SEED, totpStep(at(seconds)), 8)).toBe(expected);
    }
  });

  it('matches RFC 4226 Appendix D HOTP values (6 digits)', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676'];
    expected.forEach((value, counter) => expect(hotp(RFC_SEED, counter)).toBe(value));
  });

  it('accepts the current step and one step either side, nothing further', () => {
    const now = at(1111111111); // step 37037037
    const step = totpStep(now);
    expect(matchTotp(RFC_SEED, hotp(RFC_SEED, step), now)).toBe(step);
    expect(matchTotp(RFC_SEED, hotp(RFC_SEED, step - 1), now)).toBe(step - 1);
    expect(matchTotp(RFC_SEED, hotp(RFC_SEED, step + 1), now)).toBe(step + 1);
    expect(matchTotp(RFC_SEED, hotp(RFC_SEED, step - 2), now)).toBeNull();
    expect(matchTotp(RFC_SEED, hotp(RFC_SEED, step + 2), now)).toBeNull();
  });

  it('refuses anything that is not exactly six digits', () => {
    const now = at(1111111111);
    const code = hotp(RFC_SEED, totpStep(now));
    for (const bad of [
      '',
      '12345',
      '1234567',
      ` ${code}`,
      `${code.slice(0, 5)}a`,
      '１２３４５６',
    ]) {
      expect(matchTotp(RFC_SEED, bad, now)).toBeNull();
    }
  });

  it('a code for another secret does not match', () => {
    const now = at(1111111111);
    const other = Buffer.from('ABCDEFGHIJKLMNOPQRST', 'ascii');
    const code = hotp(other, totpStep(now));
    // Different secrets can collide by chance (1 in 10^6 per step); this pair does not.
    expect(matchTotp(RFC_SEED, code, now)).toBeNull();
  });

  it('encodes and decodes base32 per RFC 4648 §10', () => {
    const cases: [string, string][] = [
      ['', ''],
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [plain, encoded] of cases) {
      expect(base32Encode(Buffer.from(plain))).toBe(encoded);
      expect(base32Decode(encoded).toString()).toBe(plain);
    }
    expect(base32Decode('mzxw 6ytb oi==').toString()).toBe('foobar');
    expect(() => base32Decode('MZXW1')).toThrow();
    const random = randomBytes(20);
    expect(base32Decode(base32Encode(random)).equals(random)).toBe(true);
  });

  it('builds an otpauth link with issuer, label and parameters', () => {
    const uri = otpauthUri('JBSWY3DPEHPK3PXP', 'OrderBridge', 'owner@example.test');
    const url = new URL(uri);
    expect(url.protocol).toBe('otpauth:');
    expect(uri.startsWith('otpauth://totp/OrderBridge:owner%40example.test?')).toBe(true);
    expect(url.searchParams.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(url.searchParams.get('issuer')).toBe('OrderBridge');
    expect(url.searchParams.get('algorithm')).toBe('SHA1');
    expect(url.searchParams.get('digits')).toBe('6');
    expect(url.searchParams.get('period')).toBe('30');
  });
});

describe('Secret box for TOTP secrets', () => {
  const keys = { current: 1, byVersion: new Map([[1, randomBytes(32)]]) };

  it('binds the sealed TOTP secret to its user', () => {
    const sealed = sealSecret(keys, { userId: 'u-1', kind: 'mfa_totp' }, 'secret-value');
    expect(openSecret(keys, { userId: 'u-1', kind: 'mfa_totp' }, sealed.ciphertext)).toBe(
      'secret-value',
    );
    expect(() =>
      openSecret(keys, { userId: 'u-2', kind: 'mfa_totp' }, sealed.ciphertext),
    ).toThrow();
    // Never decrypts as an integration secret either.
    expect(() =>
      openSecret(
        keys,
        { workspaceId: 'user', integrationId: 'u-1', kind: 'mfa_totp' },
        sealed.ciphertext,
      ),
    ).toThrow();
  });
});
