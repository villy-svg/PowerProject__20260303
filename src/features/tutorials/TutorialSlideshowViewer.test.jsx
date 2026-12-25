import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import TutorialSlideshowViewer from './TutorialSlideshowViewer';

const mockUpdateRule = vi.fn();

vi.mock('../../services/employees/rulesService', () => ({
  updateRule: (...args) => mockUpdateRule(...args),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const sampleFlow = {
  id: 'rule_101',
  title: 'Safety Guideline',
  category: 'Rules & Regulations',
  layout: 'onboarding',
  desktopSlides: [
    { title: 'Slide 1', text: 'First rule details', image: '/logos/powerpod-logo.svg' },
    { title: 'Slide 2', text: 'Second rule details', image: '/logos/powerpod-logo.svg' },
  ],
  mobileSlides: [
    { title: 'Slide 1', text: 'First rule details', image: '/logos/powerpod-logo.svg' },
    { title: 'Slide 2', text: 'Second rule details', image: '/logos/powerpod-logo.svg' },
  ],
};

describe('TutorialSlideshowViewer compulsory timer & slide editing', () => {
  it('enforces compulsory 5s wait countdown on home startup tutorials for non-skippable team members', () => {
    render(
      <TutorialSlideshowViewer
        flow={sampleFlow}
        platform="mobile"
        onClose={vi.fn()}
        user={{ id: 'u-2', roleId: 'employee' }}
        permissions={{ canSkipTutorial: false }}
        preventSkip={true}
      />
    );

    const nextBtn = screen.getByRole('button', { name: /Wait 5s/i });
    expect(nextBtn.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('disables compulsory wait countdown and enables Skip when opened voluntarily from System Tutorials', () => {
    render(
      <TutorialSlideshowViewer
        flow={sampleFlow}
        platform="mobile"
        onClose={vi.fn()}
        user={{ id: 'u-2', roleId: 'employee' }}
        permissions={{ canSkipTutorial: false }}
        isVoluntary={true}
      />
    );

    const nextBtn = screen.getByRole('button', { name: 'Next' });
    expect(nextBtn.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /Wait /i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
  });

  it('inserts a new slide in between current and next slide and saves in exact order', async () => {
    mockUpdateRule.mockResolvedValue({});

    render(
      <TutorialSlideshowViewer
        flow={sampleFlow}
        platform="desktop"
        onClose={vi.fn()}
        user={{ id: 'u-1', roleId: 'master_admin' }}
        permissions={{ canManageRoles: true, canSkipTutorial: true }}
        isVoluntary={true}
      />
    );

    // On Slide 1 of 2, insert slide after Slide 1 (between Slide 1 and Slide 2)
    fireEvent.click(screen.getByRole('button', { name: 'Insert Slide After' }));

    const titleInput = screen.getByPlaceholderText('Slide Title');
    fireEvent.change(titleInput, { target: { value: 'Middle Slide' } });
    const bodyInput = screen.getByPlaceholderText(/Slide Content Text/i);
    fireEvent.change(bodyInput, { target: { value: 'Inserted between 1 and 2' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateRule).toHaveBeenCalledWith(
        '101',
        expect.objectContaining({
          title: 'Slide 1',
          content:
            'First rule details\n---PAGE_BREAK---\n### Middle Slide\nInserted between 1 and 2\n---PAGE_BREAK---\n### Slide 2\nSecond rule details',
        })
      );
    });
  });

  it('duplicates the current slide right after it and persists immediately', async () => {
    mockUpdateRule.mockResolvedValue({});

    render(
      <TutorialSlideshowViewer
        flow={sampleFlow}
        platform="desktop"
        onClose={vi.fn()}
        user={{ id: 'u-1', roleId: 'master_admin' }}
        permissions={{ canManageRoles: true, canSkipTutorial: true }}
        isVoluntary={true}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Slide' }));

    await waitFor(() => {
      expect(mockUpdateRule).toHaveBeenCalledWith(
        '101',
        expect.objectContaining({
          title: 'Slide 1',
          content:
            'First rule details\n---PAGE_BREAK---\n### Slide 1\nFirst rule details\n---PAGE_BREAK---\n### Slide 2\nSecond rule details',
        })
      );
    });
  });
});
