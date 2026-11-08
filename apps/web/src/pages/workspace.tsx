import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Construction, MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import {
  AUDIT_ACTIONS,
  ROLES,
  type AuditEvent,
  type Role,
  type SessionSummary,
} from '@orderbridge/contracts';
import { ApiError, api, fieldErrorsByName } from '../api/client';
import { useIdempotencyKey } from '../api/idempotency';
import { useSession } from '../auth/session';
import { ConfirmDialog, FormDialog } from '../components/ConfirmDialog';
import { ErrorState } from '../components/states';
import {
  Button,
  EmptyState,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../components/ui';
import { formatDateTime, formatRelative, t, zoneLabel, type MessageKey } from '../i18n';
import type { WorkspaceOutletContext } from '../layout/AppShell';

interface Workspace {
  id: string;
  name: string;
  timezone: string;
  version: number;
  myRole: Role;
}
interface Member {
  membershipId: string;
  userId: string;
  displayName: string;
  email?: string;
  role: Role;
  version: number;
  joinedAt: string;
}
interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
}

function useWorkspace() {
  const { membership } = useOutletContext<WorkspaceOutletContext>();
  const id = membership.workspaceId;
  const query = useQuery({
    queryKey: ['workspace', id],
    queryFn: () => api<{ data: Workspace }>('GET', `/workspaces/${id}`),
  });
  return { id, membership, query, timezone: query.data?.data.timezone ?? 'Africa/Cairo' };
}

