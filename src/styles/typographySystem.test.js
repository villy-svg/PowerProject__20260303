import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const ROOT = process.cwd();
const readFile = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

const LOCKED_PATH_PATTERN = /(^|\/)(Clients|Partners|Vendors|DataManager|LeaveManagement)(\/|$)|Leave|DailyTask/i;

function walkUnlockedCssFiles(relDir) {
  const fullDir = path.join(ROOT, relDir);
  const results = [];
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const rel = path.join(relDir, entry.name).replace(/\\/g, '/');
    if (LOCKED_PATH_PATTERN.test(rel)) continue;
    if (entry.isDirectory()) {
      results.push(...walkUnlockedCssFiles(rel));
    } else if (entry.name.endsWith('.css')) {
      results.push(rel);
    }
  }
  return results;
}

/**
 * Extracts disallowed raw intermediate font-sizes from a stylesheet.
 * Allowed:
 *  - var(--font-*) / var(--menu-control-font-size*) tokens
 *  - inherit / 0
 *  - <= 0.65rem or <= 10px compact badges, ticks & dense calendar cells
 *  - >= 1.8rem or >= 26px decorative icon / hero display glyphs
 *  - Root html clamp(15px, ...) and base h1/h2/h3 clamps in src/index.css
 */
function findDisallowedFontSizes(css, relPath) {
  const violations = [];
  const regex = /font-size\s*:\s*([^;}\r\n]+)/g;
  let match;
  while ((match = regex.exec(css)) !== null) {
    const val = match[1].trim();
    if (/^(var\(|inherit$|0$)/.test(val)) continue;
    if (relPath === 'src/index.css' && /^clamp\(/.test(val)) continue;

    // Disallow dead mobile 16px / max(1rem, 1em) anti-zoom inflation (index.html sets maximum-scale=1.0)
    if (/^(16px|max\(1rem)/.test(val) || /!important/.test(val)) {
      violations.push(val);
      continue;
    }

    const remMatch = val.match(/^(\d+(?:\.\d+)?)rem/);
    if (remMatch) {
      const n = parseFloat(remMatch[1]);
      if (n > 0.65 && n < 1.8) {
        violations.push(val);
      }
      continue;
    }

    const pxMatch = val.match(/^(\d+(?:\.\d+)?)px/);
    if (pxMatch) {
      const px = parseFloat(pxMatch[1]);
      if (px > 10 && px < 26) {
        violations.push(val);
      }
      continue;
    }

    if (/^clamp\(/.test(val)) {
      violations.push(val);
    }
  }
  return violations;
}

describe('Typography & Sheet System Regression Guards (All Unlocked CSS — Waves 1–4)', () => {
  it('sets maximum-scale=1.0 in index.html, 15px mobile root in src/index.css, and zero dead 16px !important input overrides', () => {
    const indexHtml = readFile('index.html');
    expect(indexHtml).toContain('maximum-scale=1.0');

    const indexCss = readFile('src/index.css');
    expect(indexCss).toMatch(/font-size:\s*clamp\(15px,/);
    expect(indexCss).not.toMatch(/font-size:\s*16px\s*!important/);
  });

  it('defines canonical 4-token typography scale, imports systemSheets.css, and keeps systemSheets.css token-pure', () => {
    const themeCss = readFile('src/styles/globalTheme.css');
    expect(themeCss).toContain('@import "./systems/systemSheets.css";');
    expect(themeCss).toMatch(/--font-xs:\s*0\.75rem;/);
    expect(themeCss).toMatch(/--font-sm:\s*0\.875rem;/);
    expect(themeCss).toMatch(/--font-base:\s*1rem;/);
    expect(themeCss).toMatch(/--font-lg:\s*1\.125rem;/);

    const sheetsCss = readFile('src/styles/systems/systemSheets.css');
    for (const cls of [
      '.sys-field-label',
      '.sys-field-value',
      '.sys-field-sub',
      '.sys-chip-grid',
      '.sys-chip',
      '.sys-chip--editable',
      '.sys-chip-input',
      '.sys-flat-list',
      '.sys-flat-row',
      '.sys-flat-row__control',
      '.sys-switch',
    ]) {
      expect(sheetsCss).toContain(cls);
    }
    const sheetsCssNoComments = sheetsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sheetsCssNoComments).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(sheetsCssNoComments).not.toContain('!important');
    expect(findDisallowedFontSizes(sheetsCss, 'src/styles/systems/systemSheets.css')).toEqual([]);
  });

  it('keeps modal headers neutral and Sentence-case in TaskModal.css and systemModals.css', () => {
    const taskModalCss = readFile('src/components/modals/TaskModal.css');
    const sysModalsCss = readFile('src/styles/systems/systemModals.css');

    const headerMatch = taskModalCss.match(/\.task-modal-header h2\s*\{[\s\S]*?\}/);
    expect(headerMatch).not.toBeNull();
    expect(headerMatch[0]).toContain('color: var(--text-color)');
    expect(headerMatch[0]).toContain('text-transform: none');

    const sysTitleMatch = sysModalsCss.match(/\.sys-modal-title\s*\{[\s\S]*?\}/);
    expect(sysTitleMatch).not.toBeNull();
    expect(sysTitleMatch[0]).toContain('color: var(--text-color)');
  });

  it('prevents box-in-a-box double borders and preserves scroll + touch-target safety across forms and modals', () => {
    const empFormCss = readFile('src/verticals/Employees/EmployeeForm.css');
    expect(empFormCss).not.toMatch(/\.employee-form\s+\.form-group\s+input\s*,\s*[\r\n\s]*\.employee-form\s+\.form-group\s+select\s*\{[\s\S]*?border:/);
    expect(empFormCss).toContain('.employee-form .form-group > input');
    expect(empFormCss).toMatch(/\.employee-form\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;/);
    expect(empFormCss).toMatch(/\.employee-form\s+\.form-footer\.sticky\.page-controls\s*\{[\s\S]*?position:\s*sticky;/);
    expect(empFormCss).toContain('min-height: 44px;');

    const sysModalsCss = readFile('src/styles/systems/systemModals.css');
    expect(sysModalsCss).toMatch(/\.master-modal-scroll-area\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/);
    expect(sysModalsCss).toMatch(/\.sys-modal-body\s*\{[\s\S]*?overflow-y:\s*auto;/);

    const reviewCss = readFile('src/verticals/Billing/MeterReviewDrawer.css');
    expect(reviewCss).toMatch(/\.meter-review-shell\s*\{[\s\S]*?overflow-y:\s*auto;/);
    expect(reviewCss).toContain('min-height: 44px;');

    // Mobile checkbox touch-target rule must exclude .sys-switch so 44x26 pill switches never inflate into 44x44 circles
    const themeCss = readFile('src/styles/globalTheme.css');
    expect(themeCss).toContain('input[type="checkbox"]:not(.sys-switch)');
  });

  it('has zero raw intermediate font-sizes or dead 16px/max(1rem) overrides across ALL unlocked stylesheets in src/', () => {
    const allUnlocked = walkUnlockedCssFiles('src');
    expect(allUnlocked.length).toBeGreaterThan(80);

    const failures = [];
    for (const file of allUnlocked) {
      const violations = findDisallowedFontSizes(readFile(file), file);
      if (violations.length > 0) {
        failures.push(`${file}: ${violations.join(', ')}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
