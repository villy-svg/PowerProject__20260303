import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import TutorialHub from './TutorialHub';

const mockUseLayoutShell = vi.fn();
const mockFetchRules = vi.fn();
const mockCreateRule = vi.fn();
const mockFetchCategories = vi.fn();
const mockCreateCategory = vi.fn();
const mockFetchStartupConfig = vi.fn();

vi.mock('../../app/shells/useLayoutShell', () => ({
  useLayoutShell: () => mockUseLayoutShell(),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryFn }) => {
    const [data, setData] = React.useState([]);
    const refetch = React.useCallback(() => {
      Promise.resolve(queryFn()).then((res) => setData(res || []));
    }, [queryFn]);
    React.useEffect(() => {
      refetch();
    }, [refetch]);
    return { data, refetch };
  },
}));

vi.mock('../../services/employees/rulesService', () => ({
  fetchRules: (...args) => mockFetchRules(...args),
  createRule: (...args) => mockCreateRule(...args),
  fetchCategories: (...args) => mockFetchCategories(...args),
  createCategory: (...args) => mockCreateCategory(...args),
  deleteRule: vi.fn(),
}));

vi.mock('../../services/core/systemSettingsService', () => ({
  DEFAULT_STARTUP_TUTORIALS_CONFIG: {
    compulsory_show: true,
    skippable_show: true,
    per_tutorial: {},
  },
  fetchStartupTutorialsConfig: (...args) => mockFetchStartupConfig(...args),
  updateStartupTutorialsConfig: vi.fn(async (cfg) => cfg),
  getConfiguredTutorialMode: (flowId, cfg) => cfg?.per_tutorial?.[flowId] || 'off',
}));

vi.mock('../../components/layout/MasterPageHeader', () => ({
  default: (props) => (
    <div data-testid="mock-master-header">
      <h1>{props.title}</h1>
      <input
        aria-label="Filter tutorials"
        onChange={(e) => props.onSearchQueryChange?.(e.target.value)}
      />
      {props.expandedLeft && <div data-testid="header-expanded-left">{props.expandedLeft}</div>}
      {props.canAdd && (
        <button type="button" data-testid="tray-add-btn" onClick={props.onAddClick}>
          Add
        </button>
      )}
    </div>
  ),
}));

vi.mock('./TutorialSlideshowViewer', () => ({
  default: ({ flow, platform, isVoluntary, onClose }) => (
    <div data-testid="mock-slideshow-viewer">
      <span data-testid="viewer-flow-id">{flow.id}</span>
      <span data-testid="viewer-platform">{platform}</span>
      <span data-testid="viewer-voluntary">{String(Boolean(isVoluntary))}</span>
      <button type="button" onClick={() => onClose(false)}>Close Viewer</button>
    </div>
  ),
}));

vi.mock('./TutorialFormModal', () => ({
  default: ({ isOpen, onClose }) =>
    isOpen ? (
      <div data-testid="mock-tutorial-form">
        <span>Create Tutorial</span>
        <button type="button" onClick={onClose}>Close Form</button>
      </div>
    ) : null,
}));

const sampleRules = [
  {
    id: 'r1',
    title: 'No Drinking Policy',
    content: 'Zero alcohol tolerance at hubs.',
    impact: 'Strict workplace safety rule.',
    category: { name: 'Rules & Regulations' },
    category_id: 'cat-rules',
    metadata: {},
  },
  {
    id: 'r2',
    title: 'Cash Handling Protocol',
    content: 'All payments must be digital.',
    impact: 'Prevents financial discrepancies.',
    category: { name: 'Rules & Regulations' },
    category_id: 'cat-rules',
    metadata: {},
  },
];

