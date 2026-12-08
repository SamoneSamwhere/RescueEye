import { LayoutDashboard, Users, History } from 'lucide-react'
import type { NavItem } from '../../types/nav'
import { ROUTES } from '../../routes/paths'

export const AGENCY_ADMIN_NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', href: ROUTES.agencyAdmin, icon: LayoutDashboard },
  // Add Personnel lives on the Manage Personnel page, next to the people it adds.
  { label: 'Manage Personnel', href: ROUTES.agencyAdminAccountStatus, icon: Users },
  { label: 'Incident History', href: ROUTES.agencyAdminIncidentHistory, icon: History },
]
