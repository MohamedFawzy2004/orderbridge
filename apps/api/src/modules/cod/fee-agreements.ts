import { z } from 'zod';
import type { CreateFeeAgreementRequest, FeeAgreement } from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { isUniqueViolation, type Db, type Tx } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import {
  addDays,
  dateOnly,
  localDate,
  parseDateOnly,
  peopleById,
  requireFinanceScope,
  workspaceTimeZone,
} from './common.js';

/**
 * Fee agreements per carrier account (FR-038, DR-052 b). Versions are append-only and ordered by
 * `effective_from`; a new version may not start on or before a day already covered by a finalized
 * statement of that carrier, so finalized history never changes meaning.
 */

const uuid = z.uuid();

export class FeeAgreementService {
  constructor(private readonly deps: Deps) {}

  private async loadCarrier(db: Db | Tx, workspaceId: string, carrierAccountId: string) {
    if (!uuid.safeParse(carrierAccountId).success) throw problems.notFound();
    const carrier = await db.carrierAccount.findFirst({
      where: { id: carrierAccountId, workspaceId },
      select: { id: true },
    });
    if (!carrier) throw problems.notFound();
    return carrier;
  }

  private async listIn(
    db: Db | Tx,
    workspaceId: string,
    carrierAccountId: string,
  ): Promise<FeeAgreement[]> {
    const rows = await db.feeAgreement.findMany({
      where: { workspaceId, carrierAccountId },
      orderBy: { effectiveFrom: 'asc' },
    });
    const people = await peopleById(
      db,
      rows.map((row) => row.createdByUserId),
    );
    return rows
      .map((row, index): FeeAgreement => {
        const next = rows[index + 1];
        return {
          id: row.id,
          carrierAccountId: row.carrierAccountId,
          version: row.version,
          model: row.model,
          fixedFeeMinor: row.fixedFeeMinor.toString(),
          percentFeeBps: row.percentFeeBps,
          failedDeliveryFeeMinor: row.failedDeliveryFeeMinor?.toString() ?? null,
          feesBorneBy: 'MERCHANT',
          settlementWindowDays: row.settlementWindowDays,
          effectiveFrom: dateOnly(row.effectiveFrom),
          effectiveTo: next ? addDays(dateOnly(next.effectiveFrom), -1) : null,
          currency: 'EGP',
          note: row.note,
          lockedAt: row.lockedAt?.toISOString() ?? null,
          createdBy: people.get(row.createdByUserId) ?? null,
          createdAt: row.createdAt.toISOString(),
        };
      })
      .reverse();
  }

  async list(membership: MembershipContext, carrierAccountId: string): Promise<FeeAgreement[]> {
    requireFinanceScope(membership);
    await this.loadCarrier(this.deps.db, membership.workspaceId, carrierAccountId);
    return this.listIn(this.deps.db, membership.workspaceId, carrierAccountId);
  }

  async create(
    membership: MembershipContext,
    auth: AuthContext,
    carrierAccountId: string,
    input: CreateFeeAgreementRequest,
    meta: Meta,
    inTx?: InTx<FeeAgreement>,
  ): Promise<FeeAgreement> {
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'cod.fee_agreement.manage');
        await this.loadCarrier(tx, workspaceId, carrierAccountId);
        // One writer per carrier account: versions are numbered under this lock.
        await tx.$queryRaw`
          SELECT "id" FROM "carrier_accounts"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${carrierAccountId}::uuid
             FOR UPDATE`;
        const latest = await tx.feeAgreement.aggregate({
          where: { workspaceId, carrierAccountId },
          _max: { version: true },
        });
        const current = latest._max.version ?? 0;
        if (current !== input.basedOnVersion) throw problems.versionConflict();

        const finalized = await tx.codStatement.aggregate({
          where: {
            workspaceId,
            carrierAccountId,
            reviewStatus: { in: ['FINALIZED', 'CORRECTED_BY_ADJUSTMENT'] },
          },
          _max: { finalizedAt: true },
        });
        const lastFinal = finalized._max.finalizedAt;
        if (lastFinal) {
          const covered = localDate(lastFinal, await workspaceTimeZone(tx, workspaceId));
          if (input.effectiveFrom <= covered) {
            throw problems.validation([
              {
                pointer: '/effectiveFrom',
                code: 'COVERS_FINALIZED_PERIOD',
                message: `A finalized statement already covers deliveries up to ${covered}. A new version must start on ${addDays(covered, 1)} or later.`,
              },
            ]);
          }
        }
        const sameDay = await tx.feeAgreement.findFirst({
          where: {
            workspaceId,
            carrierAccountId,
            effectiveFrom: parseDateOnly(input.effectiveFrom),
          },
          select: { version: true },
        });
        if (sameDay) {
          throw problems.validation([
            {
              pointer: '/effectiveFrom',
              code: 'DATE_TAKEN',
              message: `Version ${sameDay.version} already starts on this day. Versions are never edited; choose another start day.`,
            },
          ]);
        }
        const row = await tx.feeAgreement.create({
          data: {
            workspaceId,
            carrierAccountId,
            version: current + 1,
            model: input.model,
            fixedFeeMinor: BigInt(input.fixedFeeMinor),
            percentFeeBps: input.percentFeeBps,
            failedDeliveryFeeMinor:
              input.failedDeliveryFeeMinor === undefined
                ? null
                : BigInt(input.failedDeliveryFeeMinor),
            settlementWindowDays: input.settlementWindowDays,
            effectiveFrom: parseDateOnly(input.effectiveFrom),
            note: input.note ?? null,
            createdByUserId: auth.user.id,
            requestId: meta.requestId,
            createdAt: this.deps.now(),
          },
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'fee_agreement.version_created',
          target: { type: 'carrier_account', id: carrierAccountId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            version: row.version,
            effectiveFrom: input.effectiveFrom,
            fixedFeeMinor: input.fixedFeeMinor,
            percentFeeBps: input.percentFeeBps,
            settlementWindowDays: input.settlementWindowDays,
          },
        });
        const list = await this.listIn(tx, workspaceId, carrierAccountId);
        const dto = list.find((item) => item.id === row.id);
        if (!dto) throw problems.internal();
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw problems.versionConflict();
      throw error;
    }
  }
}
