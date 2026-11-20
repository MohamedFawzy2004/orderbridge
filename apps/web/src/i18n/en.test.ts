import { AUDIT_ACTIONS } from '@orderbridge/contracts';
import { describe, expect, it } from 'vitest';
import { en } from './en';
import { enM3 } from './en-m3';
import { enM4 } from './en-m4';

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

  it('keeps shipments, exceptions and returns strings lazy until a screen registers them (R-031)', async () => {
    const eager = en as Record<string, string>;
    expect(eager['exc.title']).toBeUndefined();
    expect(eager['ret.title']).toBeUndefined();
    const { t } = await import('./index');
    expect(() => t('exc.title')).toThrow(/bundle not registered/);
    await import('../pages/shipments/api');
    expect(t('exc.title')).toBe('Action Center');
    expect(t('ret.title')).toBe('Returns');
  });

  it('every source file that uses a shipments, exceptions or returns string registers that bundle', () => {
    // Outside tests an unregistered key renders as the key itself, so this is checked statically.
    const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!./**'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const keys = [...Object.keys(enM3), ...Object.keys(enM4)];
    const missing = Object.entries(sources)
      .filter(([, body]) => keys.some((key) => body.includes(`'${key}'`)))
      .filter(([, body]) => !body.includes("i18n/operations'"))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });
});
