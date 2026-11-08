import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { SessionData } from '@orderbridge/contracts';
import { ApiError, api, onUnauthenticated, setCsrfToken } from '../api/client';

export const SESSION_KEY = ['session'] as const;

/**
 * Loads GET /auth/session. `null` means "not signed in" (401); other errors surface to the caller.
 * `peek` reads without counting as activity (the idle limit does not move).
 */
export async function fetchSession(options: { peek?: boolean } = {}): Promise<SessionData | null> {
  try {
    const res = await api<{ data: SessionData }>(
      'GET',
      options.peek ? '/auth/session?peek=true' : '/auth/session',
    );
    setCsrfToken(res.data.csrfToken);
    return res.data;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      setCsrfToken('');
      return null;
    }
    throw error;
  }
}

interface SessionState {
  session: SessionData | null | undefined;
  isLoading: boolean;
  error: unknown;
  /** Re-reads the session; counts as activity, so it extends the idle limit ("Stay signed in"). */
  refresh: () => Promise<unknown>;
  /** Re-reads the session WITHOUT extending it (expiry warning check). Resolves to the new value. */
  peek: () => Promise<SessionData | null>;
  /** Called after sign-in so the next screen renders with the new session immediately. */
  setSession: (session: SessionData | null) => void;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: SESSION_KEY,
    queryFn: () => fetchSession(),
    staleTime: 60_000,
    retry: false,
  });

  // Any API call that comes back 401 means the session ended (expired or revoked elsewhere).
  useEffect(
    () =>
      onUnauthenticated(() => {
        setCsrfToken('');
        sessionStorage.setItem('ob.signedOutReason', 'expired');
        queryClient.setQueryData(SESSION_KEY, null);
      }),
    [queryClient],
  );

  const value: SessionState = {
    session: query.data,
    isLoading: query.isPending,
    error: query.error,
    refresh: () => query.refetch(),
    peek: async () => {
      const next = await fetchSession({ peek: true });
      queryClient.setQueryData(SESSION_KEY, next);
      return next;
    },
    setSession: (session) => {
      setCsrfToken(session?.csrfToken ?? '');
      queryClient.setQueryData(SESSION_KEY, session);
    },
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside SessionProvider');
  return value;
}
