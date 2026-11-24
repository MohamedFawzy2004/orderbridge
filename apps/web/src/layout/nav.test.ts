import { describe, expect, it } from 'vitest';
import { ROLES, canReach } from '@orderbridge/contracts';
import { NAV_GROUPS, NAV_ITEMS, activeItem, navFor } from './nav';

describe('grouped navigation (final signature shell)', () => {
  it('puts every item in a known group', () => {
    const groups = new Set(NAV_GROUPS.map((g) => g.key));
    for (const item of NAV_ITEMS) expect(groups.has(item.group)).toBe(true);
  });

  it('shows a role only items it may open', () => {
    for (const role of ROLES) {
      for (const item of navFor(role)) {
        expect(item.roles).toContain(role);
        if (item.permission) expect(canReach(role, item.permission)).toBe(true);
      }
    }
    expect(navFor('VIEWER').map((i) => i.key)).not.toContain('import');
    expect(navFor('OWNER').map((i) => i.key)).toContain('carriers');
  });

  it('marks the longest matching section, by whole path segments', () => {
    const items = navFor('OWNER');
    expect(activeItem(items, '/w/ws/shipments')?.key).toBe('shipments');
    expect(activeItem(items, '/w/ws/shipments/carriers')?.key).toBe('carriers');
    expect(activeItem(items, '/w/ws/orders/import')?.key).toBe('import');
    expect(activeItem(items, '/w/ws/orders/123')?.key).toBe('orders');
    expect(activeItem(items, '/w/ws/integrations/jobs')?.key).toBe('jobs');
    expect(activeItem(items, '/w/ws/ordersx')).toBeUndefined();
  });
});
