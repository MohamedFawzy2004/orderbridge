import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui';
import { t } from '../i18n';
import { useSession } from './session';

const WARN_MS = 2 * 60 * 1000;

/**
 * WCAG 2.2.1 Timing adjustable (docs/04 §7): the 12 h idle limit is shorter than WCAG's 20 h exception,
 * so warn at least 2 minutes before idle expiry with a "Stay signed in" action.
 *
 * Before warning, the session is re-read with a PEEK (it does not count as activity): activity in
 * other tabs may already have extended it, but the check itself must never extend it, or an
 * unattended open tab would stay signed in forever (DR-017; M1 final review F-01). Only the user's
 * own choice ("Stay signed in", or dismissing the dialog) extends the session.
 */
export function SessionExpiryWarning({ onSignOut }: { onSignOut: () => void }) {
  const { session, refresh, peek } = useSession();
  // The idle expiry the server confirmed (by a peek) as still current. The warning shows only for it.
  const [confirmedFor, setConfirmedFor] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const checking = useRef(false);
  const idleAt = session ? new Date(session.idleExpiresAt).getTime() : 0;

  useEffect(() => {
    if (!idleAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [idleAt]);

  const remaining = idleAt - now;
  const inWindow = idleAt > 0 && remaining <= WARN_MS;

  // Entering the warning window (or reaching expiry): confirm with the server without extending.
  // An extended session moves idleAt out of the window; an ended one sets the session to null.
  useEffect(() => {
    if (!inWindow || checking.current) return;
    if (confirmedFor === idleAt && remaining > 0) return;
    checking.current = true;
    const checkedFor = idleAt;
    void peek()
      .then((next) => {
        if (next && new Date(next.idleExpiresAt).getTime() === checkedFor)
          setConfirmedFor(checkedFor);
      })
      .catch(() => {
        /* network error: keep the current state; the next tick retries */
      })
      .finally(() => {
        checking.current = false;
      });
  }, [inWindow, confirmedFor, idleAt, remaining, peek]);

  const stay = () => {
    void refresh();
  };

  if (!session) return null;
  const visible = inWindow && confirmedFor === idleAt;
  const seconds = Math.max(0, Math.ceil(remaining / 1000));
  return (
    <Dialog.Root
      open={visible}
      onOpenChange={(open) => {
        if (!open) stay(); // Escape: the user is present, so treat it as "Stay signed in"
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-scrim/70" />
        <Dialog.Content
          role="alertdialog"
          className="fixed inset-x-4 top-[20vh] z-50 mx-auto max-w-md rounded-panel bg-surface p-5 shadow-xl"
        >
          <Dialog.Title className="text-section-title font-semibold">
            {t('auth.expiry.title')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-text-muted">
            {t('auth.expiry.body', { seconds })}
          </Dialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onSignOut}>
              {t('auth.expiry.signOut')}
            </Button>
            <Button onClick={stay}>{t('auth.expiry.stay')}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
