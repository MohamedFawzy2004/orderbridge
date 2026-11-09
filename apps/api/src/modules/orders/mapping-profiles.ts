import {
  MappingProfileConfigSchema,
  REQUIRED_ORDER_IMPORT_FIELDS,
  type CreateMappingProfileRequest,
  type MappingProfile,
} from '@orderbridge/contracts';
import { z } from 'zod';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { isUniqueViolation, type Prisma, type Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';

/**
 * Saved column mappings for CSV order imports (DR-034, docs/07 §3.3). Rows are append-only (a DB
 * trigger rejects UPDATE and DELETE): saving under an existing name adds the next version.
 */

/** Rows per workspace, all names and versions together. Bounds storage and the list query. */
export const MAPPING_PROFILE_ROW_LIMIT = 1000;

const uuid = z.uuid();
type ProfileRow = Prisma.MappingProfileGetPayload<object>;

function toDto(row: ProfileRow): MappingProfile {
  const config = MappingProfileConfigSchema.safeParse(row.configJson);
  if (!config.success) throw new Error(`mapping profile ${row.id} has an unreadable config`);
  return {
    id: row.id,
    kind: 'ORDERS',
    name: row.name,
    version: row.version,
    config: config.data,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Loads one profile version of this workspace for a preview. A profile of another workspace and a
 * missing one give the same answer, so ids cannot be probed across tenants.
 */
export async function loadProfileForPreview(
  db: Tx | Deps['db'],
  workspaceId: string,
  profileId: string,
): Promise<MappingProfile> {
  const notFound = problems.validation([
    {
      pointer: '/mappingProfileId',
      code: 'NOT_FOUND',
      message: 'This saved mapping does not exist. Choose another one.',
    },
  ]);
  if (!uuid.safeParse(profileId).success) throw notFound;
  const row = await db.mappingProfile.findFirst({
    where: { id: profileId, workspaceId, kind: 'ORDERS' },
  });
  if (!row) throw notFound;
  return toDto(row);
}

export class MappingProfileService {
  constructor(private readonly deps: Deps) {}

  /** Latest version of each name, sorted by name. */
  async list(membership: MembershipContext): Promise<MappingProfile[]> {
    const latest = await this.deps.db.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT ON ("name") "id" FROM "mapping_profiles"
       WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "kind" = 'ORDERS'
       ORDER BY "name", "version" DESC`;
    if (latest.length === 0) return [];
    const rows = await this.deps.db.mappingProfile.findMany({
      where: { workspaceId: membership.workspaceId, id: { in: latest.map((row) => row.id) } },
      orderBy: { name: 'asc' },
    });
    return rows.map(toDto);
  }

  /** Saves a mapping. An existing name gets the next version; earlier versions stay unchanged. */
  async create(
    membership: MembershipContext,
    auth: AuthContext,
    req: CreateMappingProfileRequest,
    meta: Meta,
    inTx?: InTx<MappingProfile>,
  ): Promise<MappingProfile> {
    const missing = REQUIRED_ORDER_IMPORT_FIELDS.filter((field) => !req.config.mapping[field]);
    if (missing.length > 0) {
      throw problems.validation(
        missing.map((field) => ({
          pointer: `/config/mapping/${field}`,
          code: 'REQUIRED',
          message: `Choose the column for ${field}.`,
        })),
      );
    }
    const { workspaceId } = membership;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'order.import');
        // Serializes saves of the same name so versions are gap-free; other names do not wait.
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${`mapping_profile:${workspaceId}:ORDERS:${req.name}`}, 0))`;
        const total = await tx.mappingProfile.count({ where: { workspaceId } });
        if (total >= MAPPING_PROFILE_ROW_LIMIT) {
          throw problems.validation([
            {
              pointer: '/name',
              code: 'LIMIT_REACHED',
              message: `This workspace already has ${MAPPING_PROFILE_ROW_LIMIT} saved mapping versions.`,
            },
          ]);
        }
        const last = await tx.mappingProfile.findFirst({
          where: { workspaceId, kind: 'ORDERS', name: req.name },
          orderBy: { version: 'desc' },
          select: { version: true },
        });
        const now = this.deps.now();
        const row = await tx.mappingProfile.create({
          data: {
            id: uuidv7(now.getTime()),
            workspaceId,
            kind: 'ORDERS',
            name: req.name,
            version: (last?.version ?? 0) + 1,
            configJson: req.config as unknown as Prisma.InputJsonValue,
            createdByUserId: auth.user.id,
            requestId: meta.requestId,
            createdAt: now,
          },
        });
        const dto = toDto(row);
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'mapping_profile.created',
          target: { type: 'mapping_profile', id: row.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { name: row.name, version: row.version },
        });
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      // The advisory lock makes this unreachable in practice; the unique index is the backstop.
      if (isUniqueViolation(error)) throw problems.versionConflict();
      throw error;
    }
  }
}
