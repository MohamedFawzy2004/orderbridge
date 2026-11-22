import { lazy, type ReactNode } from 'react';
import {
  Navigate,
  Outlet,
  createBrowserRouter,
  useLocation,
  useOutletContext,
  useParams,
  useRouteError,
} from 'react-router';
import { canReach, type PermissionKey } from '@orderbridge/contracts';
import { useSession } from './auth/session';
import { ErrorState, ForbiddenState, NotFoundState } from './components/states';
import { SkeletonRows } from './components/ui';
import { AppShell, type WorkspaceOutletContext } from './layout/AppShell';
import { NAV_ITEMS } from './layout/nav';
import { Lazy, RedirectWithLoading, RouteLoading } from './layout/routeLoading';
import {
  ForgotPasswordPage,
  RegisterPage,
  ResetPasswordPage,
  SignInPage,
  VerifyEmailPage,
} from './pages/auth';
import { AcceptInvitationPage, OnboardingPage } from './pages/onboarding';

function FullPageLoading() {
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <SkeletonRows rows={3} />
    </div>
  );
}

/** Signed-in only. Remembers where the user was going so sign-in can return there. */
function RequireSession() {
  const { session, isLoading, error } = useSession();
  const location = useLocation();
  if (isLoading) return <FullPageLoading />;
  if (error) return <ErrorState error={error} />;
  if (!session) {
    sessionStorage.setItem('ob.returnTo', location.pathname + location.search);
    return <Navigate to="/sign-in" replace />;
  }
  return <Outlet />;
}

