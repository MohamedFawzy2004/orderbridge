import { NavLink } from 'react-router';
import { t } from '../../i18n';
import { useWorkspace } from '../../layout/workspace';

const ITEMS = [
  { key: 'statements', to: '', label: 'cod.sub.statements' },
  { key: 'adjustments', to: 'adjustments', label: 'cod.sub.adjustments' },
  { key: 'fees', to: 'fees', label: 'cod.sub.fees' },
] as const;

/** Sections of the COD workspace (SCR-13 statements, SCR-15 adjustments, fee agreements). */
export function CodSubNav({ current }: { current: (typeof ITEMS)[number]['key'] }) {
  const { id: workspaceId } = useWorkspace();
  return (
    <nav aria-label={t('cod.sub.label')} className="mb-4 flex flex-wrap gap-2">
      {ITEMS.map((item) => (
        <NavLink
          key={item.key}
          to={`/w/${workspaceId}/cod${item.to ? `/${item.to}` : ''}`}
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
