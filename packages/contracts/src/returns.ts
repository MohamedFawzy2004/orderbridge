import { z } from 'zod';
import { CurrencySchema, MinorUnitsSchema } from './orders.js';
import { ShipmentStatusSchema } from './shipments.js';

/**
 * Returns, exchanges and refund decisions (FR-029 … FR-036, docs/02 §6.4, docs/07 §3.6).
 * A resolution is a recorded decision only (DR-007): nothing here creates an order, a refund or a
 * payment, and every resolution carries `moneyMoved: false`.
 */

export const RETURN_STATUSES = [
  'REQUESTED',
  'ELIGIBILITY_REVIEW',
  'APPROVED',
  'REJECTED',
  'RETURN_IN_TRANSIT',
  'RECEIVED',
  'INSPECTED',
  'RESOLUTION_RECORDED',
  'CLOSED',
  'CANCELLED',
] as const;
export const ReturnStatusSchema = z.enum(RETURN_STATUSES);
export type ReturnStatus = z.infer<typeof ReturnStatusSchema>;

/** Statuses that no longer reserve units (FR-030) and need nothing more from anyone. */
export const RETURN_RELEASED_STATUSES: readonly ReturnStatus[] = ['REJECTED', 'CANCELLED'];
/** Finished for order closure (O13): nothing is pending on the return. */
export const RETURN_TERMINAL_STATUSES: readonly ReturnStatus[] = [
  'CLOSED',
  'REJECTED',
  'CANCELLED',
];

export const RETURN_CONDITIONS = ['SELLABLE', 'DAMAGED', 'WRONG_ITEM', 'MISSING'] as const;
export const ReturnConditionSchema = z.enum(RETURN_CONDITIONS);
export type ReturnCondition = z.infer<typeof ReturnConditionSchema>;

export const RETURN_RESOLUTION_TYPES = [
  'REFUND_DECISION',
  'EXCHANGE_INSTRUCTION',
  'STORE_CREDIT_NOTE',
  'NO_ACTION',
] as const;
export const ReturnResolutionTypeSchema = z.enum(RETURN_RESOLUTION_TYPES);
export type ReturnResolutionType = z.infer<typeof ReturnResolutionTypeSchema>;

export const RETURN_REASON_CODES = [
  'CHANGED_MIND',
  'DEFECTIVE',
  'DAMAGED_IN_TRANSIT',
  'WRONG_ITEM_SENT',
  'NOT_AS_DESCRIBED',
  'SIZE_OR_FIT',
  'LATE_DELIVERY',
  'OTHER',
] as const;
export const ReturnReasonCodeSchema = z.enum(RETURN_REASON_CODES);
export type ReturnReasonCode = z.infer<typeof ReturnReasonCodeSchema>;

export const RETURN_REJECTION_CODES = [
  'OUTSIDE_POLICY_WINDOW',
  'USED_OR_DAMAGED_BY_CUSTOMER',
  'ITEM_NOT_RETURNABLE',
  'DUPLICATE_REQUEST',
  'OTHER',
] as const;
export const ReturnRejectionCodeSchema = z.enum(RETURN_REJECTION_CODES);
export type ReturnRejectionCode = z.infer<typeof ReturnRejectionCodeSchema>;

/** Commands on a return; `allowedActions` lists the ones the caller may run now. */
export const RETURN_ACTIONS = [
  'APPROVE',
  'REJECT',
  'CANCEL',
  'REOPEN',
  'LINK_SHIPMENT',
  'RECEIVE',
  'INSPECT',
  'RECORD_RESOLUTION',
  'CLOSE',
  'REOPEN_RESOLUTION',
  'ADD_NOTE',
] as const;
export const ReturnActionSchema = z.enum(RETURN_ACTIONS);
export type ReturnAction = z.infer<typeof ReturnActionSchema>;

/** Actions sent to `POST …/transitions`. Receipt, inspection, resolution and notes have their own routes. */
export const RETURN_TRANSITION_ACTIONS = [
  'APPROVE',
  'REJECT',
  'CANCEL',
  'REOPEN',
  'LINK_SHIPMENT',
  'CLOSE',
  'REOPEN_RESOLUTION',
] as const;
export const ReturnTransitionActionSchema = z.enum(RETURN_TRANSITION_ACTIONS);

