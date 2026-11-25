-- Demo chronology check (fictional data only): every count must be 0. A record never happens before
-- the record it belongs to: placed <= created; status changes, shipments, returns and issues after
-- the order was created; carrier events after the shipment was created.
SELECT json_build_object(
  'orderPlacedAfterCreated', (SELECT count(*) FROM orders o WHERE o.placed_at > o.created_at),
  'statusChangeBeforeOrder', (
    SELECT count(*) FROM order_status_history h JOIN orders o ON o.id = h.order_id
    WHERE h.occurred_at < o.created_at
  ),
  'shipmentBeforeOrder', (
    SELECT count(*) FROM shipments s JOIN orders o ON o.id = s.order_id
    WHERE s.created_at < o.created_at
  ),
  'eventBeforeShipment', (
    SELECT count(*) FROM shipment_events e JOIN shipments s ON s.id = e.shipment_id
    WHERE e.provider_occurred_at < s.created_at
  ),
  'eventBeforePlaced', (
    SELECT count(*) FROM shipment_events e JOIN shipments s ON s.id = e.shipment_id
    JOIN orders o ON o.id = s.order_id
    WHERE e.provider_occurred_at < o.placed_at
  ),
  'returnBeforeOrder', (
    SELECT count(*) FROM returns r JOIN orders o ON o.id = r.order_id
    WHERE r.created_at < o.created_at
  ),
  'issueBeforeOrder', (
    SELECT count(*) FROM exceptions x JOIN orders o ON o.id = x.order_id
    WHERE x.created_at < o.created_at
  ),
  'shipments', (SELECT count(*) FROM shipments),
  'events', (SELECT count(*) FROM shipment_events)
);
