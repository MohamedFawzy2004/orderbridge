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
