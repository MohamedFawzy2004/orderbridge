import { describe, expect, it } from 'vitest';
import { PERMISSION_MATRIX, canReach, grantFor } from './permissions.js';
import { ROLES } from './roles.js';

describe('permission matrix (docs/02 §5)', () => {
  it('defines every role for every permission', () => {
    for (const [key, row] of Object.entries(PERMISSION_MATRIX)) {
      expect(Object.keys(row).sort(), key).toEqual([...ROLES].sort());
    }
  });

  it('keeps administration rights with OWNER only', () => {
    for (const role of ROLES) {
      const expected = role === 'OWNER';
      expect(canReach(role, 'member.manage'), role).toBe(expected);
      expect(canReach(role, 'workspace.settings.manage'), role).toBe(expected);
      expect(canReach(role, 'integration.manage'), role).toBe(expected);
    }
  });

  it('matches the approved scoped entries for audit.read', () => {
    expect(grantFor('OWNER', 'audit.read')).toBe('Y');
    expect(grantFor('OPERATIONS_MANAGER', 'audit.read')).toBe('S');
    expect(grantFor('SUPPORT_AGENT', 'audit.read')).toBe('S');
    expect(grantFor('FINANCE', 'audit.read')).toBe('S');
    expect(grantFor('VIEWER', 'audit.read')).toBe('N');
  });

  it('keeps the F-09 and F-10 fixes approved under DR-019', () => {
    expect(grantFor('FINANCE', 'exception.assign')).toBe('S');
    expect(grantFor('SUPPORT_AGENT', 'return.cancel')).toBe('S');
    expect(grantFor('FINANCE', 'note.create')).toBe('S');
  });

  it('never grants VIEWER a write permission', () => {
    const writes = Object.keys(PERMISSION_MATRIX).filter(
      (key) => !key.endsWith('.read') && key !== 'workspace.read',
    ) as (keyof typeof PERMISSION_MATRIX)[];
    for (const key of writes) {
      expect(grantFor('VIEWER', key), key).toBe('N');
    }
  });
});