/** Guests only (SCR-01: signed-in users are redirected). */
function GuestOnly({ children }: { children: ReactNode }) {
  const { session, isLoading } = useSession();
  if (isLoading) return <FullPageLoading />;
  if (session) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** "/" → the first workspace, or onboarding when the user has none. */
function Home() {
  const { session } = useSession();
  const first = session?.memberships[0];
  return (
    <RedirectWithLoading
      to={first ? `/w/${first.workspaceId}` : '/onboarding'}
      loading={<FullPageLoading />}
    />
  );
}

/** A workspace the user is not a member of looks exactly like one that does not exist (T-034). */
function WorkspaceGate() {
  const { session } = useSession();
  const { workspaceId } = useParams();
  if (!session?.memberships.some((m) => m.workspaceId === workspaceId)) return <NotFoundState />;
  return <AppShell />;
}

/** M3: every role lands on the Action Center (SCR-05 is each role's home queue). */
function WorkspaceIndex() {
  return <RedirectWithLoading to="action-center" />;
}

/** Client-side mirror of the nav matrix; the API is the real enforcement. */
function RoleGate({ itemKey, children }: { itemKey: string; children: ReactNode }) {
  const { role } = useOutletContext<WorkspaceOutletContext>();
  const item = NAV_ITEMS.find((i) => i.key === itemKey);
  if (item && !item.roles.includes(role)) return <ForbiddenState />;
  return <>{children}</>;
}

/** Client-side mirror of one permission (create, import); the API enforces it again. */
function PermissionGate({
  permission,
  children,
}: {
  permission: PermissionKey;
  children: ReactNode;
}) {
  const { role } = useOutletContext<WorkspaceOutletContext>();
  if (!canReach(role, permission)) return <ForbiddenState />;
  return <>{children}</>;
}

/* Workspace screens load on demand; sign-in and onboarding stay in the first download (E-6 P2-4). */
const TeamPage = lazy(() => import('./pages/workspace').then((m) => ({ default: m.TeamPage })));
const SettingsPage = lazy(() =>
  import('./pages/workspace').then((m) => ({ default: m.SettingsPage })),
);
const AuditPage = lazy(() => import('./pages/workspace').then((m) => ({ default: m.AuditPage })));
const PlannedPage = lazy(() =>
  import('./pages/workspace').then((m) => ({ default: m.PlannedPage })),
);

/* Order screens load on demand so the sign-in and team screens stay small (bundle debt, M2). */
const OrdersListPage = lazy(() =>
  import('./pages/orders/OrdersListPage').then((m) => ({ default: m.OrdersListPage })),
);
const OrderDetailPage = lazy(() =>
  import('./pages/orders/OrderDetailPage').then((m) => ({ default: m.OrderDetailPage })),
);
const OrderCreatePage = lazy(() =>
  import('./pages/orders/OrderFormPage').then((m) => ({ default: m.OrderCreatePage })),
);
const OrderEditPage = lazy(() =>
  import('./pages/orders/OrderFormPage').then((m) => ({ default: m.OrderEditPage })),
);
const ImportWizardPage = lazy(() =>
  import('./pages/orders/ImportWizardPage').then((m) => ({ default: m.ImportWizardPage })),
);

/* Premium UI: SCR-04 Operations overview (operational snapshot, DESIGN_SYSTEM §9.5). */
const OverviewPage = lazy(() =>
  import('./pages/overview/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);

/* M3 screens: shipments. The Action Center is loaded by the router (see its route below). */
const ShipmentsListPage = lazy(() =>
  import('./pages/shipments/ShipmentsListPage').then((m) => ({ default: m.ShipmentsListPage })),
);
const CarriersPage = lazy(() =>
  import('./pages/shipments/CarriersPage').then((m) => ({ default: m.CarriersPage })),
);
const StatusMappingPage = lazy(() =>
  import('./pages/shipments/CarriersPage').then((m) => ({ default: m.StatusMappingPage })),
);
const StatusImportPage = lazy(() =>
  import('./pages/shipments/StatusImportPage').then((m) => ({ default: m.StatusImportPage })),
);

/* M4 screens: returns workspace. */
const ReturnsListPage = lazy(() =>
  import('./pages/returns/ReturnsListPage').then((m) => ({ default: m.ReturnsListPage })),
);
const ReturnDetailPage = lazy(() =>
  import('./pages/returns/ReturnDetailPage').then((m) => ({ default: m.ReturnDetailPage })),
);
const CreateReturnPage = lazy(() =>
  import('./pages/returns/CreateReturnPage').then((m) => ({ default: m.CreateReturnPage })),
);

/* M5 screens: COD reconciliation (OWNER, FINANCE). */
const CodStatementsPage = lazy(() =>
  import('./pages/cod/CodStatementsPage').then((m) => ({ default: m.CodStatementsPage })),
);
const CodImportPage = lazy(() =>
  import('./pages/cod/CodImportPage').then((m) => ({ default: m.CodImportPage })),
);
const CodStatementPage = lazy(() =>
  import('./pages/cod/CodStatementPage').then((m) => ({ default: m.CodStatementPage })),
);
const CodAdjustmentsPage = lazy(() =>
  import('./pages/cod/CodAdjustmentsPage').then((m) => ({ default: m.CodAdjustmentsPage })),
);
const CodFeesPage = lazy(() =>
  import('./pages/cod/CodFeesPage').then((m) => ({ default: m.CodFeesPage })),
);

/* M6 screens: store connections and failed jobs (OWNER, OPERATIONS_MANAGER). */
const IntegrationsPage = lazy(() =>
  import('./pages/integrations/IntegrationsPage').then((m) => ({ default: m.IntegrationsPage })),
);
const ConnectStorePage = lazy(() =>
  import('./pages/integrations/ConnectStorePage').then((m) => ({ default: m.ConnectStorePage })),
);
const IntegrationDetailPage = lazy(() =>
  import('./pages/integrations/IntegrationDetailPage').then((m) => ({
    default: m.IntegrationDetailPage,
  })),
);
const JobsPage = lazy(() =>
  import('./pages/integrations/JobsPage').then((m) => ({ default: m.JobsPage })),
);

function RouteError() {
  const error = useRouteError();
  return <ErrorState error={error} onRetry={() => window.location.reload()} />;
}

const planned = NAV_ITEMS.filter((i) => i.planned).map((item) => ({
  path: item.path,
  element: (
    <RoleGate itemKey={item.key}>
      <Lazy>
        <PlannedPage label={item.label} />
      </Lazy>
    </RoleGate>
  ),
}));

export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      {
        path: '/sign-in',
        element: (
          <GuestOnly>
            <SignInPage />
          </GuestOnly>
        ),
      },
      {
        path: '/register',
        element: (
          <GuestOnly>
            <RegisterPage />
          </GuestOnly>
        ),
      },
      {
        path: '/forgot-password',
        element: (
          <GuestOnly>
            <ForgotPasswordPage />
          </GuestOnly>
        ),
      },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/verify-email', element: <VerifyEmailPage /> },
      { path: '/invite', element: <AcceptInvitationPage /> },
      {
        element: <RequireSession />,
        children: [
          { path: '/', element: <Home /> },
          { path: '/onboarding', element: <OnboardingPage /> },
          {
            path: '/w/:workspaceId',
            element: <WorkspaceGate />,
            children: [
              { index: true, element: <WorkspaceIndex /> },
              ...planned,
              {
                path: 'overview',
                element: (
                  <RoleGate itemKey="overview">
                    <Lazy>
                      <OverviewPage />
                    </Lazy>
                  </RoleGate>
                ),
              },
              {
                // One route for list and open issue, so opening the drawer never remounts the list.
                path: 'action-center/:exceptionId?',
                // Every role's home screen (NFR-002). The router loads its code, not React.lazy:
                // on a direct load the download starts with the router, alongside the session
                // request, and no Suspense fallback is shown, so React's reveal throttle (about
                // 300 ms after a fallback) no longer delays the page and its data requests (A-08).
                // The shell stays on screen with the loading state meanwhile.
                hydrateFallbackElement: <RouteLoading />,
                lazy: async () => ({
                  Component: (await import('./pages/exceptions/ActionCenterPage')).ActionCenterPage,
                }),
              },
              {
                path: 'shipments',
                children: [
                  {
                    index: true,
                    element: (
                      <Lazy>
                        <ShipmentsListPage />
                      </Lazy>
                    ),
                  },
                  {
                    path: 'carriers',
                    element: (
                      <PermissionGate permission="status_mapping.manage">
                        <Lazy>
                          <CarriersPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: 'carriers/:carrierAccountId',
                    element: (
                      <PermissionGate permission="status_mapping.manage">
                        <Lazy>
                          <StatusMappingPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: 'import',
                    element: (
                      <PermissionGate permission="shipment.import_events">
                        <Lazy>
                          <StatusImportPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                ],
              },
              {
                path: 'integrations',
                children: [
                  {
                    index: true,
                    element: (
                      <RoleGate itemKey="integrations">
                        <Lazy>
                          <IntegrationsPage />
                        </Lazy>
                      </RoleGate>
                    ),
                  },
                  {
                    path: 'connect',
                    element: (
                      <PermissionGate permission="integration.manage">
                        <Lazy>
                          <ConnectStorePage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: 'jobs',
                    element: (
                      <PermissionGate permission="jobs.read">
                        <Lazy>
                          <JobsPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: ':integrationId',
                    element: (
                      <RoleGate itemKey="integrations">
                        <Lazy>
                          <IntegrationDetailPage />
                        </Lazy>
                      </RoleGate>
                    ),
                  },
                ],
              },
              {
                path: 'cod',
                children: [
                  {
                    index: true,
                    element: (
                      <RoleGate itemKey="cod">
                        <Lazy>
                          <CodStatementsPage />
                        </Lazy>
                      </RoleGate>
                    ),
                  },
                  {
                    path: 'import',
                    element: (
                      <PermissionGate permission="cod.statement.import">
                        <Lazy>
                          <CodImportPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: 'statements/:statementId',
                    element: (
                      <RoleGate itemKey="cod">
                        <Lazy>
                          <CodStatementPage />
                        </Lazy>
                      </RoleGate>
                    ),
                  },
                  {
                    path: 'adjustments',
                    element: (
                      <RoleGate itemKey="cod">
                        <Lazy>
                          <CodAdjustmentsPage />
                        </Lazy>
                      </RoleGate>
                    ),
                  },
                  {
                    path: 'fees',
                    element: (
                      <RoleGate itemKey="cod">
                        <Lazy>
                          <CodFeesPage />
                        </Lazy>
                      </RoleGate>
                    ),
                  },
                ],
              },
              {
                path: 'returns',
                children: [
                  {
                    index: true,
                    element: (
                      <Lazy>
                        <ReturnsListPage />
                      </Lazy>
                    ),
                  },
                  {
                    path: ':returnId',
                    element: (
                      <Lazy>
                        <ReturnDetailPage />
                      </Lazy>
                    ),
                  },
                ],
              },
              {
                path: 'orders',
                children: [
                  {
                    index: true,
                    element: (
                      <Lazy>
                        <OrdersListPage />
                      </Lazy>
                    ),
                  },
                  {
                    path: 'new',
                    element: (
                      <PermissionGate permission="order.create">
                        <Lazy>
                          <OrderCreatePage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: 'import',
                    element: (
                      <PermissionGate permission="order.import">
                        <Lazy>
                          <ImportWizardPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: ':orderId',
                    element: (
                      <Lazy>
                        <OrderDetailPage />
                      </Lazy>
                    ),
                  },
                  {
                    path: ':orderId/returns/new',
                    element: (
                      <PermissionGate permission="return.create">
                        <Lazy>
                          <CreateReturnPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                  {
                    path: ':orderId/edit',
                    element: (
                      <PermissionGate permission="order.create">
                        <Lazy>
                          <OrderEditPage />
                        </Lazy>
                      </PermissionGate>
                    ),
                  },
                ],
              },
              {
                path: 'team',
                element: (
                  <RoleGate itemKey="team">
                    <Lazy>
                      <TeamPage />
                    </Lazy>
                  </RoleGate>
                ),
              },
              {
                path: 'settings',
                element: (
                  <Lazy>
                    <SettingsPage />
                  </Lazy>
                ),
              },
              {
                path: 'audit',
                element: (
                  <RoleGate itemKey="audit">
                    <Lazy>
                      <AuditPage />
                    </Lazy>
                  </RoleGate>
                ),
              },
              { path: '*', element: <NotFoundState /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundState /> },
    ],
  },
]);
