import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { t } from '../i18n';
import { Button } from './ui';

/**
 * Confirmation for destructive or irreversible actions only (DESIGN_SYSTEM §3.3): states the
 * consequence in plain words; Radix traps focus, Esc closes, focus returns to the trigger.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  children,
  confirmLabel,
  pending,
  onConfirm,
  tone = 'danger',
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => void;
  tone?: 'danger' | 'primary';
  /** For a dialog opened without a trigger: where focus goes when it closes. */
  returnFocusTo?: () => HTMLElement | null;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {/* z-50, like the content: opened from a drawer (z-50), it must dim the drawer too. */}
        <Dialog.Overlay className="fixed inset-0 z-50 bg-scrim/70" />
        <Dialog.Content
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo?.();
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
          className="fixed inset-x-4 top-[15vh] z-50 mx-auto max-w-md rounded-panel bg-surface p-5 shadow-xl focus:outline-none"
        >
          <Dialog.Title className="text-section-title font-semibold">{title}</Dialog.Title>
          <Dialog.Description asChild>
            <div className="mt-2 text-text-muted">{children}</div>
          </Dialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="secondary" disabled={pending}>
                {t('common.cancel')}
              </Button>
            </Dialog.Close>
            <Button
              variant={tone}
              pending={pending}
              pendingLabel={t('common.saving')}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A form dialog (invite, change role): same focus behaviour, no destructive tone. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {/* z-50, like the content: opened from a drawer (z-50), it must dim the drawer too. */}
        <Dialog.Overlay className="fixed inset-0 z-50 bg-scrim/70" />
        <Dialog.Content className="fixed inset-x-4 top-[10vh] z-50 mx-auto max-h-[80vh] max-w-md overflow-y-auto rounded-panel bg-surface p-5 shadow-xl focus:outline-none">
          <Dialog.Title className="text-section-title font-semibold">{title}</Dialog.Title>
          {description ? (
            <Dialog.Description className="mt-1 text-text-muted">{description}</Dialog.Description>
          ) : (
            <Dialog.Description className="sr-only">{title}</Dialog.Description>
          )}
          <div className="mt-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
