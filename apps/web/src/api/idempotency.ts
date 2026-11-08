import { useMemo, useRef } from 'react';

/**
 * One `Idempotency-Key` per distinct request body (docs/07 §1). Retrying the same input reuses the
 * key, so a request whose response was lost is replayed, not repeated. Edited input gets a new key
 * instead of `422 IDEMPOTENCY_KEY_REUSED`. Call `reset` after success, so the same input sent again
 * on purpose is a new request.
 */
export function useIdempotencyKey(): {
  keyFor: (body: unknown) => string;
  reset: () => void;
} {
  const last = useRef<{ body: string; key: string } | null>(null);
  return useMemo(
    () => ({
      keyFor: (body: unknown) => {
        const serialized = JSON.stringify(body);
        if (last.current?.body !== serialized) {
          last.current = { body: serialized, key: crypto.randomUUID() };
        }
        return last.current.key;
      },
      reset: () => {
        last.current = null;
      },
    }),
    [],
  );
}
