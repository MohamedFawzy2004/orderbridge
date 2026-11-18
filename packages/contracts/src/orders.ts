import { z } from 'zod';

/**
 * Orders and customers (FR-011 … FR-017, docs/07 §3.3). Money crosses the API as a string of an
 * integer number of minor units (piasters), never a JS number (docs/07 §1, NFR-019).
 */

export const ORDER_STATUSES = [
  'DRAFT',
  'CONFIRMED',
  'PROCESSING',
  'ON_HOLD',
  'FULFILLED',
  'CANCEL_REQUESTED',
  'CANCELLED',
  'CLOSED',
] as const;
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const ORDER_SOURCES = ['MANUAL', 'CSV', 'WOOCOMMERCE'] as const;
export const OrderSourceSchema = z.enum(ORDER_SOURCES);
export type OrderSource = z.infer<typeof OrderSourceSchema>;

export const PAYMENT_METHODS = ['COD', 'PREPAID'] as const;
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

/** Non-negative integer minor units as a decimal string, at most 15 digits (no floats, NFR-019). */
export const MinorUnitsSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,14})$/, 'Must be a whole number of piasters (no decimals or signs)');

export const CurrencySchema = z.literal('EGP');

const optionalText = (max: number) => z.string().trim().min(1).max(max).optional();

export const AddressInputSchema = z
  .object({
    line1: optionalText(200),
    city: optionalText(80),
    governorate: optionalText(80),
  })
  .strict();

export const CustomerInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: optionalText(40),
    address: AddressInputSchema.optional(),
  })
  .strict();

export const OrderItemInputSchema = z
  .object({
    sku: optionalText(64),
    name: z.string().trim().min(1).max(200),
    quantity: z.number().int().min(1).max(100_000),
    unitPriceMinor: MinorUnitsSchema,
  })
  .strict();

const orderFields = {
  customer: CustomerInputSchema,
  items: z.array(OrderItemInputSchema).min(1).max(100),
  paymentMethod: PaymentMethodSchema,
  shippingChargedToCustomerMinor: MinorUnitsSchema,
  discountMinor: MinorUnitsSchema,
  /** Explicit: never derived silently from the items (FR-011). */
  codAmountDueMinor: MinorUnitsSchema,
  prepaidAmountMinor: MinorUnitsSchema,
  currency: CurrencySchema,
  placedAt: z.iso.datetime({ offset: true }),
};

export const CreateOrderRequestSchema = z.object(orderFields).strict();
export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;

