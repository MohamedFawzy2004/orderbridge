import { useState } from 'react';
import { ApiError, fieldErrorsByName } from '../api/client';
import { Button, TextField } from '../components/ui';
import { registerMessages, t } from '../i18n';
import { enMfa } from '../i18n/en-mfa';

/**
 * Shared pieces of the MFA screens (FR-010, M7 D-2). Only lazy chunks import this module, so the
 * MFA strings stay out of the first download (R-031 bundle budget).
 */
registerMessages(enMfa);

export type FactorMode = 'code' | 'recoveryCode';

/** Reads the factor the user chose from a form, as the API expects it (exactly one of the two). */
export function factorFromForm(
  form: FormData,
  mode: FactorMode,
): { code: string } | { recoveryCode: string } {
  const value = String(form.get(mode) ?? '').trim();
  return mode === 'code' ? { code: value.replace(/\s/g, '') } : { recoveryCode: value };
}

/** Plain-language message for a failed MFA call; field errors are shown on the field instead. */
export function mfaErrorMessage(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return error ? t('state.error.title') : undefined;
  if (error.fieldErrors.length > 0) return undefined;
  if (error.status === 429)
    return t('mfa.locked', {
      minutes: Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60)),
    });
  return error.detail;
}

/** Field error for the factor input: our own wording for a wrong code, the API's otherwise. */
export function factorFieldError(error: unknown, mode: FactorMode): string | undefined {
  const message = fieldErrorsByName(error)[mode];
  if (!message) return undefined;
  return error instanceof ApiError && error.fieldErrors.some((f) => f.code === 'MFA_CODE_INVALID')
    ? t('mfa.codeInvalid')
    : message;
}

/**
 * The authenticator-code input, with a switch to a recovery code. `allowRecovery` is false where the
 * API takes only an app code (regenerating recovery codes).
 */
export function SecondFactorField({
  mode,
  onModeChange,
  error,
  allowRecovery = true,
  autoFocus = false,
}: {
  mode: FactorMode;
  onModeChange: (mode: FactorMode) => void;
  error?: string | undefined;
  allowRecovery?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      {mode === 'code' ? (
        <TextField
          key="code"
          label={t('mfa.code')}
          name="code"
          help={t('mfa.codeHelp')}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          required
          autoFocus={autoFocus}
          error={error}
        />
      ) : (
        <TextField
          key="recoveryCode"
          label={t('mfa.recoveryCode')}
          name="recoveryCode"
          help={t('mfa.recoveryHelp')}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={32}
          required
          autoFocus
          error={error}
        />
      )}
      {allowRecovery ? (
        <button
          type="button"
          className="min-h-10 self-start font-medium text-action-text underline underline-offset-2 hover:text-action-text-strong pointer-coarse:min-h-11"
          onClick={() => onModeChange(mode === 'code' ? 'recoveryCode' : 'code')}
        >
          {mode === 'code' ? t('mfa.useRecovery') : t('mfa.useApp')}
        </button>
      ) : null}
    </div>
  );
}

/** Factor mode state that also forgets the previous error when the user switches inputs. */
export function useFactorMode(onSwitch?: () => void) {
  const [mode, setMode] = useState<FactorMode>('code');
  return {
    mode,
    setMode: (next: FactorMode) => {
      setMode(next);
      onSwitch?.();
    },
  };
}

/** Recovery codes as a list the user can copy; shown once after enrolment or regeneration. */
export function RecoveryCodeList({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label={t('mfa.codes.listLabel')}
        className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-panel border border-border-divider bg-canvas p-4 font-mono tabular-nums"
      >
        {codes.map((code) => (
          <li key={code} translate="no">
            {code}
          </li>
        ))}
      </ul>
      <CopyButton
        text={codes.join('\n')}
        label={copied ? t('mfa.setup.copied') : t('mfa.codes.copy')}
        onCopied={() => setCopied(true)}
      />
    </div>
  );
}

/** Copies text; when the clipboard is unavailable the codes stay on screen for manual copying. */
export function CopyButton({
  text,
  label,
  onCopied,
}: {
  text: string;
  label: string;
  onCopied: () => void;
}) {
  return (
    <Button
      variant="secondary"
      className="self-start"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(onCopied, () => undefined);
      }}
    >
      {label}
    </Button>
  );
}
