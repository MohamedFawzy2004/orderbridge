-- M7 slice 6 (D-5, R-041): the delivery address is kept with each order.
-- Orders created from now on always get an object here ({} when no address was given). Orders
-- created before stay NULL: the screen then shows the customer's current address and says so
-- (no invented history). Anonymization (FR-054) empties it for every order of that customer.
ALTER TABLE "orders" ADD COLUMN "shipping_address_json" jsonb;
ALTER TABLE "orders" ADD CONSTRAINT "orders_shipping_address_chk"
  CHECK ("shipping_address_json" IS NULL OR jsonb_typeof("shipping_address_json") = 'object');
