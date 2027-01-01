import React, { useRef, useState, useMemo } from 'react';
import MasterPageHeader from '../../components/layout/MasterPageHeader';
import RBACManageButton from '../../components/ui/RBACManageButton';
import { useLayoutShell } from '../../app/shells/useLayoutShell';
import BillingAccessDenied from './BillingAccessDenied';
import BillingPartnerManagement from './BillingPartnerManagement';
import { canManageBillingPartners } from './utils/billingFormatters';
import './BillingDirectory.css';
import './MeterReadingsBoard.css';

/**
 * BillingAccountsOverview
 *
 * Default landing view for the Billing vertical (header button: "Accounts").
 * Acts as the canonical Accounts / Partners directory & setup page.
 */
const BillingAccountsOverview = ({
  user,
  permissions,
  activeVertical,
  setActiveVertical,
  verticals,
  onShowBottomNav,
  isSubSidebarOpen,
  setIsSubSidebarOpen,
  isMainSidebarOpen,
  onTrayVisibilityChange,
}) => {
  const { isMobile } = useLayoutShell();
  const billingId = verticals?.BILLING?.id || 'BILLING';
  const canOpenMeterReadings = permissions?.canAccessMeterReadings !== false;
  const canOpenMeterSetup = permissions?.canAccessMeterSetup !== false;
  const canManagePartners = canManageBillingPartners(permissions, user);
  const partnerActionsRef = useRef(null);
  const [search, setSearch] = useState('');
  const canAccess =
    (canOpenMeterReadings || canOpenMeterSetup) &&
    permissions?.canRead !== false;

  const mobileSearch = useMemo(
    () => ({
      value: search,
      onChange: setSearch,
      placeholder: 'Search name, code, #tag…',
      ariaLabel: 'Search partners',
    }),
    [search]
  );

  if (!canAccess) {
    return (
      <BillingAccessDenied message="You do not have permission to view Billing Accounts. Contact your Master Admin to request Billing access." />
    );
  }

  return (
    <div className="meter-readings-board">
      <MasterPageHeader
        title="Accounts"
        description="Client, vendor, and partner accounts"
        hideSearchBar={true}
        canAdd={canManagePartners}
        onAddClick={() => partnerActionsRef.current?.openAddModal()}
        addLabel="Add Partner"
        mobileSearch={mobileSearch}
        user={user}
        permissions={permissions}
        verticals={verticals}
        activeVertical={activeVertical}
        setActiveVertical={setActiveVertical}
        onShowBottomNav={onShowBottomNav}
        isSubSidebarOpen={isSubSidebarOpen}
        onSidebarToggle={setIsSubSidebarOpen}
        isSidebarOpen={isMainSidebarOpen}
        onTrayVisibilityChange={onTrayVisibilityChange}
        rightActions={
          user?.roleId === 'master_admin' ? (
            <RBACManageButton
              user={user}
              verticalId={billingId}
              label="Billing"
            />
          ) : null
        }
      />

      <BillingPartnerManagement
        embedded={true}
        actionsRef={partnerActionsRef}
        search={search}
        onSearchChange={setSearch}
        hideInlineSearch={isMobile}
        user={user}
        permissions={permissions}
      />
    </div>
  );
};

export default BillingAccountsOverview;