beforeEach(() => {
  localStorage.clear();
  mockFetchRules.mockResolvedValue(sampleRules);
  mockCreateRule.mockResolvedValue({ id: 'r-copy' });
  mockFetchCategories.mockResolvedValue([{ id: 'cat-gs', name: 'Getting Started' }]);
  mockCreateCategory.mockResolvedValue({ id: 'cat-new', name: 'New Cat' });
  mockFetchStartupConfig.mockResolvedValue({
    compulsory_show: true,
    skippable_show: true,
    per_tutorial: { rule_r1: 'compulsory' },
  });
  mockUseLayoutShell.mockReturnValue({ shellType: 'mobile', isMobile: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TutorialHub — Clean Mobile List & Streamlined Desktop', () => {
  it('renders clean mobile list with small muted logos, no gallery, no 3-dot buttons, and no 2-button mode toggle', async () => {
    const { container } = render(
      <TutorialHub
        user={{ id: 'u-1', roleId: 'master_admin' }}
        permissions={{ canManageRoles: true }}
        setActiveVertical={vi.fn()}
        onShowBottomNav={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('No Drinking Policy')).toBeTruthy();
    });

    expect(container.querySelectorAll('.thm-row-logo img').length).toBe(3);
    expect(screen.queryByRole('button', { name: 'Gallery view' })).toBeNull();
    expect(screen.queryByLabelText(/Manage /)).toBeNull();
    expect(screen.queryByText('Desktop Version')).toBeNull();
    expect(screen.queryByText('Mobile Version')).toBeNull();
    expect(screen.queryByTestId('header-expanded-left')).toBeNull();
    expect(screen.getByText('Compulsory')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tray-add-btn'));
    expect(screen.getByText('Create Tutorial')).toBeTruthy();
  });

  it('filters by category track and opens tutorial directly on tap with isVoluntary=true', async () => {
    render(
      <TutorialHub
        user={{ id: 'u-2', roleId: 'employee' }}
        permissions={{ canSkipTutorial: false }}
        setActiveVertical={vi.fn()}
        onShowBottomNav={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('No Drinking Policy')).toBeTruthy();
    });

    expect(screen.queryByTestId('tray-add-btn')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Getting Started' }));
    expect(screen.getByText('Introduction to PowerProject')).toBeTruthy();
    expect(screen.queryByText('No Drinking Policy')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'All' }));
    fireEvent.click(screen.getByText('No Drinking Policy'));

    expect(screen.getByTestId('viewer-flow-id').textContent).toBe('rule_r1');
    expect(screen.getByTestId('viewer-platform').textContent).toBe('mobile');
    expect(screen.getByTestId('viewer-voluntary').textContent).toBe('true');
  });

  it('renders empty state when search matches no tutorials on mobile', async () => {
    render(
      <TutorialHub
        user={{ id: 'u-2', roleId: 'employee' }}
        permissions={{}}
        setActiveVertical={vi.fn()}
        onShowBottomNav={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('No Drinking Policy')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('Filter tutorials'), {
      target: { value: 'zzzz-nonexistent-query' },
    });

    expect(screen.getByText('No tutorials found')).toBeTruthy();
  });

  it('shows horizontal overflow scroll cue when category track overflows and nudges scroll on tap', async () => {
    render(
      <TutorialHub
        user={{ id: 'u-2', roleId: 'employee' }}
        permissions={{}}
        setActiveVertical={vi.fn()}
        onShowBottomNav={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('No Drinking Policy')).toBeTruthy();
    });

    const tablist = screen.getByRole('tablist', { name: 'Tutorial categories' });
    const scrollByMock = vi.fn();
    Object.defineProperty(tablist, 'scrollWidth', { configurable: true, value: 520 });
    Object.defineProperty(tablist, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(tablist, 'scrollLeft', { configurable: true, value: 0 });
    tablist.scrollBy = scrollByMock;

    fireEvent.scroll(tablist);

    const moreBtn = await screen.findByRole('button', { name: 'More categories' });
    fireEvent.click(moreBtn);
    expect(scrollByMock).toHaveBeenCalledTimes(1);
  });

  it('renders streamlined desktop cards without Desktop/Mobile 2-button system', async () => {
    mockUseLayoutShell.mockReturnValue({ shellType: 'desktop', isMobile: false });

    render(
      <TutorialHub
        user={{ id: 'u-1', roleId: 'master_admin' }}
        permissions={{ canManageRoles: true }}
        setActiveVertical={vi.fn()}
        onShowBottomNav={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('No Drinking Policy')).toBeTruthy();
    });

    expect(screen.queryByTestId('header-expanded-left')).toBeNull();
    expect(screen.queryByText('Desktop Version')).toBeNull();
    expect(screen.queryByText('Mobile Version')).toBeNull();
    expect(screen.queryByText('Open ▶')).toBeNull();
    expect(screen.queryByText('▶')).toBeNull();

    // Clicking the card directly opens the tutorial in desktop mode
    fireEvent.click(screen.getByText('No Drinking Policy'));
    expect(screen.getByTestId('viewer-flow-id').textContent).toBe('rule_r1');
    expect(screen.getByTestId('viewer-platform').textContent).toBe('desktop');
  });

  it('duplicates an entire tutorial on desktop for Master Admin', async () => {
    mockUseLayoutShell.mockReturnValue({ shellType: 'desktop', isMobile: false });

    render(
      <TutorialHub
        user={{ id: 'u-1', roleId: 'master_admin' }}
        permissions={{ canManageRoles: true }}
        setActiveVertical={vi.fn()}
        onShowBottomNav={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('No Drinking Policy')).toBeTruthy();
    });

    const dupButtons = screen.getAllByRole('button', { name: 'Duplicate Tutorial' });
    // Index 0 is static 'Introduction to PowerProject', index 1 is 'No Drinking Policy'
    fireEvent.click(dupButtons[1]);

    await waitFor(() => {
      expect(mockCreateRule).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'No Drinking Policy (Copy)',
          impact: 'Strict workplace safety rule.',
          content: 'Zero alcohol tolerance at hubs.',
          category_id: 'cat-rules',
          is_active: true,
          created_by: 'u-1',
        })
      );
    });
  });
});