export const RETURN_VIEWS = [
  'needs_review',
  'in_progress',
  'received',
  'resolution',
  'closed',
  'all',
] as const;
export const ReturnViewSchema = z.enum(RETURN_VIEWS);
export type ReturnView = z.infer<typeof ReturnViewSchema>;

/** Which statuses each list tab shows (SCR-11). */
export const RETURN_VIEW_STATUSES: Record<Exclude<ReturnView, 'all'>, readonly ReturnStatus[]> = {
  needs_review: ['REQUESTED', 'ELIGIBILITY_REVIEW'],
  in_progress: ['APPROVED', 'RETURN_IN_TRANSIT'],
  received: ['RECEIVED'],
  resolution: ['INSPECTED', 'RESOLUTION_RECORDED'],
  closed: ['CLOSED', 'REJECTED', 'CANCELLED'],
};

export const RETURN_POLICY_DEFAULTS = { windowDays: 14, requireInspection: true } as const;

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL.test(value), { message: 'Use visible characters only.' });
/** Multi-line text: line breaks allowed, other control characters refused. */
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL_EXCEPT_NEWLINE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const longText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL_EXCEPT_NEWLINE.test(value), {
      message: 'Use visible characters only.',
    });

// ------------------------------------------------------------------------------------------------
// Policy (FR-036)
// ------------------------------------------------------------------------------------------------

export const ReturnPolicySchema = z.object({
  windowDays: z.number().int(),
  requireInspection: z.boolean(),
  /** True until the OWNER saves a policy: the values shown are the defaults. */
  isDefault: z.boolean(),
  /** 0 while the defaults apply. */
  version: z.number().int(),
  updatedAt: z.iso.datetime().nullable(),
  canEdit: z.boolean(),
});
export type ReturnPolicy = z.infer<typeof ReturnPolicySchema>;
export const ReturnPolicyResponseSchema = z.object({ data: ReturnPolicySchema });

export const UpdateReturnPolicyRequestSchema = z
  .object({
    windowDays: z.number().int().min(0).max(365),
    requireInspection: z.boolean(),
    expectedVersion: z.number().int().min(0),
  })
  .strict();
export type UpdateReturnPolicyRequest = z.infer<typeof UpdateReturnPolicyRequestSchema>;

// ------------------------------------------------------------------------------------------------
// Eligibility for a new return (create flow)
// ------------------------------------------------------------------------------------------------

export const RETURN_ELIGIBILITY = [
  'DELIVERED',
  'NO_SHIPMENT',
  'NOT_DELIVERED',
  'SHIPMENT_IN_PROGRESS',
  'ORDER_NOT_RETURNABLE',
] as const;
export const ReturnEligibilitySchema = z.enum(RETURN_ELIGIBILITY);
export type ReturnEligibility = z.infer<typeof ReturnEligibilitySchema>;

export const ReturnableItemSchema = z.object({
  orderItemId: z.uuid(),
  lineNo: z.number().int(),
  sku: z.string().nullable(),
  name: z.string(),
  orderedQty: z.number().int(),
  /** Units recorded as delivered (0 until the first return establishes delivery, DR-050). */
  deliveredQty: z.number().int(),
  /** Units held by returns that are not rejected or cancelled. */
  reservedQty: z.number().int(),
  /** Units a new return may still request on the delivery basis that applies now. */
  returnableQty: z.number().int(),
});
export type ReturnableItem = z.infer<typeof ReturnableItemSchema>;

export const ReturnableResponseSchema = z.object({
  data: z.object({
    orderId: z.uuid(),
    orderNumber: z.number().int(),
    eligibility: ReturnEligibilitySchema,
    /** Latest carrier DELIVERED time of the outbound shipments. */
    deliveredAt: z.iso.datetime().nullable(),
    windowDays: z.number().int(),
    outsideWindow: z.boolean(),
    /** OWNER/OPERATIONS_MANAGER may create a return without delivery evidence, with a reason. */
    canOverride: z.boolean(),
    items: z.array(ReturnableItemSchema),
  }),
});
export type Returnable = z.infer<typeof ReturnableResponseSchema>['data'];

// ------------------------------------------------------------------------------------------------
// Commands
// ------------------------------------------------------------------------------------------------

export const CreateReturnRequestSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            orderItemId: z.uuid(),
            quantity: z.number().int().min(1).max(100_000),
            reasonCode: ReturnReasonCodeSchema,
            reasonNote: plainText(500).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    /** Manager override when there is no delivery evidence (DR-050). */
    deliveryOverrideReason: plainText(500).optional(),
  })
  .strict();
