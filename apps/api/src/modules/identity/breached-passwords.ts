/**
 * Offline breached/common-password check (SEC-001). M1 ships a SMALL curated list of very common
 * passwords that satisfy the 12-character minimum, plus simple pattern rules. This is a partial
 * control: a full breach-corpus check (for example a k-anonymity range query or a large offline
 * list) is an open item recorded in the M1 report.
 */
const COMMON = new Set(
  [
    '123456789012',
    '1234567890123',
    '12345678901234',
    '123456123456',
    '111111111111',
    '000000000000',
    '123123123123',
    'password1234',
    'password12345',
    'password123456',
    'passwordpassword',
    'qwertyuiop12',
    'qwertyuiopas',
    'qwerty123456',
    'qwertyqwerty',
    'asdfghjkl123',
    'zxcvbnm12345',
    'iloveyou1234',
    'abc123abc123',
    'abcdefghijkl',
    'abcd1234abcd',
    'letmein12345',
    'welcome12345',
    'welcome123456',
    'administrator',
    'admin1234567',
    'changeme1234',
    'football1234',
    'baseball1234',
    'superman1234',
    'sunshine1234',
    'princess1234',
    'monkey123456',
    'dragon123456',
    'trustno1trustno1',
    'mohamed123456',
    'ahmed1234567',
    'egypt1234567',
    'cairo1234567',
    'orderbridge1',
    'orderbridge123',
  ].map((value) => value.toLowerCase()),
);

export function isBreachedOrCommon(password: string, context: string[] = []): boolean {
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return true;
  // A single repeated character, or a password that is only the user's own email/name.
  if (/^(.)\1+$/.test(password)) return true;
  for (const item of context) {
    const value = item.toLowerCase().trim();
    if (value.length >= 4 && (lower === value || lower === value.split('@')[0])) return true;
  }
  return false;
}
