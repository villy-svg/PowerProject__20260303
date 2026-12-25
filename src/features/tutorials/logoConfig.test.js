import { describe, it, expect } from 'vitest';
import { getRuleLogo, RESERVED_LOGOS } from './logoConfig';

describe('logoConfig — getRuleLogo keyword mappings', () => {
  it('maps promotion tutorials to promotion_logo.jpg', () => {
    expect(getRuleLogo('Employee Promotion Policy')).toBe('/logos/promotion_logo.jpg');
    expect(getRuleLogo('Career Growth & Advancement')).toBe('/logos/promotion_logo.jpg');
  });

  it('maps leave ledger, hikes, and benefits tutorials to benefits_leave_hike_logo.jpg', () => {
    expect(getRuleLogo('Leave Ledger & Carry Forward')).toBe('/logos/benefits_leave_hike_logo.jpg');
    expect(getRuleLogo('Annual Employee Hikes')).toBe('/logos/benefits_leave_hike_logo.jpg');
    expect(getRuleLogo('Salary Increment & Bonus')).toBe('/logos/benefits_leave_hike_logo.jpg');
  });

  it('maps "No Denying or Delaying Charging Service" to no_denying_charging_logo.jpg', () => {
    expect(getRuleLogo('No Denying or Delaying Charging Service')).toBe('/logos/no_denying_charging_logo.jpg');
  });

  it('keeps announcement logo stored in RESERVED_LOGOS and falls back to powerpod-logo.svg', () => {
    expect(RESERVED_LOGOS.announcement).toBe('/logos/announcement_logo.jpg');
    expect(getRuleLogo('Unmapped General Topic')).toBe('/logos/powerpod-logo.svg');
  });
});
