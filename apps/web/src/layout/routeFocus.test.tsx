import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { Link, Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { useRouteChangeFocus } from './routeFocus';

function Shell() {
  useRouteChangeFocus();
  return (
    <main id="main" tabIndex={-1}>
      <Outlet />
    </main>
  );
}

function ListPage() {
  return <Link to="/detail">Open the fictional return</Link>;
}

/** Like the return and issue pages: the page focuses its own heading when it mounts. */
function DetailPage() {
  useEffect(() => {
    document.getElementById('detail-heading')?.focus();
  }, []);
  return (
    <h1 id="detail-heading" tabIndex={-1}>
      RT-1001
    </h1>
  );
}

function PlainPage() {
  return <p>Fictional page without a focus target</p>;
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        element: <Shell />,
        children: [
          { path: '/', element: <ListPage /> },
          { path: '/detail', element: <DetailPage /> },
          { path: '/plain', element: <PlainPage /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe('focus on a route change (M2 keyboard review, R-066)', () => {
  it('keeps the heading a new page focused itself (WebKit order of effects)', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await user.click(screen.getByRole('link', { name: 'Open the fictional return' }));
    expect(screen.getByRole('heading', { level: 1, name: 'RT-1001' })).toHaveFocus();
  });

  it('moves focus to the main region when the new page sets none', async () => {
    const router = renderAt('/');
    // The hook moves focus in a passive effect. Navigating inside act() makes React flush that
    // effect before act() returns; navigating outside it let the assertion run between the
    // commit and the effect when the machine was busy (seen once in a loaded local run, M8).
    await act(() => router.navigate('/plain'));
    expect(screen.getByText('Fictional page without a focus target')).toBeInTheDocument();
    expect(document.getElementById('main')).toHaveFocus();
  });
});
