/**
 * Phone normalization and masking (FR-016). Egyptian numbers become E.164 (+20…) when they parse;
 * the raw text is always kept. Masked display: `+20 1•• ••• •123` (country code, first digit of the
 * national number, last three digits).
 */

const DIGIT_MAP: Record<string, string> = {};
for (let i = 0; i < 10; i += 1) {
  DIGIT_MAP[String.fromCharCode(0x0660 + i)] = String(i);
  DIGIT_MAP[String.fromCharCode(0x06f0 + i)] = String(i);
}

export interface NormalizedPhone {
  raw: string;
  e164: string | null;
  last4: string | null;
}

/** Egyptian national significant numbers: mobile 1X + 8 digits, landline 2/3/4/5/6/8/9 + 8 digits. */
function egyptE164(national: string): string | null {
  if (/^1[0125][0-9]{8}$/.test(national)) return `+20${national}`;
  if (/^[2-9][0-9]{7,8}$/.test(national)) return `+20${national}`;
  return null;
}

export function normalizePhone(input: string): NormalizedPhone {
  const raw = input.trim().slice(0, 40);
  const ascii = raw.replace(/[٠-٩۰-۹]/g, (d) => DIGIT_MAP[d] ?? d);
  const compact = ascii.replace(/[\s\-().]/g, '');
  const digits = compact.replace(/\D/g, '');
  const last4 = digits.length >= 4 ? digits.slice(-4) : null;

  let e164: string | null = null;
  if (/^(\+|00)?[0-9]+$/.test(compact)) {
    if (compact.startsWith('+20')) e164 = egyptE164(compact.slice(3));
    else if (compact.startsWith('0020')) e164 = egyptE164(compact.slice(4));
    else if (compact.startsWith('+') || compact.startsWith('00')) {
      const international = compact.startsWith('+') ? compact.slice(1) : compact.slice(2);
      e164 = /^[1-9][0-9]{6,14}$/.test(international) ? `+${international}` : null;
    } else if (/^20[0-9]{9,10}$/.test(compact)) e164 = egyptE164(compact.slice(2));
    else if (compact.startsWith('0')) e164 = egyptE164(compact.slice(1));
  }
  return { raw, e164, last4 };
}

/** Masked form for any role. Never reveals more than the last three digits. */
export function maskPhone(e164: string | null, raw: string | null): string | null {
  if (e164?.startsWith('+20')) {
    const national = e164.slice(3);
    return `+20 ${national.slice(0, 1)}•• ••• •${national.slice(-3)}`;
  }
  const digits = (e164 ?? raw ?? '').replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length < 6) return '•••';
  return `${e164 ? '+' : ''}••• ••• ${digits.slice(-3)}`;
}
