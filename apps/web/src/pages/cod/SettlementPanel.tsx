import { useId, useMemo } from 'react';
import { Link } from 'react-router';
import { canReach, type Order, type Shipment } from '@orderbridge/contracts';
import { ErrorState } from '../../components/states';
import { EmptyState, Notice, Panel, SkeletonRows, StatusBadge } from '../../components/ui';
import { t } from '../../i18n';
import { useWorkspace } from '../../layout/workspace';
import { formatMoney } from '../orders/money';
import { EMPTY_SHIPMENT_FILTERS, useShipmentList } from '../shipments/api';
import {
  SETTLEMENT_MEANING,
  adjustmentNumber,
  reasonLabel,
  settlementLabel,
  statementNumber,
  useSettlement,
} from './api';

/**
 * FR-040: what the carrier has remitted for each shipment of a COD order, from finalized statements
 * and adjustments. Provisional figures (committed but not finalized) are labelled as such. Shown to
 * roles with `cod.read`, including OPERATIONS_MANAGER (shipment-level scope, docs/02 §5).
 */
export function CodSettlementPanel({ order }: { order: Order }) {
  const { id: workspaceId, role } = useWorkspace();
  const titleId = useId();
  const visible = order.paymentMethod === 'COD' && canReach(role, 'cod.read');
  const list = useShipmentList(workspaceId, EMPTY_SHIPMENT_FILTERS, order.id);
  const shipments = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  if (!visible) return null;

  return (
    <Panel title={t('cod.settle.title')} titleId={titleId} subtitle={t('cod.settle.subtitle')}>
      {list.isPending ? (
        <SkeletonRows rows={2} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : shipments.length === 0 ? (
        <EmptyState>{t('cod.settle.noShipments')}</EmptyState>
      ) : (
        <ul className="grid gap-4">
          {shipments.map((shipment) => (
            <ShipmentSettlementRow key={shipment.id} shipment={shipment} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ShipmentSettlementRow({ shipment }: { shipment: Shipment }) {
  const { id: workspaceId, role } = useWorkspace();
  const settlement = useSettlement(workspaceId, shipment.id);
  const finance = canReach(role, 'cod.statement.import');

  return (
    <li className="rounded-control border border-border-divider p-3">
      <p className="mb-2 font-medium">
        <bdi className="font-mono">{shipment.trackingNumber}</bdi>
        <span className="ms-2 text-helper font-normal text-text-muted">
          {shipment.carrierDisplayName}
        </span>
      </p>
      {settlement.isPending ? (
        <SkeletonRows rows={1} />
      ) : settlement.isError ? (
        <ErrorState error={settlement.error} onRetry={() => void settlement.refetch()} />
      ) : (
        (() => {
          const s = settlement.data.data;
          const provisionalDiffers =
            s.provisional.status !== s.settlement.status ||
            s.provisional.allocatedMinor !== s.settlement.allocatedMinor;
          return (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  meaning={SETTLEMENT_MEANING[s.settlement.status]}
                  label={settlementLabel(s.settlement.status)}
                />
                {s.finalSettlement ? (
                  <StatusBadge meaning="done" label={t('cod.settle.finalDeclared')} />
                ) : null}
              </div>
              <dl className="grid grid-cols-2 gap-2 text-label sm:grid-cols-3">
                <div>
                  <dt className="text-text-muted">{t('cod.settle.expected')}</dt>
                  <dd className="tabular-nums">
                    {s.expected ? formatMoney(s.expected.remittanceMinor) : t('cod.detail.unknown')}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">{t('cod.settle.received')}</dt>
                  <dd className="tabular-nums">{formatMoney(s.settlement.allocatedMinor)}</dd>
                </div>
                {s.expected ? (
                  <div>
                    <dt className="text-text-muted">{t('cod.settle.fee')}</dt>
                    <dd className="tabular-nums">
                      {formatMoney(s.expected.feeMinor)}{' '}
                      <span className="text-text-muted">
                        {t('cod.settle.feeVersion', { version: s.expected.feeAgreementVersion })}
                      </span>
                    </dd>
                  </div>
                ) : null}
              </dl>
              {s.expectationReasons.length > 0 ? (
                <Notice tone="warning">
                  {t('cod.settle.unknownBecause', {
                    reasons: s.expectationReasons.map(reasonLabel).join(', '),
                  })}
                </Notice>
              ) : null}
              {provisionalDiffers ? (
                <p className="text-helper text-text-muted">
                  {t('cod.settle.provisional', {
                    status: settlementLabel(s.provisional.status),
                    amount: formatMoney(s.provisional.allocatedMinor),
                  })}
                </p>
              ) : null}
              {s.isCod && s.windowElapsed && s.entries.length === 0 ? (
                <Notice tone="warning">{t('cod.settle.overdue')}</Notice>
              ) : null}
              {s.entries.length > 0 ? (
                <ul className="grid gap-1 text-helper">
                  {s.entries.map((e) => (
                    <li key={e.id} className="flex flex-wrap gap-x-2">
                      <span className="tabular-nums">{formatMoney(e.amountMinor)}</span>
                      <span className="text-text-muted">
                        {e.kind === 'ALLOCATION' && e.statementNumber !== null
                          ? statementNumber(e.statementNumber)
                          : e.adjustmentNumber !== null
                            ? adjustmentNumber(e.adjustmentNumber)
                            : ''}
                        {' · '}
                        {e.counted === 'FINAL'
                          ? t('cod.settle.counted')
                          : e.counted === 'PROVISIONAL'
                            ? t('cod.settle.notYetCounted')
                            : t('cod.settle.notCounted')}
                      </span>
                      {finance && e.statementId ? (
                        <Link
                          to={`/w/${workspaceId}/cod/statements/${e.statementId}`}
                          className="text-action-text underline underline-offset-2"
                        >
                          {t('cod.settle.open')}
                        </Link>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })()
      )}
    </li>
  );
}