/** M2-D3: only MANUAL orders in DRAFT can be edited. `items`, when sent, replaces every line. */
export const UpdateOrderRequestSchema = z
  .object({
    customer: orderFields.customer.optional(),
    items: orderFields.items.optional(),
    paymentMethod: orderFields.paymentMethod.optional(),
    shippingChargedToCustomerMinor: orderFields.shippingChargedToCustomerMinor.optional(),
    discountMinor: orderFields.discountMinor.optional(),
    codAmountDueMinor: orderFields.codAmountDueMinor.optional(),
    prepaidAmountMinor: orderFields.prepaidAmountMinor.optional(),
    placedAt: orderFields.placedAt.optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type UpdateOrderRequest = z.infer<typeof UpdateOrderRequestSchema>;

export const OrderTransitionRequestSchema = z
  .object({
    to: OrderStatusSchema,
    reason: z.string().trim().min(1).max(500).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type OrderTransitionRequest = z.infer<typeof OrderTransitionRequestSchema>;

export const MaskedAddressSchema = z.object({
  city: z.string().nullable(),
  governorate: z.string().nullable(),
  /** The street line is never sent masked-by-default; this says whether one exists. */
  hasStreetLine: z.boolean(),
});

export const OrderCustomerSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  /** For example `+20 1•• ••• •123`; null when no phone was given. */
  phoneMasked: z.string().nullable(),
  address: MaskedAddressSchema.nullable(),
  /**
   * M7 (D-5): true when `address` is the delivery address saved with this order; false when the
   * order was created before M7 and `address` is the customer's current one (the screen says so).
   */
  addressFromOrder: z.boolean(),
});

export const OrderItemSchema = z.object({
  id: z.uuid(),
  lineNo: z.number().int(),
  sku: z.string().nullable(),
  name: z.string(),
  quantity: z.number().int(),
  unitPriceMinor: MinorUnitsSchema,
  lineTotalMinor: MinorUnitsSchema,
});

export const OrderAmountsSchema = z.object({
  itemsSubtotalMinor: MinorUnitsSchema,
  shippingChargedToCustomerMinor: MinorUnitsSchema,
  discountMinor: MinorUnitsSchema,
  orderTotalMinor: MinorUnitsSchema,
  codAmountDueMinor: MinorUnitsSchema,
  prepaidAmountMinor: MinorUnitsSchema,
  currency: CurrencySchema,
  /** M2-D2: cod_amount_due + prepaid = subtotal + shipping − discount. */
  totalsConsistent: z.boolean(),
});

export const OrderCapabilitiesSchema = z.object({
  canEdit: z.boolean(),
  canAddNote: z.boolean(),
  canRevealPii: z.boolean(),
  /** M3: may add a shipment (FR-018: role allows it and the order is not CANCELLED/CLOSED). */
  canAddShipment: z.boolean(),
  /** M4: may start a return (`return.create`; order not DRAFT or CANCELLED). */
  canCreateReturn: z.boolean(),
  /** M7 (FR-054): OWNER, and the customer is not anonymized yet. */
  canAnonymizeCustomer: z.boolean(),
});

export const OrderSchema = z.object({
  id: z.uuid(),
  orderNumber: z.number().int(),
  source: OrderSourceSchema,
  externalId: z.string().nullable(),
  importBatchId: z.uuid().nullable(),
  status: OrderStatusSchema,
  heldFromStatus: OrderStatusSchema.nullable(),
  paymentMethod: PaymentMethodSchema,
  placedAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int(),
  customer: OrderCustomerSchema,
  items: z.array(OrderItemSchema),
  amounts: OrderAmountsSchema,
  /** Transitions this caller may request now (role and guards applied). */
  allowedTransitions: z.array(OrderStatusSchema),
  /** The allowed transitions that need a reason now (O10 and O12 depend on the shipments). */
  reasonRequiredFor: z.array(OrderStatusSchema),
  capabilities: OrderCapabilitiesSchema,
});
export type Order = z.infer<typeof OrderSchema>;
export const OrderResponseSchema = z.object({ data: OrderSchema });

export const OrderListItemSchema = z.object({
  id: z.uuid(),
  orderNumber: z.number().int(),
  source: OrderSourceSchema,
  externalId: z.string().nullable(),
  status: OrderStatusSchema,
  paymentMethod: PaymentMethodSchema,
  placedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  customerName: z.string(),
  phoneMasked: z.string().nullable(),
  itemsCount: z.number().int(),
  codAmountDueMinor: MinorUnitsSchema,
  orderTotalMinor: MinorUnitsSchema,
  currency: CurrencySchema,
  /** M3: an active exception is linked to the order or one of its shipments. */
  hasOpenException: z.boolean(),
});
export type OrderListItem = z.infer<typeof OrderListItemSchema>;

export const ORDER_SORTS = ['placedAt:desc', 'placedAt:asc', 'updatedAt:desc'] as const;
export const OrderSortSchema = z.enum(ORDER_SORTS);
export type OrderSort = z.infer<typeof OrderSortSchema>;

/** Comma-separated list of statuses, for example `status=CONFIRMED,ON_HOLD`. */
const StatusListSchema = z
  .string()
  .max(200)
  .transform((value, ctx) => {
    const parts = [...new Set(value.split(',').map((part) => part.trim()))].filter(Boolean);
    for (const part of parts) {
      if (!(ORDER_STATUSES as readonly string[]).includes(part)) {
        ctx.addIssue({ code: 'custom', message: `Unknown status ${part.slice(0, 32)}` });
        return z.NEVER;
      }
    }
    return parts as OrderStatus[];
  });

/**
 * FR-013. `hasOpenException` (an active exception linked to the order or one of its shipments) and
 * `carrierAccountId` (the order has a shipment with that carrier) arrived in M3. `phoneLast4` is
 * limited to roles that may reveal (M2-D5).
 */
export const OrderListQuerySchema = z
  .object({
    status: StatusListSchema.optional(),
    paymentMethod: PaymentMethodSchema.optional(),
    source: OrderSourceSchema.optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    phoneLast4: z
      .string()
      .regex(/^[0-9]{4}$/)
      .optional(),
    hasOpenException: z.enum(['true', 'false']).optional(),
    carrierAccountId: z.uuid().optional(),
    sort: OrderSortSchema.default('placedAt:desc'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
    includeCount: z.enum(['true', 'false']).optional(),
  })
  .strict();
export type OrderListQuery = z.infer<typeof OrderListQuerySchema>;

/**
 * FR-052 (M7 D-6): the list filters without paging, plus the contact opt-in. `includeContact=true`
 * adds the full phone and street line; only roles that may reveal contact details may ask for it.
 */
export const OrderExportQuerySchema = OrderListQuerySchema.omit({
  limit: true,
  cursor: true,
  includeCount: true,
})
  .extend({ includeContact: z.enum(['true', 'false']).optional() })
  .strict();
export type OrderExportQuery = z.infer<typeof OrderExportQuerySchema>;

export const OrderListResponseSchema = z.object({
  data: z.array(OrderListItemSchema),
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
    /** Present when `includeCount=true`. */
    totalCount: z.number().int().optional(),
  }),
});
export type OrderListResponse = z.infer<typeof OrderListResponseSchema>;

export const CreateNoteRequestSchema = z
  .object({
    body: z.string().trim().min(1).max(4000),
    revisionOfNoteId: z.uuid().optional(),
  })
  .strict();

export const NoteSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  revisionOfNoteId: z.uuid().nullable(),
  authorUserId: z.uuid(),
  authorDisplayName: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type Note = z.infer<typeof NoteSchema>;
export const NoteResponseSchema = z.object({ data: NoteSchema });

export const TIMELINE_SOURCES = ['STOREFRONT', 'CARRIER', 'ORDERBRIDGE', 'USER'] as const;

export const TimelineEntrySchema = z.object({
  id: z.uuid(),
  /** M3 adds carrier and manual shipment events (`SHIPMENT`) and exception actions (`EXCEPTION`). */
  kind: z.enum(['STATUS', 'NOTE', 'REVISION', 'SHIPMENT', 'EXCEPTION', 'RETURN']),
  occurredAt: z.iso.datetime(),
  source: z.enum(TIMELINE_SOURCES),
  /** How the order arrived or changed: MANUAL entry, CSV import or storefront sync. */
  channel: OrderSourceSchema,
  actorUserId: z.uuid().nullable(),
  actorDisplayName: z.string().nullable(),
  fromStatus: OrderStatusSchema.nullable().optional(),
  toStatus: OrderStatusSchema.optional(),
  reason: z.string().nullable().optional(),
  importBatchId: z.uuid().nullable().optional(),
  note: NoteSchema.optional(),
  changedFields: z.array(z.string()).optional(),
  /**
   * M6: a revision received from the storefront (`channel` WOOCOMMERCE). `storeStatus` is the
   * store's own status word; `changedFields` lists commercial edits that were recorded but never
   * applied (docs/02 §6.1). Absent for manual draft edits.
   */
  storeRevision: z
    .object({
      kind: z.enum(['CREATED', 'UPDATED']),
      storeStatus: z.string().nullable(),
      changedFields: z.array(z.string()),
    })
    .optional(),
  shipmentEvent: z
    .object({
      shipmentId: z.uuid(),
      trackingNumber: z.string(),
      rawStatus: z.string(),
      fromStatus: z.string(),
      toStatus: z.string(),
      applied: z.boolean(),
      notAppliedReason: z.string().nullable(),
      eventSource: z.enum(['CSV', 'ADAPTER', 'MANUAL', 'REEVALUATION']),
    })
    .optional(),
  exceptionAction: z
    .object({
      exceptionId: z.uuid(),
      exceptionNumber: z.number().int(),
      exceptionType: z.string(),
      action: z.string(),
      fromStatus: z.string().nullable(),
      toStatus: z.string().nullable(),
    })
    .optional(),
  /** M4: return history entries (`RETURN`). */
  returnEvent: z
    .object({
      returnId: z.uuid(),
      returnNumber: z.number().int(),
      action: z.string(),
      fromStatus: z.string().nullable(),
      toStatus: z.string().nullable(),
    })
    .optional(),
});
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;

/** FR-014, docs/07 §3.3 "cursor by time" (DR-035b): newest first, keyset on exact time then id. */
export const TimelineQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export type TimelineQuery = z.infer<typeof TimelineQuerySchema>;

export const TimelineResponseSchema = z.object({
  data: z.array(TimelineEntrySchema),
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});
export type TimelineResponse = z.infer<typeof TimelineResponseSchema>;

export const RevealedContactSchema = z.object({
  phone: z.string().nullable(),
  phoneRaw: z.string().nullable(),
  address: z
    .object({
      line1: z.string().nullable(),
      city: z.string().nullable(),
      governorate: z.string().nullable(),
    })
    .nullable(),
});
export const RevealResponseSchema = z.object({ data: RevealedContactSchema });
/**
 * M7 (D-5): reveal from an order page names the order, so the address revealed is the one saved
 * with that order (the order must belong to the customer). Without it, the customer's current one.
 */
export const RevealQuerySchema = z.object({ orderId: z.uuid().optional() }).strict();
export type RevealedContact = z.infer<typeof RevealedContactSchema>;

/**
 * FR-054 (M7 slice 5): OWNER anonymizes a customer on a privacy request. Irreversible, so the body
 * must carry the literal confirmation. Repeating it is a no-op that answers `alreadyAnonymized`.
 */
export const AnonymizeCustomerRequestSchema = z
  .object({ confirm: z.literal('ANONYMIZE') })
  .strict();
export const AnonymizedCustomerSchema = z.object({
  customerId: z.uuid(),
  anonymizedAt: z.iso.datetime(),
  alreadyAnonymized: z.boolean(),
  /** Orders that stay, with amounts and history, linked to the tombstone. */
  orders: z.number().int().nonnegative(),
  /** Store payloads of those orders replaced by `{"redacted": true}`. */
  inboxRedacted: z.number().int().nonnegative(),
  /** Store payloads still waiting to be processed; the 30-day schedule redacts them later. */
  inboxPending: z.number().int().nonnegative(),
  /** Raw CSV cells of those orders' import rows cleared. */
  importRowsCleared: z.number().int().nonnegative(),
});
export const AnonymizeCustomerResponseSchema = z.object({ data: AnonymizedCustomerSchema });
export type AnonymizedCustomer = z.infer<typeof AnonymizedCustomerSchema>;
