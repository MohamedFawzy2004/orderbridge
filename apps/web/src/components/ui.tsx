import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  type LucideIcon,
} from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { t } from '../i18n';

/* ---------- Button ---------- */

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-action text-white hover:bg-action-strong border border-transparent',
  secondary: 'bg-surface text-text border border-border-control hover:bg-surface-subtle',
  danger: 'bg-danger-solid text-white hover:bg-danger border border-transparent',
  ghost: 'bg-transparent text-text hover:bg-surface-subtle border border-transparent',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** While true the button is disabled and shows `pendingLabel` (server-confirmed success only). */
  pending?: boolean;
  pendingLabel?: string;
  size?: 'md' | 'lg';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    pending = false,
    pendingLabel,
    size = 'md',
    className = '',
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  const sizing =
    size === 'lg' ? 'min-h-11 px-4 text-base' : 'min-h-9 pointer-coarse:min-h-11 px-3 text-sm';
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-control font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${sizing} ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
});

/* ---------- Form fields ---------- */

interface FieldShellProps {
  id: string;
  label: string;
  help?: string | undefined;
  error?: string | undefined;
  children: (describedBy: string | undefined) => ReactNode;
}

function FieldShell({ id, label, help, error, children }: FieldShellProps) {
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, helpId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label font-medium text-text">
        {label}
      </label>
      {children(describedBy)}
      {error ? (
        <p id={errorId} className="flex items-start gap-1 text-helper text-danger">
          <AlertOctagon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
      {help ? (
        <p id={helpId} className="text-helper text-text-muted">
          {help}
        </p>
      ) : null}
    </div>
  );
}

const CONTROL =
  'min-h-11 w-full rounded-control border bg-surface px-3 text-base text-text placeholder:text-text-subtle aria-[invalid=true]:border-danger';

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  help?: string | undefined;
  error?: string | undefined;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, help, error, id, className = '', ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} help={help} error={error}>
      {(describedBy) => (
        <input
          ref={ref}
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`${CONTROL} border-border-control ${className}`}
          {...rest}
        />
      )}
    </FieldShell>
  );
});

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  help?: string | undefined;
  error?: string | undefined;
  options: { value: string; label: string }[];
}

export function SelectField({
  label,
  help,
  error,
  id,
  options,
  className = '',
  ...rest
}: SelectFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} help={help} error={error}>
      {(describedBy) => (
        <select
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`${CONTROL} border-border-control ${className}`}
          {...rest}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </FieldShell>
  );
}

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  help?: string | undefined;
  error?: string | undefined;
}

/** Multi-line plain text (notes, reasons). Rendered back as text, never as HTML. */
export function TextAreaField({
  label,
  help,
  error,
  id,
  className = '',
  ...rest
}: TextAreaFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} help={help} error={error}>
      {(describedBy) => (
        <textarea
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`${CONTROL} border-border-control py-2 ${className}`}
          rows={3}
          {...rest}
        />
      )}
    </FieldShell>
  );
}

/* ---------- Error summary (focus moves here on failed submit; SCR-01) ---------- */

export function ErrorSummary({
  messages,
  requestId,
}: {
  messages: string[];
  requestId?: string | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const key = messages.join('|');
  useEffect(() => {
    if (key) ref.current?.focus();
  }, [key]);
  if (messages.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="rounded-panel border border-danger bg-danger-bg p-3 text-danger"
    >
      <p className="flex items-center gap-2 font-semibold">
        <AlertOctagon aria-hidden="true" className="size-4 shrink-0" />
        {t('common.errorSummary')}
      </p>
      <ul className="mt-1 list-disc ps-6">
        {messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      {requestId ? <RequestId id={requestId} /> : null}
    </div>
  );
}

export function RequestId({ id }: { id: string }) {
  return (
    <p className="mt-2 text-helper text-text-muted">
      {t('common.requestId')}: <bdi className="font-mono">{id}</bdi>
    </p>
  );
}

/* ---------- Notices ---------- */

type Tone = 'danger' | 'warning' | 'success' | 'info';
const TONES: Record<Tone, { box: string; icon: LucideIcon; iconClass: string }> = {
  danger: {
    box: 'border-danger bg-danger-bg text-danger',
    icon: AlertOctagon,
    iconClass: 'text-danger',
  },
  warning: {
    box: 'border-warning-icon bg-warning-bg text-warning',
    icon: AlertTriangle,
    iconClass: 'text-warning-icon',
  },
  success: {
    box: 'border-success-icon bg-success-bg text-success',
    icon: CheckCircle2,
    iconClass: 'text-success-icon',
  },
  info: { box: 'border-info bg-info-bg text-info', icon: Clock, iconClass: 'text-info' },
};

export function Notice({
  tone,
  children,
  live,
}: {
  tone: Tone;
  children: ReactNode;
  live?: 'polite' | 'assertive';
}) {
  const { box, icon: Icon, iconClass } = TONES[tone];
  return (
    <div
      role={live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined}
      className={`flex items-start gap-2 rounded-panel border p-3 ${box}`}
    >
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${iconClass}`} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/* ---------- Status badge: icon + text + colour, never colour alone (DESIGN_SYSTEM §2.2) ---------- */

type Meaning = 'critical' | 'attention' | 'progress' | 'done' | 'inactive';
const BADGES: Record<Meaning, { cls: string; icon: LucideIcon }> = {
  critical: { cls: 'bg-danger-bg text-danger', icon: AlertOctagon },
  attention: { cls: 'bg-warning-bg text-warning', icon: AlertTriangle },
  progress: { cls: 'bg-info-bg text-info', icon: Clock },
  done: { cls: 'bg-success-bg text-success', icon: CheckCircle2 },
  inactive: { cls: 'bg-surface-subtle text-text-muted', icon: Circle },
};

export function StatusBadge({ meaning, label }: { meaning: Meaning; label: string }) {
  const { cls, icon: Icon } = BADGES[meaning];
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-label font-medium ${cls}`}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

/* ---------- Page scaffolding ---------- */

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** Short context line above the title (module or record type), DESIGN_SYSTEM §9. */
  eyebrow?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-helper font-semibold uppercase tracking-[0.08em] text-ops">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="text-page-title font-semibold tracking-tight text-text">{title}</h1>
        {description ? <div className="mt-1 max-w-prose text-text-muted">{description}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  children,
  actions,
  titleId,
  subtitle,
  flush = false,
}: {
  title?: string;
  titleId?: string;
  children: ReactNode;
  actions?: ReactNode;
  /** One line under the title saying what the panel counts or shows. */
  subtitle?: ReactNode;
  /** No inner padding (tables and lists that run edge to edge). */
  flush?: boolean;
}) {
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className="min-w-0 rounded-panel border border-border-divider bg-surface shadow-panel"
    >
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-section-title font-semibold tracking-tight">
              {title}
            </h2>
            {subtitle ? <p className="text-helper text-text-muted">{subtitle}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-text-muted">{children}</p>;
}

export function SkeletonRows({ rows = 4, label }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label ?? t('app.loading')} className="flex flex-col gap-3 py-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-5 w-full" />
      ))}
    </div>
  );
}
