-- M6 (FR-048): an operator may discard a failed job with a reason. Own migration: a value added
-- to an enum cannot be used in the transaction that adds it.
ALTER TYPE "job_status" ADD VALUE 'DISCARDED';
