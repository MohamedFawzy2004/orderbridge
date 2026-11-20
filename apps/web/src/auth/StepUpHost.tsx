import { lazy, Suspense, useEffect, useState } from 'react';
import { setStepUpHandler } from '../api/client';

const StepUpDialog = lazy(() => import('./StepUpDialog'));

interface Pending {
  enrolled: boolean;
  resolve: (verified: boolean) => void;
}

/**
 * MFA step-up (FR-010, M7 D-2). When a request comes back `401 MFA_REQUIRED`, the API client asks
 * this host; it opens the code dialog (a lazy chunk) and resolves true once the session is verified,
 * so the client retries the request once. Closing the dialog resolves false and the screen shows the
 * original error. Mounted once by the app shell.
 */
export function StepUpHost() {
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    // Requests still waiting when the shell goes away (sign-out) settle as "not verified".
    const waiting = new Set<(verified: boolean) => void>();
    setStepUpHandler(
      (error) =>
        new Promise<boolean>((resolve) => {
          const settle = (verified: boolean) => {
            waiting.delete(settle);
            resolve(verified);
          };
          waiting.add(settle);
          setPending({ enrolled: error.mfaEnrolled !== false, resolve: settle });
        }),
    );
    return () => {
      setStepUpHandler(null);
      for (const settle of [...waiting]) settle(false);
    };
  }, []);

  if (!pending) return null;
  const finish = (verified: boolean) => {
    pending.resolve(verified);
    setPending(null);
  };
  return (
    <Suspense fallback={null}>
      <StepUpDialog enrolled={pending.enrolled} onDone={finish} />
    </Suspense>
  );
}
