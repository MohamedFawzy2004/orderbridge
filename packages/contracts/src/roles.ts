import { z } from 'zod';

/** Canonical role enum — docs/02_REQUIREMENTS.md §1. One role per membership per workspace. */
export const ROLES = ['OWNER', 'OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const;

export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;
