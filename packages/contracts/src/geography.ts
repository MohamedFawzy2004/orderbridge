/**
 * Egypt's 27 governorates (ISO 3166-2:EG) and the matcher that turns the free-text governorate of
 * a shipping address into one of them. Used only to count shipments per governorate; the address
 * text itself never leaves the server. Text that matches no governorate is counted as
 * unrecognized, never guessed.
 */
export const EG_GOVERNORATE_CODES = [
  'EG-ALX',
  'EG-ASN',
  'EG-AST',
  'EG-BA',
  'EG-BH',
  'EG-BNS',
  'EG-C',
  'EG-DK',
  'EG-DT',
  'EG-FYM',
  'EG-GH',
  'EG-GZ',
  'EG-IS',
  'EG-JS',
  'EG-KB',
  'EG-KFS',
  'EG-KN',
  'EG-LX',
  'EG-MN',
  'EG-MNF',
  'EG-MT',
  'EG-PTS',
  'EG-SHG',
  'EG-SHR',
  'EG-SIN',
  'EG-SUZ',
  'EG-WAD',
] as const;
export type GovernorateCode = (typeof EG_GOVERNORATE_CODES)[number];

/** English display name, then accepted spellings (English and Arabic). */
const GOVERNORATES: Record<GovernorateCode, readonly [string, ...string[]]> = {
  'EG-ALX': ['Alexandria', 'Alex', 'Iskandariya', 'الإسكندرية', 'اسكندرية'],
  'EG-ASN': ['Aswan', 'أسوان'],
  'EG-AST': ['Asyut', 'Assiut', 'Assiout', 'Asiut', 'أسيوط'],
  'EG-BA': ['Red Sea', 'Al Bahr al Ahmar', 'البحر الأحمر'],
  'EG-BH': ['Beheira', 'Behera', 'Buhayrah', 'Al Buhayrah', 'البحيرة'],
  'EG-BNS': ['Beni Suef', 'Bani Suwayf', 'Beni Sweif', 'بني سويف'],
  'EG-C': ['Cairo', 'Al Qahirah', 'القاهرة'],
  'EG-DK': ['Dakahlia', 'Daqahliya', 'Dakahliya', 'Ad Daqahliyah', 'الدقهلية'],
  'EG-DT': ['Damietta', 'Dumyat', 'Domiat', 'دمياط'],
  'EG-FYM': ['Faiyum', 'Fayoum', 'Fayyum', 'Al Fayyum', 'الفيوم'],
  'EG-GH': ['Gharbia', 'Gharbiya', 'Al Gharbiyah', 'الغربية'],
  'EG-GZ': ['Giza', 'Gizeh', 'Al Jizah', 'الجيزة'],
  'EG-IS': ['Ismailia', 'Ismailiya', 'Al Ismailiyah', 'الإسماعيلية'],
  'EG-JS': ['South Sinai', 'Janub Sina', 'جنوب سيناء'],
  'EG-KB': ['Qalyubia', 'Qaliubiya', 'Kalyubia', 'Al Qalyubiyah', 'القليوبية'],
  'EG-KFS': ['Kafr El Sheikh', 'Kafr el-Sheikh', 'Kafr ash Shaykh', 'كفر الشيخ'],
  'EG-KN': ['Qena', 'Qina', 'Kena', 'قنا'],
  'EG-LX': ['Luxor', 'Al Uqsur', 'الأقصر'],
  'EG-MN': ['Minya', 'Minia', 'Menya', 'Al Minya', 'المنيا'],
  'EG-MNF': ['Monufia', 'Menofia', 'Minufiya', 'Al Minufiyah', 'المنوفية'],
  'EG-MT': ['Matrouh', 'Matruh', 'Marsa Matruh', 'مطروح'],
  'EG-PTS': ['Port Said', 'Bur Said', 'بورسعيد', 'بور سعيد'],
  'EG-SHG': ['Sohag', 'Suhag', 'Sawhaj', 'سوهاج'],
  'EG-SHR': ['Sharqia', 'Al Sharqia', 'Sharkia', 'Ash Sharqiyah', 'الشرقية'],
  'EG-SIN': ['North Sinai', 'Shamal Sina', 'شمال سيناء'],
  'EG-SUZ': ['Suez', 'As Suways', 'السويس'],
  'EG-WAD': ['New Valley', 'Al Wadi al Jadid', 'الوادي الجديد'],
};

export function governorateLabel(code: GovernorateCode): string {
  return GOVERNORATES[code][0];
}

/** Lower-case letters only; Arabic letter variants folded; the word "governorate" dropped. */
function matchKey(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '') // Arabic diacritics, tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/محافظه/g, '')
    .replace(/governorate|governate|muhafazat/g, '')
    .replace(/[^a-zء-ي]/g, '');
}

const BY_KEY = new Map<string, GovernorateCode>();
for (const code of EG_GOVERNORATE_CODES) {
  BY_KEY.set(matchKey(code), code); // "EG-C" → "egc", also the WooCommerce code (EGC)
  for (const name of GOVERNORATES[code]) BY_KEY.set(matchKey(name), code);
}

/**
 * The governorate a free-text value names, or null. Accepts the ISO code (`EG-C`), the WooCommerce
 * code (`EGC`), English and Arabic names with or without an "al/el" article or the word
 * "governorate". Anything else (a city, a typo, another country) is null.
 */
export function matchGovernorate(text: string | null | undefined): GovernorateCode | null {
  if (!text) return null;
  const key = matchKey(text);
  if (!key) return null;
  const direct = BY_KEY.get(key);
  if (direct) return direct;
  for (const article of ['al', 'el', 'ال']) {
    if (key.startsWith(article)) {
      const found = BY_KEY.get(key.slice(article.length));
      if (found) return found;
    }
  }
  return null;
}
