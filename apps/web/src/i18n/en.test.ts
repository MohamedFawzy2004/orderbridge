import { AUDIT_ACTIONS } from '@orderbridge/contracts';
import { describe, expect, it } from 'vitest';
import { en } from './en';

describe('audit action labels (M1 UI audit P2-1)', () => {
  it('every audit action code has a plain-language English label', () => {
    for (const code of Object.keys(AUDIT_ACTIONS)) {
      const label = (en as Record<string, string>)[`audit.action.${code}`];
      expect(label, code).toBeTruthy();
      expect(label, code).not.toContain('.');
    }
  });
});

describe('lazy message bundles (initial JS budget)', () => {
  it('keeps COD screen strings out of the eager catalogue until the COD chunk registers them', async () => {
    expect((en as Record<string, string>)['cod.title']).toBeUndefined();
    const { t } = await import('./index');
    expect(() => t('cod.title')).toThrow(/bundle not registered/);
    await import('../pages/cod/api');
    expect(t('cod.title')).toBe('COD statements');
  });
});
