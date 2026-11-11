import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, apiUpload } from './client';

const ok = () =>
  new Response(JSON.stringify({ data: {} }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Idempotency-Key guard (F-16)', () => {
  it('refuses a key that is not a UUID before anything is sent', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
    await expect(
      api('POST', '/x', { body: {}, idempotencyKey: 'batch-1:2:SKIP_INVALID' }),
    ).rejects.toThrow('Idempotency-Key must be a UUID.');
    await expect(apiUpload('/x', new Blob(['a']), { idempotencyKey: 'upload-1' })).rejects.toThrow(
      'Idempotency-Key must be a UUID.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a UUID key unchanged', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
    const key = crypto.randomUUID();
    await api('POST', '/x', { body: {}, idempotencyKey: key });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(key);
  });
});
