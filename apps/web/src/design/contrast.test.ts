import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseColorTokens } from './contrast';

/**
 * T-060 / DESIGN_SYSTEM §2.1: contrast is computed from the SHIPPED token file, not copied numbers.
 * Text pairs need 4.5:1 (WCAG 1.4.3); control borders, focus ring and status icons need 3:1 (1.4.11).
 */
const css = readFileSync(resolve(import.meta.dirname, '../styles/app.css'), 'utf8');
const t = parseColorTokens(css);

const TEXT_PAIRS: [fg: string, bg: string][] = [
  ['text', 'surface'],
  ['text', 'canvas'],
  ['text', 'surface-subtle'],
  ['text-muted', 'surface'],
  ['text-muted', 'canvas'],
  ['text-muted', 'surface-subtle'],
  ['text-subtle', 'surface'],
  ['action-text', 'surface'],
  ['action-text', 'canvas'],
  ['action-text', 'surface-subtle'],
  ['action-text-strong', 'surface'],
  ['white', 'action'],
  ['white', 'action-strong'],
  ['white', 'danger-solid'],
  ['brand-text', 'surface'],
  ['danger', 'surface'],
  ['danger', 'danger-bg'],
  ['warning', 'warning-bg'],
  ['success', 'success-bg'],
  ['info', 'info-bg'],
  ['text-subtle', 'canvas'],
  ['text-subtle', 'surface-subtle'],
  ['text', 'surface-sunken'],
  ['text-muted', 'surface-sunken'],
  ['text-subtle', 'surface-sunken'],
  // §9 Control Tower shell and emphasis
  ['nav-text', 'nav'],
  ['nav-muted', 'nav'],
  ['nav-text', 'nav-raised'],
  ['nav-strong', 'nav-active'],
  ['ops', 'surface'],
  ['ops', 'ops-bg'],
  ['action-text', 'action-bg'],
  ['text', 'action-bg'],
  // §10 premium shell and analytics
  ['nav-text', 'nav-deep'],
  ['nav-muted', 'nav-deep'],
  ['nav-muted', 'nav-raised'],
  ['insight', 'surface'],
  ['insight', 'insight-bg'],
  ['text-muted', 'surface-sunken'],
  // §11 signature deck
  ['deck-text', 'deck'],
  ['deck-muted', 'deck'],
  ['deck-text', 'deck-raised'],
  ['deck-muted', 'deck-raised'],
  ['white', 'nav-glow'],
  ['deck-accent', 'deck'],
  ['deck-accent-strong', 'deck'],
  ['deck-muted', 'deck-sunken'],
  // §12 dark workspace: status text on its own tint and on the raised surface
  ['danger', 'surface-subtle'],
  ['warning', 'surface'],
  ['success', 'surface'],
  ['info', 'surface'],
  ['brand-text', 'canvas'],
  ['text-muted', 'deck'],
  // §12 heatmap cell ink: white on steps 1–3, canvas ink on steps 4–5
  ['white', 'heat-1'],
  ['white', 'heat-2'],
  ['white', 'heat-3'],
  ['canvas', 'heat-4'],
  ['canvas', 'heat-5'],
];

const NON_TEXT_PAIRS: [fg: string, bg: string][] = [
  ['border-control', 'surface'],
  ['border-control', 'surface-sunken'],
  ['border-control', 'canvas'],
  ['focus', 'surface'],
  ['focus', 'canvas'],
  ['warning-icon', 'surface'],
  ['success-icon', 'surface'],
  ['danger', 'surface'],
  // §9: the navy shell's focus ring and selected-item line
  ['nav-focus', 'nav'],
  ['nav-focus', 'nav-active'],
  ['nav-line', 'nav'],
  // §9: chart marks (always paired with a text value)
  ['bar-danger', 'surface'],
  ['bar-warning', 'surface'],
  ['bar-success', 'surface'],
  ['bar-info', 'surface'],
  ['bar-ops', 'surface'],
  ['bar-action', 'surface'],
  ['bar-neutral', 'surface'],
  ['bar-insight', 'surface'],
  ['nav-focus', 'nav-deep'],
  ['nav-line', 'nav-raised'],
  // §11 deck marks and focus; stage meaning on light surfaces
  ['deck-accent', 'deck'],
  ['deck-accent', 'deck-raised'],
  ['deck-control', 'deck'],
  ['deck-idle', 'deck'],
  ['deck-path', 'deck'],
  ['deck-done', 'deck'],
  ['deck-off', 'deck'],
  ['flow-path', 'surface'],
  ['flow-done', 'surface'],
  ['flow-off', 'surface'],
  ['flow-idle', 'surface'],
  // §12 the action fill is a mark on dark surfaces; the map ramps' brightest steps on the deck
  ['action', 'surface'],
  ['action', 'canvas'],
  ['focus', 'surface-subtle'],
  ['border-control', 'surface-subtle'],
  ['geo-3', 'deck'],
  ['perf-3', 'deck'],
  ['risk-3', 'deck'],
];

function ratio(fg: string, bg: string): number {
  const a = t[fg];
  const b = t[bg];
  if (!a || !b) throw new Error(`missing token ${a ? bg : fg}`);
  return contrastRatio(a, b);
}

describe('design token contrast (T-060)', () => {
  it('parses every token named in the design system', () => {
    for (const name of [
      'canvas',
      'surface',
      'text',
      'text-muted',
      'action',
      'focus',
      'danger',
      'warning',
      'success',
      'info',
      'brand',
      'nav',
      'ops',
    ]) {
      expect(t[name], name).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it.each(TEXT_PAIRS)('%s on %s meets 4.5:1', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT_PAIRS)('%s on %s meets 3:1 (non-text)', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(3);
  });

  it('matches the ratios recorded in DESIGN_SYSTEM §2.1 (to 2 decimals)', () => {
    expect(ratio('text', 'surface').toFixed(2)).toBe('15.13');
    expect(ratio('white', 'action').toFixed(2)).toBe('4.70');
    expect(ratio('border-control', 'surface').toFixed(2)).toBe('3.84');
    expect(ratio('danger', 'surface').toFixed(2)).toBe('6.16');
  });

  it('keeps brand orange out of text use (white on brand fails 4.5:1)', () => {
    expect(ratio('white', 'brand')).toBeLessThan(4.5);
  });
});
