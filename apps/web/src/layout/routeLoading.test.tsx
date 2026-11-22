import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Navigate, Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { RedirectWithLoading, RouteLoading } from './routeLoading';

/**
 * F-M8-5: after sign-in the workspace index redirects to the Action Center, whose code the router
 * loads on demand (as in router.tsx). The target here never finishes loading, so the test sees
 * the in-between state the user saw.
 */
function renderWorkspaceIndex(index: ReactNode) {
  const router = createMemoryRouter(
    [
      {
        path: '/w/:workspaceId',
        element: (
          <main>
            <Outlet />
          </main>
        ),
        children: [
          { index: true, element: index },
          {
            path: 'action-center',
            hydrateFallbackElement: <RouteLoading />,
            lazy: () => new Promise<never>(() => {}),
          },
        ],
      },
    ],
    { initialEntries: ['/w/ws-fictional'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe('workspace redirect to a screen the router loads on demand (F-M8-5)', () => {
  it('keeps the loading state in the content area while the screen loads', async () => {
    const router = renderWorkspaceIndex(<RedirectWithLoading to="action-center" />);
    await waitFor(() => expect(router.state.navigation.state).toBe('loading'));
    expect(router.state.navigation.location?.pathname).toBe('/w/ws-fictional/action-center');
    expect(screen.getByRole('main')).not.toBeEmptyDOMElement();
    expect(screen.getByRole('status', { name: t('app.loading') })).toBeVisible();
  });

  it('shows the cause: a bare <Navigate> leaves the content area empty meanwhile', async () => {
    const router = renderWorkspaceIndex(<Navigate to="action-center" replace />);
    await waitFor(() => expect(router.state.navigation.state).toBe('loading'));
    expect(screen.getByRole('main')).toBeEmptyDOMElement();
  });

  it('on a direct load, shows the loading state inside the layout while the code loads', async () => {
    const router = createMemoryRouter(
      [
        {
          path: '/w/:workspaceId',
          element: (
            <main>
              <Outlet />
            </main>
          ),
          children: [
            {
              path: 'action-center',
              hydrateFallbackElement: <RouteLoading />,
              lazy: () => new Promise<never>(() => {}),
            },
          ],
        },
      ],
      { initialEntries: ['/w/ws-fictional/action-center'] },
    );
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('status', { name: t('app.loading') })).toBeVisible();
    expect(screen.getByRole('main')).toBeInTheDocument();
  });
});