function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · ${t('app.name')}`;
  }, [title]);
}

const roleOptions = ROLES.map((r) => ({
  value: r,
  label: `${t(`role.${r}`)} — ${t(`role.${r}.help`)}`,
}));

/* ---------- Planned module placeholder (honest: nothing is live) ---------- */

export function PlannedPage({ label }: { label: MessageKey }) {
  useTitle(t(label));
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-3 py-16 text-center">
      <Construction aria-hidden="true" className="size-8 text-text-muted" />
      <h1 className="text-page-title font-semibold">{t('planned.title', { area: t(label) })}</h1>
      <p className="text-text-muted">{t('planned.body')}</p>
    </div>
  );
}

/* ---------- SCR-19 Team and roles ---------- */

export function TeamPage() {
  useTitle(t('team.title'));
  const { id } = useWorkspace();
  const { session } = useSession();
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: ['members', id],
    queryFn: () => api<{ data: Member[] }>('GET', `/workspaces/${id}/members`),
  });
  const invitations = useQuery({
    queryKey: ['invitations', id],
    queryFn: () => api<{ data: Invitation[] }>('GET', `/workspaces/${id}/invitations`),
  });
  const [announcement, setAnnouncement] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roleTarget, setRoleTarget] = useState<Member | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null);
  const inviteKey = useIdempotencyKey();
  const membersTitle = useId();
  const invitesTitle = useId();

  const refreshTeam = () => {
    void queryClient.invalidateQueries({ queryKey: ['members', id] });
    void queryClient.invalidateQueries({ queryKey: ['invitations', id] });
  };

  const invite = useMutation({
    mutationFn: (input: { email: string; role: Role }) =>
      api<{ data: Invitation }>('POST', `/workspaces/${id}/invitations`, {
        body: input,
        idempotencyKey: inviteKey.keyFor(input),
      }),
    onSuccess: (res) => {
      setAnnouncement(t('team.inviteSent', { email: res.data.email }));
      setInviteOpen(false);
      inviteKey.reset();
      refreshTeam();
    },
  });
  const changeRole = useMutation({
    mutationFn: (input: { member: Member; role: Role }) =>
      api<{ data: Member }>('PATCH', `/workspaces/${id}/members/${input.member.membershipId}`, {
        body: { role: input.role, expectedVersion: input.member.version },
      }),
    onSuccess: (res) => {
      setAnnouncement(
        t('team.roleChanged', { name: res.data.displayName, role: t(`role.${res.data.role}`) }),
      );
      setRoleTarget(null);
      refreshTeam();
      void queryClient.invalidateQueries({ queryKey: ['session'] });
    },
  });
  const remove = useMutation({
    mutationFn: (member: Member) =>
      api('DELETE', `/workspaces/${id}/members/${member.membershipId}`),
    onSuccess: (_res, member) => {
      setAnnouncement(t('team.removed', { name: member.displayName }));
      setRemoveTarget(null);
      refreshTeam();
    },
  });
  const revoke = useMutation({
    mutationFn: (invitation: Invitation) =>
      api('DELETE', `/workspaces/${id}/invitations/${invitation.id}`),
    onSuccess: () => {
      setAnnouncement(t('team.revoked'));
      refreshTeam();
    },
  });

  const problemText = (error: unknown) =>
    error instanceof ApiError
      ? error.code === 'LAST_OWNER'
        ? t('team.lastOwner')
        : error.status === 409 && error.code === 'VERSION_CONFLICT'
          ? t('state.conflict')
          : error.detail
      : '';

  /** Row actions, shared by the phone list and the desktop table. */
  const memberActions = (member: Member) => (
    <Menu.Root>
      <Menu.Trigger
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-control hover:bg-surface-subtle md:size-9"
        aria-label={t('team.actionsFor', { name: member.displayName })}
      >
        <MoreHorizontal aria-hidden="true" className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-48 rounded-panel border border-border-divider bg-surface p-1 shadow-lg"
        >
          <Menu.Item
            onSelect={() => {
              changeRole.reset();
              setRoleTarget(member);
            }}
            className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center rounded-control px-2 outline-none data-[highlighted]:bg-surface-subtle"
          >
            {t('team.changeRole')}
          </Menu.Item>
          <Menu.Item
            onSelect={() => {
              remove.reset();
              setRemoveTarget(member);
            }}
            className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center rounded-control px-2 text-danger outline-none data-[highlighted]:bg-danger-bg"
          >
            {t('team.remove')}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );

  if (members.isError)
    return <ErrorState error={members.error} onRetry={() => void members.refetch()} />;

  return (
    <>
      <PageHeader
        title={t('team.title')}
        actions={<Button onClick={() => setInviteOpen(true)}>{t('team.invite')}</Button>}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="flex flex-col gap-6">
        <Panel title={t('team.members')} titleId={membersTitle}>
          {members.isPending ? (
            <SkeletonRows />
          ) : (
            <>
              {/* Below md: one row per member with every field and the actions visible (docs/04 §8,
                  CLAUDE.md §9: no desktop grid pushed off-screen on phones). */}
              <ul
                aria-labelledby={membersTitle}
                className="divide-y divide-border-divider md:hidden"
              >
                {members.data.data.map((m) => (
                  <li key={m.membershipId} className="flex items-start gap-2 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {m.displayName}
                        {m.userId === session?.user.id ? (
                          <span className="ms-1 text-text-muted">({t('common.you')})</span>
                        ) : null}
                      </p>
                      <p className="truncate text-helper text-text-muted">
                        <bdi>{m.email}</bdi>
                      </p>
                      <p className="text-helper text-text-muted">
                        {t(`role.${m.role}`)} · {t('team.col.joined')} {formatDateTime(m.joinedAt)}
                      </p>
                    </div>
                    {memberActions(m)}
                  </li>
                ))}
              </ul>
              <div
                role="region"
                aria-labelledby={membersTitle}
                tabIndex={0}
                className="-mx-4 hidden overflow-x-auto px-4 md:block"
              >
                <table className="w-full min-w-[36rem] text-start">
                  <thead className="text-label text-text-muted">
                    <tr className="border-b border-border-divider">
                      <th scope="col" className="py-2 pe-3 text-start font-medium">
                        {t('team.col.name')}
                      </th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">
                        {t('team.col.email')}
                      </th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">
                        {t('team.col.role')}
                      </th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">
                        {t('team.col.joined')}
                      </th>
                      <th scope="col" className="py-2 text-end font-medium">
                        {t('team.col.actions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.data.data.map((m) => (
                      <tr
                        key={m.membershipId}
                        className="h-11 border-b border-border-divider last:border-0"
                      >
                        <td className="pe-3 font-medium">
                          {m.displayName}
                          {m.userId === session?.user.id ? (
                            <span className="ms-1 text-text-muted">({t('common.you')})</span>
                          ) : null}
                        </td>
                        <td className="pe-3 text-text-muted">
                          <bdi>{m.email}</bdi>
                        </td>
                        <td className="pe-3">{t(`role.${m.role}`)}</td>
                        <td className="pe-3 text-text-muted">{formatDateTime(m.joinedAt)}</td>
                        <td className="text-end">{memberActions(m)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Panel>

        <Panel title={t('team.invitations')} titleId={invitesTitle}>
          {invitations.isPending ? (
            <SkeletonRows rows={2} />
          ) : invitations.isError ? (
            <ErrorState error={invitations.error} onRetry={() => void invitations.refetch()} />
          ) : invitations.data.data.length === 0 ? (
            <EmptyState>{t('team.noInvitations')}</EmptyState>
          ) : (
            <ul className="divide-y divide-border-divider">
              {invitations.data.data.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      <bdi>{inv.email}</bdi>
                    </p>
                    <p className="text-helper text-text-muted">
                      {t(`role.${inv.role}`)} · {t('team.col.expires')}{' '}
                      {formatDateTime(inv.expiresAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge meaning="progress" label={t('team.pending')} />
                    <Button
                      variant="secondary"
                      aria-label={t('team.revokeLabel', { email: inv.email })}
                      pending={revoke.isPending && revoke.variables?.id === inv.id}
                      pendingLabel={t('common.saving')}
                      onClick={() => revoke.mutate(inv)}
                    >
                      {t('team.revoke')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {revoke.error ? (
            <div className="mt-3">
              <Notice tone="danger" live="assertive">
                {problemText(revoke.error)}
              </Notice>
            </div>
          ) : null}
        </Panel>
      </div>

      <FormDialog
        open={inviteOpen}
        onOpenChange={(o) => {
          setInviteOpen(o);
          if (!o) invite.reset();
        }}
        title={t('team.inviteTitle')}
        description={t('team.inviteHelp')}
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            invite.mutate({
              email: String(f.get('email') ?? ''),
              role: String(f.get('role') ?? 'VIEWER') as Role,
            });
          }}
        >
          <ErrorSummary
            messages={
              invite.error
                ? fieldErrorsByName(invite.error).email
                  ? [fieldErrorsByName(invite.error).email ?? '']
                  : [problemText(invite.error)]
                : []
            }
          />
          <TextField
            label={t('team.inviteEmail')}
            name="email"
            type="email"
            required
            autoComplete="off"
            error={fieldErrorsByName(invite.error).email}
          />
          <SelectField
            label={t('team.inviteRole')}
            name="role"
            defaultValue="VIEWER"
            options={roleOptions}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setInviteOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" pending={invite.isPending} pendingLabel={t('common.saving')}>
              {t('team.inviteSend')}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={roleTarget !== null}
        onOpenChange={(o) => !o && setRoleTarget(null)}
        title={roleTarget ? t('team.changeRoleTitle', { name: roleTarget.displayName }) : ''}
      >
        {roleTarget ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              changeRole.mutate({
                member: roleTarget,
                role: String(new FormData(e.currentTarget).get('role')) as Role,
              });
            }}
          >
            <ErrorSummary messages={changeRole.error ? [problemText(changeRole.error)] : []} />
            <SelectField
              label={t('team.inviteRole')}
              name="role"
              defaultValue={roleTarget.role}
              options={roleOptions}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setRoleTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                pending={changeRole.isPending}
                pendingLabel={t('common.saving')}
              >
                {t('team.changeRoleSave')}
              </Button>
            </div>
          </form>
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title={removeTarget ? t('team.removeTitle', { name: removeTarget.displayName }) : ''}
        confirmLabel={t('team.removeConfirm')}
        pending={remove.isPending}
        onConfirm={() => removeTarget && remove.mutate(removeTarget)}
      >
        <p>{removeTarget ? t('team.removeBody', { name: removeTarget.displayName }) : ''}</p>
        {remove.error ? (
          <div className="mt-3">
            <Notice tone="danger" live="assertive">
              {problemText(remove.error)}
            </Notice>
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

/* ---------- SCR-20 Settings: Workspace tab (OWNER) + My account (everyone) ---------- */

function WorkspaceSettings({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (input: { name: string; timezone: string }) =>
      api<{ data: Workspace }>('PATCH', `/workspaces/${workspace.id}/settings`, {
        body: { ...input, expectedVersion: workspace.version },
      }),
    onSuccess: (res) => {
      setSaved(true);
      queryClient.setQueryData(['workspace', workspace.id], res);
      void queryClient.invalidateQueries({ queryKey: ['session'] });
    },
  });
  const fields = fieldErrorsByName(save.error);
  const conflict = save.error instanceof ApiError && save.error.code === 'VERSION_CONFLICT';
  const zones =
    typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('timeZone')
      : [workspace.timezone];
  return (
    <form
      noValidate
      className="flex max-w-lg flex-col gap-4"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setSaved(false);
        const f = new FormData(e.currentTarget);
        save.mutate({
          name: String(f.get('name') ?? ''),
          timezone: String(f.get('timezone') ?? ''),
        });
      }}
    >
      {saved ? (
        <Notice tone="success" live="polite">
          {t('settings.saved')}
        </Notice>
      ) : null}
      {conflict ? (
        <Notice tone="warning" live="assertive">
          {t('state.conflict')}{' '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() =>
              void queryClient
                .invalidateQueries({ queryKey: ['workspace', workspace.id] })
                .then(() => save.reset())
            }
          >
            {t('common.retry')}
          </button>
        </Notice>
      ) : (
        <ErrorSummary messages={Object.values(fields)} />
      )}
      <TextField
        label={t('onboarding.name')}
        name="name"
        defaultValue={workspace.name}
        required
        error={fields.name}
      />
      <SelectField
        label={t('onboarding.timezone')}
        name="timezone"
        defaultValue={workspace.timezone}
        help={t('onboarding.timezoneHelp')}
        options={zones.map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))}
      />
      <div>
        <Button type="submit" pending={save.isPending} pendingLabel={t('common.saving')}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

function MyAccount({ timezone }: { timezone: string }) {
  const { session, setSession } = useSession();
  const queryClient = useQueryClient();
  const [confirmAll, setConfirmAll] = useState(false);
  const sessions = useQuery({
    queryKey: ['my-sessions'],
    queryFn: () => api<{ data: SessionSummary[] }>('GET', '/auth/sessions'),
  });
  const revokeOne = useMutation({
    mutationFn: (sessionId: string) => api('DELETE', `/auth/sessions/${sessionId}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['my-sessions'] }),
  });
  const revokeAll = useMutation({
    mutationFn: () => api('POST', '/auth/sessions/revoke-all', { body: {} }),
    onSuccess: () => {
      queryClient.clear();
      sessionStorage.setItem('ob.signedOutReason', 'signedOut');
      setSession(null);
    },
  });
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <section aria-labelledby="profile-title">
        <h2 id="profile-title" className="text-section-title font-semibold">
          {t('settings.profile')}
        </h2>
        <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-text-muted">{t('auth.displayName')}</dt>
          <dd>{session?.user.displayName}</dd>
          <dt className="text-text-muted">{t('auth.email')}</dt>
          <dd>
            <bdi>{session?.user.email}</bdi>
          </dd>
        </dl>
      </section>
      <section aria-labelledby="sessions-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sessions-title" className="text-section-title font-semibold">
            {t('settings.sessions')}
          </h2>
          <Button variant="secondary" onClick={() => setConfirmAll(true)}>
            {t('settings.signOutAll')}
          </Button>
        </div>
        <p className="mt-1 text-text-muted">{t('settings.sessionsHelp')}</p>
        {sessions.isPending ? (
          <SkeletonRows rows={2} />
        ) : sessions.isError ? (
          <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
        ) : (
          <ul className="mt-3 divide-y divide-border-divider rounded-panel border border-border-divider bg-surface">
            {sessions.data.data.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
              >
                <div>
                  <p className="font-medium">
                    {t('settings.signedIn', { time: formatDateTime(s.createdAt, timezone) })}
                  </p>
                  <p className="text-helper text-text-muted">
                    {t('settings.lastActive', { time: formatRelative(s.lastSeenAt) })}
                  </p>
                </div>
                {s.current ? (
                  <StatusBadge meaning="done" label={t('settings.thisDevice')} />
                ) : (
                  <Button
                    variant="secondary"
                    aria-label={t('settings.signOutSessionLabel', {
                      time: formatDateTime(s.createdAt, timezone),
                    })}
                    pending={revokeOne.isPending && revokeOne.variables === s.id}
                    pendingLabel={t('common.saving')}
                    onClick={() => revokeOne.mutate(s.id)}
                  >
                    {t('settings.signOutSession')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title={t('settings.signOutAllTitle')}
        confirmLabel={t('settings.signOutAll')}
        pending={revokeAll.isPending}
        onConfirm={() => revokeAll.mutate()}
      >
        <p>{t('settings.signOutAllBody')}</p>
      </ConfirmDialog>
    </div>
  );
}

export function SettingsPage() {
  useTitle(t('settings.title'));
  const { membership, query, timezone } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const canManage = membership.role === 'OWNER';
  const tab = !canManage || params.get('tab') === 'account' ? 'account' : 'workspace';
  const tabs = [
    ...(canManage ? [{ key: 'workspace', label: t('settings.workspace') }] : []),
    { key: 'account', label: t('settings.myAccount') },
  ];
  return (
    <>
      <PageHeader title={t('settings.title')} />
      <div
        role="tablist"
        aria-label={t('settings.tabs')}
        className="mb-6 flex gap-1 border-b border-border-divider"
      >
        {tabs.map((tb) => (
          <button
            key={tb.key}
            role="tab"
            type="button"
            id={`tab-${tb.key}`}
            aria-selected={tab === tb.key}
            aria-controls={`panel-${tb.key}`}
            onClick={() => setParams(tb.key === 'account' ? { tab: 'account' } : {})}
            className={`-mb-px min-h-10 pointer-coarse:min-h-11 border-b-2 px-3 ${tab === tb.key ? 'border-action font-semibold text-action' : 'border-transparent text-text-muted hover:text-text'}`}
          >
            {tb.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'workspace' ? (
          query.isPending ? (
            <SkeletonRows rows={3} />
          ) : query.isError ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <WorkspaceSettings key={query.data.data.version} workspace={query.data.data} />
          )
        ) : (
          <MyAccount timezone={timezone} />
        )}
      </div>
    </>
  );
}

/* ---------- SCR-21 Audit log ---------- */

const ACTION_CODES = Object.keys(AUDIT_ACTIONS);

/** Plain-language label for an audit action code (M1 UI audit P2-1); unknown codes show as-is. */
function actionLabel(code: string): string {
  return code in AUDIT_ACTIONS ? t(`audit.action.${code}` as MessageKey) : code;
}

export function AuditPage() {
  useTitle(t('audit.title'));
  const { id, timezone } = useWorkspace();
  const [action, setAction] = useState('');
  const tableTitle = useId();
  const query = useInfiniteQuery({
    queryKey: ['audit', id, action],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '50' });
      if (action) q.set('action', action);
      if (pageParam) q.set('cursor', pageParam);
      return api<{ data: AuditEvent[]; page: { nextCursor: string | null; hasMore: boolean } }>(
        'GET',
        `/workspaces/${id}/audit-events?${q}`,
      );
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
  const events = query.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <>
      <PageHeader title={t('audit.title')} description={t('audit.intro', { timezone })} />
      <div className="mb-4 max-w-xs">
        <SelectField
          label={t('audit.filterAction')}
          value={action}
          onChange={(e) => setAction(e.target.value)}
          options={[
            { value: '', label: t('audit.allActions') },
            ...ACTION_CODES.map((a) => ({ value: a, label: actionLabel(a) })),
          ]}
        />
      </div>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <Panel>
          <p id={tableTitle} className="sr-only">
            {t('audit.tableLabel')}
          </p>
          {query.isPending ? (
            <SkeletonRows rows={6} />
          ) : events.length === 0 ? (
            <EmptyState>{t('audit.empty')}</EmptyState>
          ) : (
            <div
              role="region"
              aria-labelledby={tableTitle}
              tabIndex={0}
              className="-mx-4 overflow-x-auto px-4"
            >
              <table className="w-full min-w-[48rem]">
                <thead className="text-label text-text-muted">
                  <tr className="border-b border-border-divider">
                    <th scope="col" className="py-2 pe-3 text-start font-medium">
                      {t('audit.col.time', { zone: zoneLabel(timezone) })}
                    </th>
                    <th scope="col" className="py-2 pe-3 text-start font-medium">
                      {t('audit.col.actor')}
                    </th>
                    <th scope="col" className="py-2 pe-3 text-start font-medium">
                      {t('audit.col.action')}
                    </th>
                    <th scope="col" className="py-2 pe-3 text-start font-medium">
                      {t('audit.col.target')}
                    </th>
                    <th scope="col" className="py-2 text-start font-medium">
                      {t('audit.col.request')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id} className="h-9 border-b border-border-divider last:border-0">
                      <td className="whitespace-nowrap pe-3">
                        {formatDateTime(e.occurredAt, timezone)}
                      </td>
                      <td className="pe-3">
                        {e.actorType === 'USER'
                          ? e.actorDisplayName
                          : e.actorType === 'SYSTEM'
                            ? t('audit.system')
                            : t('audit.anonymous')}
                      </td>
                      <td className="pe-3">{actionLabel(e.action)}</td>
                      <td className="pe-3 text-text-muted">{e.targetType ?? '—'}</td>
                      <td className="font-mono text-[0.8125rem] text-text-muted">
                        <bdi>{e.requestId?.slice(0, 8) ?? '—'}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-2">
            <p className="text-helper text-text-muted" role="status">
              {t('common.showingCount', { count: events.length })}
            </p>
            {query.hasNextPage ? (
              <Button
                variant="secondary"
                pending={query.isFetchingNextPage}
                pendingLabel={t('app.loading')}
                onClick={() => void query.fetchNextPage()}
              >
                {t('common.loadMore')}
              </Button>
            ) : null}
          </div>
        </Panel>
      )}
    </>
  );
}
