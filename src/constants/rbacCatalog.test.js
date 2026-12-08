import { describe, it, expect } from 'vitest';
import { normalizeContextName, resolveTooltipContent } from './rbacCatalog';

describe('rbacCatalog — Billing & Meter Readings backfill guards', () => {
  it('resolves Billing and Meter Readings aliases without generic fallback', () => {
    expect(normalizeContextName('billing')).toBe('Billing');
    expect(normalizeContextName('meter readings')).toBe('Meter Readings');
    expect(normalizeContextName('meter_readings')).toBe('Meter Readings');
  });

  it('documents baseline & historical backfill as Admin-only on Billing and Meter Readings', () => {
    for (const contextName of ['Billing', 'Meter Readings']) {
      const contributor = resolveTooltipContent({ level: 'contributor', contextName });
      const editor = resolveTooltipContent({ level: 'editor', contextName });
      const admin = resolveTooltipContent({ level: 'admin', contextName });

      expect(contributor.cannot.some((line) => /backfill/i.test(line))).toBe(true);
      expect(editor.cannot.some((line) => /backfill/i.test(line))).toBe(true);
      expect(admin.can.some((line) => /baseline.*backfill/i.test(line))).toBe(true);
    }
  });
});
