import '../../i18n/operations';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import {
  EXCEPTION_SEVERITIES,
  WEEKDAYS,
  type BusinessCalendar,
  type BusinessHours,
  type SlaPolicies,
  type Weekday,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { ErrorState } from '../../components/states';
import { Button, ErrorSummary, Notice, Panel, SkeletonRows, TextField } from '../../components/ui';
import { t, zoneLabel, type MessageKey } from '../../i18n';
import { severityLabel } from '../exceptions/api';

const errorText = (error: unknown) =>
  error instanceof ApiError ? (error.fieldErrors[0]?.message ?? error.detail) : '';

/**
 * FR-009 / FR-027 / DR-020. Everyone can read the hours the SLA clock uses; only OWNER may change
 * them (workspace.settings.manage, enforced again by the API).
 */
export function BusinessHoursSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const calendar = useQuery({
    queryKey: ['business-calendar', workspaceId],
    queryFn: () =>
      api<{ data: BusinessCalendar }>('GET', `/workspaces/${workspaceId}/business-calendar`),
  });
  // Saving or a conflict brings a new version, which remounts the form; the notice outlives it.
  const [calendarNotice, setCalendarNotice] = useState<'saved' | 'conflict' | null>(null);
  const sla = useQuery({
    queryKey: ['sla-policies', workspaceId],
    queryFn: () => api<{ data: SlaPolicies }>('GET', `/workspaces/${workspaceId}/sla-policies`),
  });
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {!canManage ? <Notice tone="info">{t('cal.readOnly')}</Notice> : null}
      {calendar.isPending ? (
        <SkeletonRows rows={6} />
      ) : calendar.isError ? (
        <ErrorState error={calendar.error} onRetry={() => void calendar.refetch()} />
      ) : (
        <CalendarForm
          key={calendar.data.data.version}
          workspaceId={workspaceId}
          calendar={calendar.data.data}
          canManage={canManage}
          notice={calendarNotice}
          onNotice={setCalendarNotice}
        />
      )}
      {sla.isPending ? (
        <SkeletonRows rows={4} />
      ) : sla.isError ? (
        <ErrorState error={sla.error} onRetry={() => void sla.refetch()} />
      ) : (
        <SlaForm workspaceId={workspaceId} policies={sla.data.data} canManage={canManage} />
      )}
    </div>
  );
}

interface Holiday {
  key: string;
  date: string;
  name: string;
}

