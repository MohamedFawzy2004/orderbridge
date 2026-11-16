import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * SSRF guard for storefront URLs (FR-045, T-031, SEC-017).
 *
 * Production rule: `https`, a DNS host name (no IP literal, no credentials, no path/query/fragment,
 * default port), and every resolved address public. The request then connects to the address that
 * was checked (pinned), so a DNS answer that changes between check and connect (rebinding) cannot
 * reach an internal address. Redirects are never followed (see woo-client.ts).
 *
 * DR-053 D-3: exact origins in `INTEGRATION_DEV_ALLOWED_ORIGINS` (development/test only, enforced in
 * config.ts) skip the public-address and HTTPS rules so a local WooCommerce can be reached.
 */

export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;

export const systemResolver: Resolver = async (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

export class UnsafeUrlError extends Error {
  constructor(
    readonly code:
      | 'URL_INVALID'
      | 'URL_NOT_HTTPS'
      | 'URL_HAS_CREDENTIALS'
      | 'URL_HAS_PATH'
      | 'URL_IP_LITERAL'
      | 'URL_PORT'
      | 'DNS_FAILED'
      | 'ADDRESS_NOT_PUBLIC',
    message: string,
  ) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 96], // unspecified, loopback and IPv4-compatible ::a.b.c.d (deprecated, embeds IPv4)
  ['64:ff9b:1::', 48], // local-use NAT64 (RFC 8215): translator-defined, may reach private IPv4
  ['2001::', 32], // Teredo: tunnels to an embedded (obfuscated) IPv4 address
  ['2002::', 16], // 6to4: routes to the IPv4 address in bits 16–48
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** IPv4 embedded in an IPv6 address (mapped `::ffff:a.b.c.d`, NAT64 `64:ff9b::/96`), if any. */
function embeddedIpv4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1] ?? null;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1] ?? '0', 16);
    const lo = parseInt(hex[2] ?? '0', 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) {
    const v4 = embeddedIpv4(address);
    if (v4) return isPublicAddress(v4);
    if (address.toLowerCase().startsWith('::ffff:') || address.toLowerCase().startsWith('64:ff9b:'))
      return false; // an embedded form we could not read: refuse
    return !blocked.check(address, 'ipv6');
  }
  return false;
}

export interface CheckedTarget {
  /** Normalized origin, stored as the integration's store URL. */
  origin: string;
  hostname: string;
  protocol: 'https:' | 'http:';
  port: number;
  /** Address to connect to (checked). Absent for an allowed development origin. */
  pinnedAddress?: { address: string; family: 4 | 6 };
  devException: boolean;
}

/** Validates the shape of a store URL without DNS. Returns the normalized origin. */
export function normalizeStoreUrl(input: string, devAllowedOrigins: readonly string[]): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new UnsafeUrlError(
      'URL_INVALID',
      'Enter the full store address, for example https://shop.example.com.',
    );
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError(
      'URL_HAS_CREDENTIALS',
      'The store address must not contain a user name or password.',
    );
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new UnsafeUrlError(
      'URL_HAS_PATH',
      'Enter the store address only, without a path or query.',
    );
  }
  if (devAllowedOrigins.includes(url.origin)) return url.origin;
  if (url.protocol !== 'https:') {
    throw new UnsafeUrlError('URL_NOT_HTTPS', 'The store address must start with https://.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0 || !host.includes('.')) {
    throw new UnsafeUrlError(
      'URL_IP_LITERAL',
      'Use the store’s domain name, not an IP address or local name.',
    );
  }
  if (url.port !== '') {
    throw new UnsafeUrlError('URL_PORT', 'The store must use the standard HTTPS port.');
  }
  return url.origin;
}

/** Shape check plus DNS: every resolved address must be public; the first is pinned. */
export async function checkStoreTarget(
  input: string,
  devAllowedOrigins: readonly string[],
  resolve: Resolver = systemResolver,
): Promise<CheckedTarget> {
  const origin = normalizeStoreUrl(input, devAllowedOrigins);
  const url = new URL(origin);
  const protocol = url.protocol as 'https:' | 'http:';
  const port = url.port ? Number(url.port) : protocol === 'https:' ? 443 : 80;
  if (devAllowedOrigins.includes(origin)) {
    return { origin, hostname: url.hostname, protocol, port, devException: true };
  }
  let answers: { address: string; family: number }[];
  try {
    answers = await resolve(url.hostname);
  } catch {
    throw new UnsafeUrlError('DNS_FAILED', 'The store address could not be found.');
  }
  if (answers.length === 0) {
    throw new UnsafeUrlError('DNS_FAILED', 'The store address could not be found.');
  }
  // All answers must be public: a resolver may hand out any of them on the next lookup.
  if (answers.some((answer) => !isPublicAddress(answer.address))) {
    throw new UnsafeUrlError(
      'ADDRESS_NOT_PUBLIC',
      'The store address points to a private or reserved network.',
    );
  }
  const first = answers[0]!;
  return {
    origin,
    hostname: url.hostname,
    protocol,
    port,
    pinnedAddress: { address: first.address, family: first.family === 6 ? 6 : 4 },
    devException: false,
  };
}
