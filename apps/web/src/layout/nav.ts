import {
  BarChart3,
  Cog,
  FileClock,
  Gauge,
  Inbox,
  Package,
  PlugZap,
  RotateCcw,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@orderbridge/contracts';
import type { MessageKey } from '../i18n';

export interface NavItem {
  key: string;
  path: string;
  label: MessageKey;
  icon: LucideIcon;
  roles: readonly Role[];
  /** Not built yet: renders an honest "not available yet" page. */
  planned?: boolean;
  group: 'main' | 'admin';
}

const ALL: readonly Role[] = ['OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'];

/**
 * Navigation by role — docs/04_UX_SPECIFICATION.md §2. Hiding an item is a convenience only; the
 * API enforces every permission (T-033).
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    key: 'action-center',
    path: 'action-center',
    label: 'nav.actionCenter',
    icon: Inbox,
    roles: ALL,
    planned: true,
    group: 'main',
  },
  {
    key: 'overview',
    path: 'overview',
    label: 'nav.overview',
    icon: Gauge,
    roles: ['OWNER', 'OPERATIONS_MANAGER', 'FINANCE', 'VIEWER'],
    planned: true,
    group: 'main',
  },
  {
    key: 'orders',
    path: 'orders',
    label: 'nav.orders',
    icon: Package,
    roles: ALL,
    planned: true,
    group: 'main',
  },
  {
    key: 'shipments',
    path: 'shipments',
    label: 'nav.shipments',
    icon: Truck,
    roles: ALL,
    planned: true,
    group: 'main',
  },
  {
    key: 'returns',
    path: 'returns',
    label: 'nav.returns',
    icon: RotateCcw,
    roles: ALL,
    planned: true,
    group: 'main',
  },
  {
    key: 'cod',
    path: 'cod',
    label: 'nav.cod',
    icon: Wallet,
    roles: ['OWNER', 'FINANCE'],
    planned: true,
    group: 'main',
  },
  {
    key: 'analytics',
    path: 'analytics',
    label: 'nav.analytics',
    icon: BarChart3,
    roles: ['OWNER', 'OPERATIONS_MANAGER', 'FINANCE', 'VIEWER'],
    planned: true,
    group: 'main',
  },
  {
    key: 'integrations',
    path: 'integrations',
    label: 'nav.integrations',
    icon: PlugZap,
    roles: ['OWNER', 'OPERATIONS_MANAGER'],
    planned: true,
    group: 'admin',
  },
  { key: 'team', path: 'team', label: 'nav.team', icon: Users, roles: ['OWNER'], group: 'admin' },
  {
    key: 'settings',
    path: 'settings',
    label: 'nav.settings',
    icon: Cog,
    roles: ALL,
    group: 'admin',
  },
  {
    key: 'audit',
    path: 'audit',
    label: 'nav.audit',
    icon: FileClock,
    roles: ['OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE'],
    group: 'admin',
  },
];

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

/** Mobile bottom navigation: at most 4 items + More (≤ 5 rule, docs/04 §2). */
export const MOBILE_PRIMARY = ['action-center', 'orders', 'returns'] as const;