function CalendarForm({
  workspaceId,
  calendar,
  canManage,
  notice,
  onNotice,
}: {
  workspaceId: string;
  calendar: BusinessCalendar;
  canManage: boolean;
  notice: 'saved' | 'conflict' | null;
  onNotice: (notice: 'saved' | 'conflict' | null) => void;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const [hours, setHours] = useState<BusinessHours>(calendar.hours);
  const [holidays, setHolidays] = useState<Holiday[]>(() =>
    calendar.holidays.map((h) => ({ key: crypto.randomUUID(), ...h })),
  );
  const [stuck, setStuck] = useState(String(calendar.stuckAfterBusinessDays));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: BusinessCalendar }>('PUT', `/workspaces/${workspaceId}/business-calendar`, {
        body,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['business-calendar', workspaceId], res);
      void queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
      onNotice('saved');
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        onNotice('conflict');
        void queryClient.invalidateQueries({ queryKey: ['business-calendar', workspaceId] });
      }
    },
  });

  const setDay = (day: Weekday, patch: Partial<{ open: string; close: string }> | null) =>
    setHours((current) => ({
      ...current,
      [day]: patch === null ? null : { open: '10:00', close: '18:00', ...current[day], ...patch },
    }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onNotice(null);
    const e: Record<string, string> = {};
    for (const day of WEEKDAYS) {
      const h = hours[day];
      if (h && !(h.open < h.close)) e[day] = t('cal.closeAfterOpen');
    }
    if (WEEKDAYS.every((day) => hours[day] === null)) e.days = t('cal.oneOpenDay');
    holidays.forEach((h) => {
      if (!h.date) e[`${h.key}:date`] = t('exc.form.required');
      if (!h.name.trim()) e[`${h.key}:name`] = t('exc.form.required');
    });
    const stuckDays = Number(stuck);
    if (!Number.isInteger(stuckDays) || stuckDays < 1 || stuckDays > 30)
      e.stuck = t('cal.stuckRange');
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    save.mutate({
      hours,
      holidays: holidays.map((h) => ({ date: h.date, name: h.name.trim() })),
      stuckAfterBusinessDays: stuckDays,
      expectedVersion: calendar.version,
    });
  };

  const conflict = save.error instanceof ApiError && save.error.code === 'VERSION_CONFLICT';
  const disabled = !canManage || save.isPending;

  return (
    <Panel title={t('cal.title')} titleId={titleId}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-text-muted">{t('cal.intro', { zone: zoneLabel(calendar.timeZone) })}</p>
        {calendar.isDefault ? (
          <p className="text-helper text-text-muted">{t('cal.defaults')}</p>
        ) : null}
        {notice === 'saved' ? (
          <Notice tone="success" live="polite">
            {t('cal.saved')}
          </Notice>
        ) : null}
        {notice === 'conflict' ? (
          <Notice tone="warning" live="assertive">
            {t('cal.conflict')}
          </Notice>
        ) : save.isError && !conflict ? (
          <ErrorSummary
            messages={[errorText(save.error)]}
            requestId={save.error instanceof ApiError ? save.error.requestId : undefined}
          />
        ) : null}
        {errors.days ? (
          <Notice tone="danger" live="assertive">
            {errors.days}
          </Notice>
        ) : null}

        <fieldset className="flex flex-col gap-2" disabled={disabled}>
          <legend className="sr-only">{t('cal.title')}</legend>
          {WEEKDAYS.map((day) => {
            const h = hours[day];
            const dayName = t(`cal.day.${day}` as MessageKey);
            return (
              <div
                key={day}
                className="grid grid-cols-1 items-end gap-2 border-b border-border-divider pb-2 sm:grid-cols-[12rem_1fr_1fr]"
              >
                <label className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={h !== null}
                    onChange={(e) => setDay(day, e.target.checked ? {} : null)}
                  />
                  {t('cal.openDay', { day: dayName })}
                </label>
                {h ? (
                  <>
                    <TextField
                      label={t('cal.opens', { day: dayName })}
                      type="time"
                      value={h.open}
                      error={errors[day]}
                      onChange={(e) => setDay(day, { open: e.target.value })}
                    />
                    <TextField
                      label={t('cal.closes', { day: dayName })}
                      type="time"
                      value={h.close}
                      onChange={(e) => setDay(day, { close: e.target.value })}
                    />
                  </>
                ) : (
                  <p className="text-text-muted sm:col-span-2">{t('cal.closed')}</p>
                )}
              </div>
            );
          })}
        </fieldset>

        <fieldset className="flex flex-col gap-2" disabled={disabled}>
          <legend className="text-label font-semibold">{t('cal.holidays')}</legend>
          <p className="text-helper text-text-muted">{t('cal.holidaysHelp')}</p>
          {holidays.length === 0 ? <p className="text-text-muted">{t('cal.noHolidays')}</p> : null}
          <ul className="flex flex-col gap-2">
            {holidays.map((h) => (
              <li
                key={h.key}
                className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[12rem_1fr_auto]"
              >
                <TextField
                  label={t('cal.holidayDate')}
                  type="date"
                  value={h.date}
                  error={errors[`${h.key}:date`]}
                  onChange={(e) =>
                    setHolidays((list) =>
                      list.map((x) => (x.key === h.key ? { ...x, date: e.target.value } : x)),
                    )
                  }
                />
                <TextField
                  label={t('cal.holidayName')}
                  maxLength={80}
                  value={h.name}
                  error={errors[`${h.key}:name`]}
                  onChange={(e) =>
                    setHolidays((list) =>
                      list.map((x) => (x.key === h.key ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
                {canManage ? (
                  <Button
                    variant="ghost"
                    aria-label={t('cal.removeHoliday', { name: h.name || h.date || '—' })}
                    onClick={() => setHolidays((list) => list.filter((x) => x.key !== h.key))}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {canManage ? (
            <div>
              <Button
                variant="secondary"
                disabled={holidays.length >= 200}
                onClick={() =>
                  setHolidays((list) => [...list, { key: crypto.randomUUID(), date: '', name: '' }])
                }
              >
                <Plus aria-hidden="true" className="size-4" />
                {t('cal.addHoliday')}
              </Button>
            </div>
          ) : null}
        </fieldset>

        <fieldset disabled={disabled} className="max-w-xs">
          <legend className="sr-only">{t('cal.stuck')}</legend>
          <TextField
            label={t('cal.stuck')}
            type="number"
            inputMode="numeric"
            min={1}
            max={30}
            value={stuck}
            error={errors.stuck}
            onChange={(e) => setStuck(e.target.value)}
          />
        </fieldset>

        {canManage ? (
          <div>
            <Button type="submit" pending={save.isPending} pendingLabel={t('common.saving')}>
              {t('cal.save')}
            </Button>
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

function SlaForm({
  workspaceId,
  policies,
  canManage,
}: {
  workspaceId: string;
  policies: SlaPolicies;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const [hours, setHours] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(policies.hours).map(([k, v]) => [k, String(v)])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: { hours: Record<string, number> }) =>
      api<{ data: SlaPolicies }>('PUT', `/workspaces/${workspaceId}/sla-policies`, { body }),
    onSuccess: (res) => {
      queryClient.setQueryData(['sla-policies', workspaceId], res);
      void queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const out: Record<string, number> = {};
    for (const severity of EXCEPTION_SEVERITIES) {
      const n = Number(hours[severity]);
      if (!Number.isInteger(n) || n < 1 || n > 1000) e[severity] = t('sla.range');
      out[severity] = n;
    }
    setErrors(e);
    if (Object.keys(e).length === 0) save.mutate({ hours: out });
  };
  return (
    <Panel title={t('sla.title')} titleId={titleId}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <p className="text-text-muted">{t('sla.intro')}</p>
        {policies.isDefault ? (
          <p className="text-helper text-text-muted">{t('sla.defaults')}</p>
        ) : null}
        {save.isSuccess ? (
          <Notice tone="success" live="polite">
            {t('sla.saved')}
          </Notice>
        ) : null}
        {save.isError ? (
          <ErrorSummary
            messages={[errorText(save.error)]}
            requestId={save.error instanceof ApiError ? save.error.requestId : undefined}
          />
        ) : null}
        <fieldset
          disabled={!canManage || save.isPending}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <legend className="sr-only">{t('sla.title')}</legend>
          {EXCEPTION_SEVERITIES.map((severity) => (
            <TextField
              key={severity}
              label={t('sla.hours', { severity: severityLabel(severity) })}
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              value={hours[severity] ?? ''}
              error={errors[severity]}
              onChange={(e) => {
                save.reset();
                setHours({ ...hours, [severity]: e.target.value });
              }}
            />
          ))}
        </fieldset>
        {canManage ? (
          <div>
            <Button type="submit" pending={save.isPending} pendingLabel={t('common.saving')}>
              {t('sla.save')}
            </Button>
          </div>
        ) : null}
      </form>
    </Panel>
  );
}
