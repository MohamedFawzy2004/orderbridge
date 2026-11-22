import { z } from 'zod';
import { EmailSchema, NAME_FORBIDDEN_CHARACTERS, OpaqueTokenSchema } from './auth.js';
import { RoleSchema } from './roles.js';

export const DEFAULT_TIMEZONE = 'Africa/Cairo';

/** IANA zone check using the runtime tz database (docs/02 §7.5). */
export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const TimeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, { message: 'Must be a valid IANA time zone' });

export const WorkspaceNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .refine((value) => !NAME_FORBIDDEN_CHARACTERS.test(value), {
    message: 'Use visible characters only.',
  });

export const CreateWorkspaceRequestSchema = z
  .object({ name: WorkspaceNameSchema, timezone: TimeZoneSchema.optional() })
  .strict();

export const UpdateWorkspaceSettingsRequestSchema = z
  .object({
    name: WorkspaceNameSchema.optional(),
    timezone: TimeZoneSchema.optional(),
    /** M7 D-2: "Require MFA for OWNER and FINANCE". Changing it needs a fresh MFA verification. */
    requireMfa: z.boolean().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();

export const WorkspaceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  timezone: z.string(),
  currency: z.literal('EGP'),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  myRole: RoleSchema,
  /** Privileged actions by OWNER and FINANCE need an MFA-verified session (M7 D-2, FR-010). */
  requireMfa: z.boolean(),
});

export const WorkspaceResponseSchema = z.object({ data: WorkspaceSchema });

export const MemberSchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string(),
  /** Omitted for roles that may only see names (OPERATIONS_MANAGER, docs/07 §3.2). */
  email: z.string().optional(),
  role: RoleSchema,
  status: z.enum(['ACTIVE']),
  version: z.number().int(),
  joinedAt: z.iso.datetime(),
  lastActiveAt: z.iso.datetime().nullable().optional(),
});

export const MemberListResponseSchema = z.object({ data: z.array(MemberSchema) });

export const UpdateMemberRequestSchema = z
  .object({ role: RoleSchema, expectedVersion: z.number().int().positive() })
  .strict();

export const MemberResponseSchema = z.object({ data: MemberSchema });

export const CreateInvitationRequestSchema = z
  .object({ email: EmailSchema, role: RoleSchema })
  .strict();

export const InvitationSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  role: RoleSchema,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  invitedBy: z.string().nullable(),
});

export const InvitationResponseSchema = z.object({ data: InvitationSchema });
export const InvitationListResponseSchema = z.object({ data: z.array(InvitationSchema) });

export const InvitationTokenRequestSchema = z.object({ token: OpaqueTokenSchema }).strict();

export const InvitationPreviewResponseSchema = z.object({
  data: z.object({ workspaceName: z.string(), role: RoleSchema, expiresAt: z.iso.datetime() }),
});

export const InvitationAcceptResponseSchema = z.object({
  data: z.object({ workspaceId: z.uuid(), role: RoleSchema }),
});

export const NoContentSchema = z.object({ data: z.object({ ok: z.literal(true) }) });

export type Workspace = z.infer<typeof WorkspaceSchema>;
export type Member = z.infer<typeof MemberSchema>;
export type Invitation = z.infer<typeof InvitationSchema>;
