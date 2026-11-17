import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../../api/client';
import '../../auth/mfa-shared';
import { Button, ErrorSummary, Notice } from '../../components/ui';
import { t } from '../../i18n';
import type { Workspace } from '../../layout/workspace';

/**
 * SCR-20 Workspace tab (OWNER): require two-step verification for OWNER and FINANCE (FR-010,
 * SEC-032). Changing it always asks for a code (step-up `always`), handled by the shell's step-up
 * dialog; an owner without an authenticator app is told to set one up first.
 */
export function MfaPolicySetting({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient();
  const [requireMfa, setRequireMfa] = useState(workspace.requireMfa);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (next: boolean) =>
      api<{ data: Workspace }>('PATCH', `/workspaces/${workspace.id}/settings`, {
        body: { requireMfa: next, expectedVersion: workspace.version },
      }),
    onSuccess: (res) => {
      setSaved(true);
      queryClient.setQueryData(['workspace', workspace.id], res);
    },
  });
  const error = save.error;
  const conflict = error instanceof ApiError && error.code === 'VERSION_CONFLICT';
  const message =
    error instanceof ApiError
      ? conflict
        ? t('state.conflict')
        : error.detail
      : error
        ? t('state.error.title')
        : undefined;
  const unchanged = requireMfa === workspace.requireMfa;

  return (
    <section aria-labelledby="mfa-policy-title" className="mt-8 flex max-w-lg flex-col gap-3">
      <h2 id="mfa-policy-title" className="text-section-title font-semibold">
        {t('mfa.policy.title')}
      </h2>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          setSaved(false);
          save.mutate(requireMfa);
        }}
      >
        {saved ? (
          <Notice tone="success" live="polite">
            {t('mfa.policy.saved')}
          </Notice>
        ) : null}
        <ErrorSummary messages={message ? [message] : []} />
        <div className="flex items-start gap-3">
          <input
            id="require-mfa"
            type="checkbox"
            className="mt-1 size-5 shrink-0 accent-action"
            checked={requireMfa}
            aria-describedby="require-mfa-help"
            onChange={(event) => {
              setSaved(false);
              setRequireMfa(event.currentTarget.checked);
            }}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="require-mfa" className="font-medium">
              {t('mfa.policy.label')}
            </label>
            <p id="require-mfa-help" className="text-helper text-text-muted">
              {t('mfa.policy.help')}
            </p>
          </div>
        </div>
        <div>
          <Button
            type="submit"
            disabled={unchanged}
            pending={save.isPending}
            pendingLabel={t('common.saving')}
          >
            {t('mfa.policy.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}
