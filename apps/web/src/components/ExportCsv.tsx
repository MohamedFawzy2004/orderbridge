import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Download } from 'lucide-react';
import { useState } from 'react';
import { canReach, type Role } from '@orderbridge/contracts';
import { parseProblem, requestStepUp } from '../api/client';
import { registerMessages, t } from '../i18n';
import { enExport } from '../i18n/en-export';
import { Button } from './ui';

registerMessages(enExport);

type State =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'done'; file: string }
  | { kind: 'error'; message: string };

/** `export.create` is COD statements only for FINANCE (docs/02 §5): list exports are OWNER and OPS. */
export function mayExportLists(role: Role): boolean {
  return canReach(role, 'export.create') && role !== 'FINANCE';
}

/** `attachment; filename="orders-2026-11-18.csv"` or unquoted → `orders-2026-11-18.csv`. */
export function fileNameOf(disposition: string | null, fallback: string): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition ?? '');
  return match?.[1]?.trim() || fallback;
}

/**
 * FR-052 (M7 D-6): downloads the list as CSV with the screen's current filters. The file is fetched
 * first, so a refusal (too many rows, rate limit, permission) shows here instead of downloading an
 * error page. `contactOption` adds the audited opt-in for full contact details (orders only, roles
 * that may reveal); the server checks the role again.
 */
export function ExportCsv({
  path,
  query,
  fallbackName,
  contactOption = false,
}: {
  /** API path without `/api/v1`, for example `/workspaces/{id}/orders/export`. */
  path: string;
  query: URLSearchParams;
  fallbackName: string;
  contactOption?: boolean;
}) {
  const [state, setState] = useState<State>({ kind: 'idle' });

  async function run(includeContact: boolean, afterStepUp = false) {
    setState({ kind: 'pending' });
    const params = new URLSearchParams(query);
    if (includeContact) params.set('includeContact', 'true');
    const search = params.toString();
    let res: Response;
    try {
      res = await fetch(`/api/v1${path}${search ? `?${search}` : ''}`, {
        credentials: 'same-origin',
      });
    } catch {
      setState({ kind: 'error', message: t('export.offline') });
      return;
    }
    if (!res.ok) {
      const problem = await parseProblem(res);
      // The full-contact export is under step-up (M7 D-2): ask for the code once, then retry.
      if (problem.code === 'MFA_REQUIRED' && !afterStepUp && (await requestStepUp(problem))) {
        await run(includeContact, true);
        return;
      }
      setState({ kind: 'error', message: problem.detail });
      return;
    }
    const file = fileNameOf(res.headers.get('content-disposition'), fallbackName);
    const href = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = href;
    link.download = file;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 0);
    setState({ kind: 'done', file });
  }

  const pending = state.kind === 'pending';
  const icon = <Download aria-hidden="true" className="size-4" />;
  const itemClass =
    'grid min-h-11 cursor-default gap-0.5 rounded-control px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-subtle';

  // The menu is non-modal: a modal Radix menu sets aria-hidden on the page while its
  // focusable controls stay there (axe aria-hidden-focus); two items need no page lock.
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      {contactOption ? (
        <Menu.Root modal={false}>
          <Menu.Trigger asChild>
            <Button
              variant="secondary"
              pending={pending}
              pendingLabel={t('export.pending')}
              title={t('export.scope')}
            >
              {icon}
              {t('export.csv')}
              <ChevronDown aria-hidden="true" className="size-4" />
            </Button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="end"
              className="z-30 w-72 max-w-[calc(100vw-2rem)] rounded-panel border border-border-divider bg-surface p-1 shadow-lg"
            >
              <Menu.Item className={itemClass} onSelect={() => void run(false)}>
                <span className="font-medium">{t('export.masked')}</span>
                <span className="text-xs text-text-muted">{t('export.maskedHint')}</span>
              </Menu.Item>
              <Menu.Item className={itemClass} onSelect={() => void run(true)}>
                <span className="font-medium">{t('export.withContact')}</span>
                <span className="text-xs text-text-muted">{t('export.withContactHint')}</span>
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      ) : (
        <Button
          variant="secondary"
          pending={pending}
          pendingLabel={t('export.pending')}
          title={t('export.scope')}
          onClick={() => void run(false)}
        >
          {icon}
          {t('export.csv')}
        </Button>
      )}
      <p role="status" aria-live="polite" className="max-w-xs text-xs text-text-muted empty:hidden">
        {state.kind === 'done' ? t('export.done', { file: state.file }) : ''}
      </p>
      {state.kind === 'error' ? (
        <p role="alert" className="max-w-xs text-xs text-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
