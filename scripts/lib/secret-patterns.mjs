/**
 * Secret patterns for the repository scanner (SEC-025, T-075). Deliberately conservative: it is a
 * guard rail for obvious mistakes, not a replacement for a dedicated scanner in CI (see report).
 */
export const PATTERNS = [
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/ },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    id: 'github-token',
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/,
  },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'stripe-live-key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  // A connection string with an inline password that is not a ${VAR}/<placeholder>.
  { id: 'db-url-password', re: /\bpostgres(?:ql)?:\/\/[^:\s/'"]+:(?![<$])[^@\s'"]{6,}@/ },
  // KEY=value assignments for secret-named keys with a long literal value.
  {
    id: 'secret-assignment',
    re: /\b[A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[:=]\s*['"]?(?![<$])[A-Za-z0-9+/_-]{24,}['"]?/,
  },
];

/** Returns one finding per matching line: { line, id }. Never returns the matched text itself. */
export function scanText(text) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line.includes('secret-scan: allow')) return;
    for (const { id, re } of PATTERNS) {
      if (re.test(line)) findings.push({ line: index + 1, id });
    }
  });
  return findings;
}
