import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DemoBanner } from './DemoBanner';

/** SCR-22 / FR-053: the demo notice follows the server, not a build flag. */
describe('demo banner', () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderWith(demoMode: boolean) {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ data: { demoMode } }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DemoBanner />
      </QueryClientProvider>,
    );
    return fetchMock;
  }

  it('shows a labelled, non-dismissible notice when the server runs the demo', async () => {
    const fetchMock = renderWith(true);
    const region = await screen.findByRole('region', { name: 'Demo notice' });
    expect(region).toHaveTextContent('Demo — fictional data.');
    expect(region.querySelector('button')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/meta', expect.anything());
  });

  it('shows nothing on a normal server', async () => {
    const fetchMock = renderWith(false);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('region', { name: 'Demo notice' })).toBeNull();
  });
});
