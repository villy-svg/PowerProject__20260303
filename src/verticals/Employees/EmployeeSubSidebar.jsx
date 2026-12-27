import React from 'react';
import { EMPLOYEE_NAV_ITEMS } from '../../constants/verticalFeatures';
import VerticalSubSidebar from '../../components/layout/VerticalSubSidebar';

/** Vertical-specific sidebar navigation for Employees. */
const EmployeeSubSidebar = (props) => (
  <VerticalSubSidebar
    {...props}
    items={EMPLOYEE_NAV_ITEMS}
    ariaLabel="Employees navigation"
  />
);

export default EmployeeSubSidebar;
