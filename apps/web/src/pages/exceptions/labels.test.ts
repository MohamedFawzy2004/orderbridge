import { describe, expect, it } from 'vitest';
import { categoryLabel, exceptionStatusLabel, severityLabel, typeLabel } from './api';

describe('issue code labels (R-031: the M3 strings load lazily)', () => {
  it('words codes whose labels live in the lazy bundle', () => {
    expect(exceptionStatusLabel('RESOLVED')).toBe('Resolved');
    expect(typeLabel('DELIVERY_FAILED')).toBe('Delivery failed');
    expect(severityLabel('S2')).toBe('S2 high');
    expect(categoryLabel('LOGISTICS')).toBe('Logistics');
  });

  it('shows an unknown code as sent', () => {
    expect(typeLabel('NOT_A_TYPE')).toBe('NOT_A_TYPE');
  });
});
