import React from 'react';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import DesktopHeader from '../../app/shells/DesktopHeader';
import MobileHeader from '../../app/shells/MobileHeader';
import { useHeaderState } from '../../app/shells/useHeaderState';
import { useAppNavigation } from '../../app/contexts/AppNavigationContext';
import './MasterPageHeader.css';

/**
 * MasterPageHeader
 * 
 * Standardized 3-row (+ expanded Menu) layout for all vertical management pages.
 * 
 * Props:
 *   title          {string}    - Row 1: Main page title
 *   description    {string}    - Row 2: Short description/info
 *   leftActions    {node}      - Row 3 Left: Contextual tools (now usually the Menu button)
 *   rightActions   {node}      - Row 3 Right: Primary action buttons (e.g. + Add Task)
 *   expandedLeft   {node}      - Row 4 Left: Menu Row content (View toggles, filters)
 *   expandedRight  {node}      - Row 4 Right: Menu Row content (Import/Export/Bulk)
 */
const MasterPageHeader = ({ 
  title, 
  description, 
  leftActions, 
  rightActions, 
  expandedLeft, 
  expandedRight,
  isSubSidebarOpen,
  onSidebarToggle,
  canAdd,
  onAddClick,
  addLabel,
  isTaskModalOpen,
  onShowBottomNav,
  onTrayVisibilityChange,
  isMenuOpen: controlledIsMenuOpen,
  setIsMenuOpen: controlledSetIsMenuOpen,
  hideMenuClose,
  isSidebarOpen,
  SidebarComponent,
  onFilterChange,
  onReset,
  onBatchFilter,
  filters,
  tasks,
  setActiveVertical,
  activeVertical,
  permissions,
  user,
  verticals,
  // Optional records-mode search props
  searchRecords,
  recordType,
  searchPlaceholder,
  searchScopeLabel,
  onSearchSelect,
  onSearchEdit,
  onSearchGoTo,
  onSearchQueryChange,
  hideSearchBar,
  // Global mobile bottom-sheet Filters / Search props
  mobileSearch,
  mobileFilterContent,
  mobileFilterCount,
  hasExternalMobileFilters,
  mobileBottomAction,
}) => {
  const { shellType } = useLayoutShell();
  const { setSearchProps, isMobileMenuOpen, setIsMobileMenuOpen } = useAppNavigation();

  // Keep latest search callbacks in refs so unmemoized parent handlers never
  // re-trigger context updates or cause infinite render loops on mobile.
  const searchCallbacksRef = React.useRef({
    onSelect: onSearchSelect,
    onEdit: onSearchEdit,
    onGoTo: onSearchGoTo,
  });
  React.useEffect(() => {
    searchCallbacksRef.current = {
      onSelect: onSearchSelect,
      onEdit: onSearchEdit,
      onGoTo: onSearchGoTo,
    };
  });

  const stableOnSelect = React.useCallback((...args) => searchCallbacksRef.current.onSelect?.(...args), []);
  const stableOnEdit = React.useCallback((...args) => searchCallbacksRef.current.onEdit?.(...args), []);
  const stableOnGoTo = React.useCallback((...args) => searchCallbacksRef.current.onGoTo?.(...args), []);

  const hasOnSelect = Boolean(onSearchSelect);
  const hasOnEdit = Boolean(onSearchEdit);
  const hasOnGoTo = Boolean(onSearchGoTo);

  // Sync search parameters to mobile bottom nav via context
  React.useEffect(() => {
    if (shellType === 'mobile') {
      setSearchProps({
        records: searchRecords,
        recordType,
        placeholder: searchPlaceholder,
        scopeLabel: searchScopeLabel,
        onSelect: hasOnSelect ? stableOnSelect : undefined,
        onEdit: hasOnEdit ? stableOnEdit : undefined,
        onGoTo: hasOnGoTo ? stableOnGoTo : undefined,
        hideSearchBar,
      });
    } else {
      setSearchProps(null);
    }
  }, [
    searchRecords,
    recordType,
    searchPlaceholder,
    searchScopeLabel,
    hasOnSelect,
    hasOnEdit,
    hasOnGoTo,
    hideSearchBar,
    shellType,
    setSearchProps,
    stableOnSelect,
    stableOnEdit,
    stableOnGoTo,
  ]);

  // Clear mobile search context only on unmount so prop updates never bounce
  // searchProps through null (which defeated shallow equality and caused loops).
  React.useEffect(() => {
    return () => setSearchProps(null);
  }, [setSearchProps]);
  
  const headerState = useHeaderState({
    isSubSidebarOpen,
    onSidebarToggle,
    isTaskModalOpen,
    controlledIsMenuOpen: shellType === 'mobile' ? isMobileMenuOpen : controlledIsMenuOpen,
    controlledSetIsMenuOpen: shellType === 'mobile' ? setIsMobileMenuOpen : controlledSetIsMenuOpen,
  });

  // Sync tray visibility upstream (for BulkActionBar, etc.)
  const onTrayVisibilityChangeRef = React.useRef(onTrayVisibilityChange);
  React.useEffect(() => {
    onTrayVisibilityChangeRef.current = onTrayVisibilityChange;
  });

  React.useEffect(() => {
    if (onTrayVisibilityChangeRef.current) {
      onTrayVisibilityChangeRef.current(headerState.isTrayVisible);
    }
  }, [headerState.isTrayVisible]);

  if (shellType === 'desktop') {
    return (
      <DesktopHeader
        title={title}
        description={description}
        leftActions={leftActions}
        rightActions={rightActions}
        expandedLeft={expandedLeft}
        expandedRight={expandedRight}
        isMenuOpen={headerState.isMenuOpen}
        setIsMenuOpen={headerState.setIsMenuOpen}
        hideMenuClose={hideMenuClose}
        searchRecords={searchRecords}
        recordType={recordType}
        searchPlaceholder={searchPlaceholder}
        searchScopeLabel={searchScopeLabel}
        onSearchSelect={onSearchSelect}
        onSearchEdit={onSearchEdit}
        onSearchGoTo={onSearchGoTo}
        onSearchQueryChange={onSearchQueryChange}
        hideSearchBar={hideSearchBar}
      />
    );
  }

  return (
    <MobileHeader
      title={title}
      expandedLeft={expandedLeft}
      expandedRight={expandedRight}
      isScrollVisible={headerState.isScrollVisible}
      isSubSidebarOpen={isSubSidebarOpen}
      onSidebarToggle={onSidebarToggle}
      canAdd={canAdd}
      onAddClick={onAddClick}
      addLabel={addLabel}
      isTaskModalOpen={isTaskModalOpen}
      onShowBottomNav={onShowBottomNav}
      hideMenuClose={hideMenuClose}
      isSidebarOpen={isSidebarOpen}
      SidebarComponent={SidebarComponent}
      onFilterChange={onFilterChange}
      onReset={onReset}
      onBatchFilter={onBatchFilter}
      filters={filters}
      tasks={tasks}
      setActiveVertical={setActiveVertical}
      activeVertical={activeVertical}
      permissions={permissions}
      user={user}
      verticals={verticals}
      searchRecords={searchRecords}
      recordType={recordType}
      searchPlaceholder={searchPlaceholder}
      searchScopeLabel={searchScopeLabel}
      onSearchSelect={onSearchSelect}
      onSearchEdit={onSearchEdit}
      onSearchGoTo={onSearchGoTo}
      onSearchQueryChange={onSearchQueryChange}
      hideSearchBar={hideSearchBar}
      mobileSearch={mobileSearch}
      mobileFilterContent={mobileFilterContent}
      mobileFilterCount={mobileFilterCount}
      hasExternalMobileFilters={hasExternalMobileFilters}
      mobileBottomAction={mobileBottomAction}
    />
  );
};

export default MasterPageHeader;

