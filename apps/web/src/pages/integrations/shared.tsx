import { Check, Copy } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { Button } from '../../components/ui';
import { formatDateTime, formatRelative, t, type MessageKey } from '../../i18n';
import { useWorkspace } from '../../layout/workspace';

const ITEMS = [
  { key: 'stores', to: '', label: 'int.sub.stores' },
  { key: 'jobs', to: 'jobs', label: 'int.sub.jobs' },
] as const satisfies readonly { key: string; to: string; label: MessageKey }[];

/** Sections of the integrations area (SCR-17 stores, SCR-18 failed jobs). */
export function IntegrationsSubNav({ current }: { current: (typeof ITEMS)[number]['key'] }) {
  const { id: workspaceId } = useWorkspace();
  return (
    <nav aria-label={t('int.sub.label')} className="mb-4 flex flex-wrap gap-2">
      {ITEMS.map((item) => (
        <NavLink
          key={item.key}
          to={`/w/${workspaceId}/integrations${item.to ? `/${item.to}` : ''}`}
          end
          aria-current={item.key === current ? 'page' : undefined}
          className={`inline-flex min-h-9 items-center rounded-full border px-3 text-sm font-medium pointer-coarse:min-h-11 ${item.key === current ? 'border-action bg-action-bg text-action-text-strong' : 'border-border-control bg-surface text-text-muted hover:bg-surface-subtle hover:text-text'}`}
        >
          {t(item.label)}
        </NavLink>
      ))}
    </nav>
  );
}

/** A read-only value with a copy button; the result is announced politely. */
export function CopyValue({ label, value, help }: { label: string; value: string; help?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <span className="text-label font-medium text-text">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-control border border-border-divider bg-surface-subtle px-2 py-2 font-mono text-sm">
          {value}
        </code>
        <Button
          variant="secondary"
          onClick={() => void copy()}
          aria-label={`${t('int.copy')}: ${label}`}
        >
          {state === 'copied' ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <Copy aria-hidden="true" className="size-4" />
          )}
          {state === 'copied' ? t('int.copied') : t('int.copy')}
        </Button>
      </div>
      <p role="status" className="text-helper text-text-muted">
        {state === 'failed' ? t('int.copyFailed') : (help ?? '')}
      </p>
    </div>
  );
}

/** One fact in a definition list: label above, value below. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-helper text-text-muted">{label}</dt>
      <dd className="mt-0.5 font-medium text-text">{children}</dd>
    </div>
  );
}

/** A timestamp as "5 minutes ago"; the full workspace-time value is in the title and for screen readers. */
export function When({ iso, timezone }: { iso: string | null; timezone: string }) {
  if (!iso) return <span className="text-text-muted">{t('int.never')}</span>;
  return (
    <time dateTime={iso} title={formatDateTime(iso, timezone)}>
      {formatRelative(iso)}
      <span className="sr-only"> ({formatDateTime(iso, timezone)})</span>
    </time>
  );
}
