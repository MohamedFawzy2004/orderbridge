import {
  Cog,
  FileClock,
  FileUp,
  Gauge,
  Inbox,
  ListRestart,
  Network,
  Package,
  PlugZap,
  RotateCcw,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { canReach, type PermissionKey, type Role } from '@orderbridge/contracts';
import type { MessageKey } from '../i18n';

/** The four groups of the Logistics Intelligence shell (DESIGN_SYSTEM §12). */
export type NavGroup = 'tower' | 'operations' | 'network' | 'workspace';

export const NAV_GROUPS: readonly { key: NavGroup; label: MessageKey }[] = [
  { key: 'tower', label: 'shell.group.tower' },
  { key: 'operations', label: 'shell.group.operations' },
  { key: 'network', label: 'shell.group.network' },
  { key: 'workspace', label: 'shell.group.workspace' },
];

export interface NavItem {
  key: string;
  /** Route under `/w/:workspaceId`; may be nested (`shipments/carriers`). */
  path: string;
  label: MessageKey;
  icon: LucideIcon;
  roles: readonly Role[];
  /** Also required for nested screens that are gated by one permission (router `PermissionGate`). */
  permission?: PermissionKey;
  /** Not built yet: renders an honest "not available yet" page. */
  planned?: boolean;
  group: NavGroup;
}

const ALL: readonly Role[] = ['OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'];

/**
 * Navigation by role — docs/04_UX_SPECIFICATION.md §2, grouped for the final signature shell.
 * Every entry is a real route; nested entries carry the same permission the router checks, so no
 * role sees an item that would open a "not allowed" page. Hiding an item is a convenience only;
 * the API enforces every permission (T-033).
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    key: 'overview',
    path: 'overview',
    label: 'nav.overview',
    icon: Gauge,
    roles: ['OWNER', 'OPERATIONS_MANAGER', 'FINANCE', 'VIEWER'],
    group: 'tower',
  },
  {
    key: 'action-center',
    path: 'action-center',
    label: 'nav.actionCenter',
    icon: Inbox,
    roles: ALL,
    group: 'tower',
  },
  {
    key: 'orders',
    path: 'orders',
    label: 'nav.orders',
    icon: Package,
    roles: ALL,
    group: 'operations',
  },
  {
    key: 'shipments',
    path: 'shipments',
    label: 'nav.shipments',
    icon: Truck,
    roles: ALL,
    group: 'operations',
  },
  {
    key: 'returns',
    path: 'returns',
    label: 'nav.returns',
    icon: RotateCcw,
    roles: ALL,
    group: 'operations',
  },
  {
    key: 'cod',
    path: 'cod',
    label: 'nav.cod',
    icon: Wallet,
    roles: ['OWNER', 'FINANCE'],
    group: 'operations',
  },
  {
    key: 'carriers',
    path: 'shipments/carriers',
    label: 'nav.carriers',
    icon: Network,
    roles: ALL,
    permission: 'status_mapping.manage',
    group: 'network',
  },
  {
    key: 'integrations',
    path: 'integrations',
    label: 'nav.integrations',
    icon: PlugZap,
    roles: ['OWNER', 'OPERATIONS_MANAGER'],
    group: 'network',
  },
  {
    key: 'jobs',
    path: 'integrations/jobs',
    label: 'nav.jobs',
    icon: ListRestart,
    roles: ALL,
    permission: 'jobs.read',
    group: 'network',
  },
  {
    key: 'import',
    path: 'orders/import',
    label: 'nav.import',
    icon: FileUp,
    roles: ALL,
    permission: 'order.import',
    group: 'network',
  },
  {
    key: 'team',
    path: 'team',
    label: 'nav.team',
    icon: Users,
    roles: ['OWNER'],
    group: 'workspace',
  },
  {
    key: 'settings',
    path: 'settings',
    label: 'nav.settings',
    icon: Cog,
    roles: ALL,
    group: 'workspace',
  },
  {
    key: 'audit',
    path: 'audit',
    label: 'nav.audit',
    icon: FileClock,
    roles: ['OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE'],
    group: 'workspace',
  },
];

export function navFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      item.roles.includes(role) &&
      (item.permission === undefined || canReach(role, item.permission)),
  );
}

/**
 * The item a pathname belongs to: the longest item path that is a whole-segment prefix of the
 * route after `/w/:id/`. So `shipments/carriers/…` is Carriers, `shipments?…` is Shipments.
 */
export function activeItem(items: readonly NavItem[], pathname: string): NavItem | undefined {
  const rest = pathname.split('/').slice(3).join('/');
  let best: NavItem | undefined;
  for (const item of items) {
    if (rest === item.path || rest.startsWith(`${item.path}/`)) {
      if (!best || item.path.length > best.path.length) best = item;
    }
  }
  return best;
}

/** Mobile bottom navigation: at most 4 items + More (≤ 5 rule, docs/04 §2). */
export const MOBILE_PRIMARY = ['action-center', 'orders', 'returns'] as const;