export type CreateReturnRequest = z.infer<typeof CreateReturnRequestSchema>;

export const ReturnTransitionRequestSchema = z
  .object({
    action: ReturnTransitionActionSchema,
    /** Required for REJECT (with a code), CANCEL, REOPEN and REOPEN_RESOLUTION. */
    reason: plainText(500).optional(),
    rejectionReasonCode: ReturnRejectionCodeSchema.optional(),
    /** LINK_SHIPMENT: a non-cancelled shipment of the same order. */
    shipmentId: z.uuid().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ReturnTransitionRequest = z.infer<typeof ReturnTransitionRequestSchema>;

export const ReturnReceiptRequestSchema = z
  .object({
    items: z
      .array(
        z
          .object({ returnItemId: z.uuid(), receivedQty: z.number().int().min(0).max(100_000) })
          .strict(),
      )
      .min(1)
      .max(100),
    note: longText(2000).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ReturnReceiptRequest = z.infer<typeof ReturnReceiptRequestSchema>;

export const ReturnInspectionRequestSchema = z
  .object({
    items: z
      .array(z.object({ returnItemId: z.uuid(), condition: ReturnConditionSchema }).strict())
      .min(1)
      .max(100),
    note: longText(2000).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ReturnInspectionRequest = z.infer<typeof ReturnInspectionRequestSchema>;

export const ReturnResolutionRequestSchema = z
  .object({
    type: ReturnResolutionTypeSchema,
    /** REFUND_DECISION only: items part, exact piasters. */
    refundDecisionMinor: MinorUnitsSchema.optional(),
    /** REFUND_DECISION only: shipping part, capped separately. */
    shippingRefundDecisionMinor: MinorUnitsSchema.optional(),
    /** Required for EXCHANGE_INSTRUCTION and STORE_CREDIT_NOTE. */
    instructionText: longText(2000).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ReturnResolutionRequest = z.infer<typeof ReturnResolutionRequestSchema>;

export const ReturnNoteRequestSchema = z.object({ body: longText(4000) }).strict();

// ------------------------------------------------------------------------------------------------
// Read models
// ------------------------------------------------------------------------------------------------

export const ReturnItemSchema = z.object({
  id: z.uuid(),
  orderItemId: z.uuid(),
  lineNo: z.number().int(),
  sku: z.string().nullable(),
  name: z.string(),
  orderedQty: z.number().int(),
  deliveredQty: z.number().int(),
  /** Units of this order item held by other active returns. */
  reservedByOtherReturns: z.number().int(),
  requestedQty: z.number().int(),
  approvedQty: z.number().int().nullable(),
  receivedQty: z.number().int().nullable(),
  condition: ReturnConditionSchema.nullable(),
  reasonCode: ReturnReasonCodeSchema,
  reasonNote: z.string().nullable(),
  unitPriceMinor: MinorUnitsSchema,
});
export type ReturnItem = z.infer<typeof ReturnItemSchema>;

export const ReturnResolutionSchema = z.object({
  id: z.uuid(),
  revisionNo: z.number().int(),
  type: ReturnResolutionTypeSchema,
  refundDecisionMinor: MinorUnitsSchema,
  shippingRefundDecisionMinor: MinorUnitsSchema,
  currency: CurrencySchema,
  instructionText: z.string().nullable(),
  supersededAt: z.iso.datetime().nullable(),
  recordedByDisplayName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** Always false: OrderBridge records decisions and never transfers money (DR-007). */
  moneyMoved: z.literal(false),
});
export type ReturnResolution = z.infer<typeof ReturnResolutionSchema>;

export const ReturnEventSchema = z.object({
  id: z.uuid(),
  action: z.string(),
  fromStatus: ReturnStatusSchema.nullable(),
  toStatus: ReturnStatusSchema.nullable(),
  actorType: z.enum(['USER', 'SYSTEM']),
  actorDisplayName: z.string().nullable(),
  reason: z.string().nullable(),
  occurredAt: z.iso.datetime(),
});
export type ReturnEvent = z.infer<typeof ReturnEventSchema>;

export const ReturnNoteSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  authorDisplayName: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const ReturnRefundCapSchema = z.object({
  /** Σ approved units × price paid after discount allocation (docs/02 §7.4); 0 before approval. */
  itemsMinor: MinorUnitsSchema,
  /** Shipping the customer paid, less shipping refund decisions on the order's other returns. */
  shippingMinor: MinorUnitsSchema,
  currency: CurrencySchema,
});

export const ReturnSchema = z.object({
  id: z.uuid(),
  returnNumber: z.number().int(),
  orderId: z.uuid(),
  orderNumber: z.number().int(),
  paymentMethod: z.enum(['COD', 'PREPAID']),
  status: ReturnStatusSchema,
  customerName: z.string(),
  phoneMasked: z.string().nullable(),
  deliveryBasis: z.enum(['DELIVERED_SHIPMENT', 'MANAGER_OVERRIDE']),
  overrideReason: z.string().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
  windowDays: z.number().int(),
  outsideWindow: z.boolean(),
  returnShipment: z
    .object({
      id: z.uuid(),
      trackingNumber: z.string(),
      carrierDisplayName: z.string(),
      status: ShipmentStatusSchema,
    })
    .nullable(),
  receiptMethod: z.enum(['SHIPMENT', 'DROP_OFF']).nullable(),
  rejectionReasonCode: ReturnRejectionCodeSchema.nullable(),
  approvedAt: z.iso.datetime().nullable(),
  receivedAt: z.iso.datetime().nullable(),
  inspectedAt: z.iso.datetime().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  createdByUserId: z.uuid(),
  createdByDisplayName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int(),
  requireInspection: z.boolean(),
  items: z.array(ReturnItemSchema),
  currentResolution: ReturnResolutionSchema.nullable(),
  resolutions: z.array(ReturnResolutionSchema),
  refundCap: ReturnRefundCapSchema,
  events: z.array(ReturnEventSchema),
  notes: z.array(ReturnNoteSchema),
  allowedActions: z.array(ReturnActionSchema),
  /** Shipments of the order that LINK_SHIPMENT accepts (not cancelled, not delivered outbound). */
  linkableShipments: z.array(
    z.object({ id: z.uuid(), trackingNumber: z.string(), status: ShipmentStatusSchema }),
  ),
});
export type Return = z.infer<typeof ReturnSchema>;
export const ReturnResponseSchema = z.object({ data: ReturnSchema });

export const ReturnListItemSchema = z.object({
  id: z.uuid(),
  returnNumber: z.number().int(),
  orderId: z.uuid(),
  orderNumber: z.number().int(),
  status: ReturnStatusSchema,
  customerName: z.string(),
  itemCount: z.number().int(),
  outsideWindow: z.boolean(),
  deliveryBasis: z.enum(['DELIVERED_SHIPMENT', 'MANAGER_OVERRIDE']),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ReturnListItem = z.infer<typeof ReturnListItemSchema>;

/** Comma-separated statuses, for example `status=APPROVED,RETURN_IN_TRANSIT`. */
const ReturnStatusListSchema = z
  .string()
  .max(300)
  .transform((value, ctx) => {
    const parts = [...new Set(value.split(',').map((part) => part.trim()))].filter(Boolean);
    for (const part of parts) {
      if (!(RETURN_STATUSES as readonly string[]).includes(part)) {
        ctx.addIssue({ code: 'custom', message: `Unknown status ${part.slice(0, 32)}` });
        return z.NEVER;
      }
    }
    return parts as ReturnStatus[];
  });

export const ReturnListQuerySchema = z
  .object({
    view: ReturnViewSchema.default('all'),
    status: ReturnStatusListSchema.optional(),
    outsideWindow: z.enum(['true', 'false']).optional(),
    orderId: z.uuid().optional(),
    /** A return number (`RT-1001` or `1001`) or an order number. */
    q: z.string().trim().min(1).max(32).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export type ReturnListQuery = z.infer<typeof ReturnListQuerySchema>;

/** FR-052 (M7 D-6): the Return Center filters without paging. Name only, no contact details. */
export const ReturnExportQuerySchema = ReturnListQuerySchema.omit({
  limit: true,
  cursor: true,
}).strict();
export type ReturnExportQuery = z.infer<typeof ReturnExportQuerySchema>;

export const ReturnListResponseSchema = z.object({
  data: z.array(ReturnListItemSchema),
  counts: z.record(ReturnViewSchema, z.number().int()),
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});
export type ReturnListResponse = z.infer<typeof ReturnListResponseSchema>;
