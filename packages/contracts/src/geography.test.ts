import { describe, expect, it } from 'vitest';
import { EG_GOVERNORATE_CODES, governorateLabel, matchGovernorate } from './geography.js';

describe('matchGovernorate', () => {
  it('matches every governorate by its own label and ISO code', () => {
    expect(EG_GOVERNORATE_CODES).toHaveLength(27);
    for (const code of EG_GOVERNORATE_CODES) {
      expect(matchGovernorate(governorateLabel(code))).toBe(code);
      expect(matchGovernorate(code)).toBe(code);
    }
  });

  it('accepts WooCommerce codes, case, spacing, articles, Arabic and the word governorate', () => {
    expect(matchGovernorate('EGC')).toBe('EG-C');
    expect(matchGovernorate('EGKFS')).toBe('EG-KFS');
    expect(matchGovernorate('  cairo ')).toBe('EG-C');
    expect(matchGovernorate('Cairo Governorate')).toBe('EG-C');
    expect(matchGovernorate('El Giza')).toBe('EG-GZ');
    expect(matchGovernorate('Al Sharqia')).toBe('EG-SHR');
    expect(matchGovernorate('Kafr el-Sheikh')).toBe('EG-KFS');
    expect(matchGovernorate('القاهرة')).toBe('EG-C');
    expect(matchGovernorate('محافظة الجيزة')).toBe('EG-GZ');
    expect(matchGovernorate('الاسكندريه')).toBe('EG-ALX');
    expect(matchGovernorate('Alexandria')).toBe('EG-ALX');
  });

  it('never guesses: cities, typos, other places and empty text are null', () => {
    for (const text of ['Nasr City', 'Kairo', 'Atlantis', 'Riyadh', '', '   ', null, undefined]) {
      expect(matchGovernorate(text)).toBeNull();
    }
  });
});
