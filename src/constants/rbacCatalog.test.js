import { describe, it, expect } from 'vitest';
import { normalizeContextName, resolveTooltipContent } from './rbacCatalog';

describe('rbacCatalog — Billing & Meter Readings backfill guards', () => {
  it('resolves Billing, Meter Readings, and Meter Setup aliases without generic fallback', () => {
    expect(normalizeContextName('billing')).toBe('Billing');
    expect(normalizeContextName('meter readings')).toBe('Meter Readings');
    expect(normalizeContextName('meter_readings')).toBe('Meter Readings');
    expect(normalizeContextName('meter setup')).toBe('Meter Setup');
    expect(normalizeContextName('meter_setup')).toBe('Meter Setup');
    expect(normalizeContextName('hub meters setup')).toBe('Meter Setup');
  });

  it('documents baseline & historical backfill as Master Admin-only on Billing and Meter Readings', () => {
    for (const contextName of ['Billing', 'Meter Readings']) {
      const contributor = resolveTooltipContent({ level: 'contributor', contextName });
      const editor = resolveTooltipContent({ level: 'editor', contextName });
      const admin = resolveTooltipContent({ level: 'admin', contextName });

      expect(contributor.cannot.some((line) => /backfill/i.test(line))).toBe(true);
      expect(editor.cannot.some((line) => /backfill/i.test(line))).toBe(true);
      expect(admin.cannot.some((line) => /baseline.*backfill.*Master Admin only/i.test(line))).toBe(true);
    }

    const masterAdmin = resolveTooltipContent({ tooltipType: 'master', level: 'admin' });
    expect(masterAdmin.can.some((line) => /baseline.*backfill/i.test(line))).toBe(true);
  });

  it('documents Attendance Board Viewer self-service future leave (7–60 days, Maker-Checker)', () => {
    const attViewer = resolveTooltipContent({ level: 'viewer', contextName: 'Attendance Board' });
    expect(attViewer.can.some((line) => /future Leave.*7 to 60 days.*Maker-Checker/i.test(line))).toBe(true);
    expect(attViewer.cannot.some((line) => /non-leave statuses/i.test(line))).toBe(true);
  });

  it('keeps Master Viewer, Billing Contributor, and Meter Readings Admin tooltips aligned with actual guards', () => {
    const masterViewer = resolveTooltipContent({ tooltipType: 'master', level: 'viewer' });
    expect(masterViewer.can.some((line) => /Billing/i.test(line))).toBe(true);

    const masterAdmin = resolveTooltipContent({ tooltipType: 'master', level: 'admin' });
    expect(masterAdmin.can.some((line) => /bulk-import historical Meter Readings/i.test(line))).toBe(true);

    const billingContributor = resolveTooltipContent({ level: 'contributor', contextName: 'Billing' });
    expect(billingContributor.can.some((line) => /Add, bulk-import, and duplicate new hub meters/i.test(line))).toBe(true);
    expect(billingContributor.cannot.some((line) => /Edit, reorder, move, or retire existing hub meters/i.test(line))).toBe(true);

    const meterReadingsAdmin = resolveTooltipContent({ level: 'admin', contextName: 'Meter Readings' });
    expect(meterReadingsAdmin.can.some((line) => /Bulk Import/i.test(line))).toBe(false);
    expect(meterReadingsAdmin.cannot.some((line) => /Bulk-import historical meter readings \(Master Admin only\)/i.test(line))).toBe(true);
  });

  it('keeps Billing, Meter Readings, and Master Admin tooltips aligned on accept-anomaly Maker-Checker guards', () => {
    for (const contextName of ['Billing', 'Meter Readings']) {
      const editor = resolveTooltipContent({ level: 'editor', contextName });
      const admin = resolveTooltipContent({ level: 'admin', contextName });

      expect(editor.can.some((line) => /accept anomalies/i.test(line))).toBe(true);
      expect(editor.can.some((line) => /link unlisted submissions/i.test(line))).toBe(true);
      expect(editor.cannot.some((line) => /accept anomalies on own/i.test(line))).toBe(true);
      expect(admin.can.some((line) => /accept.*anomalies/i.test(line))).toBe(true);
      expect(admin.can.some((line) => /link(ing)? unlisted submissions/i.test(line))).toBe(true);
      expect(admin.cannot.some((line) => /accept anomalies on own/i.test(line))).toBe(true);
    }

    const masterAdmin = resolveTooltipContent({ tooltipType: 'master', level: 'admin' });
    expect(masterAdmin.can.some((line) => /anomaly-accept override/i.test(line))).toBe(true);
  });
});
