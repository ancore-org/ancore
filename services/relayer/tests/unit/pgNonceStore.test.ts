import type { Pool } from 'pg';
import { PgNonceStore } from '../../src/store/pgNonceStore';
import { nonceOperations } from '../../src/metrics';

function makeStore(result: { rowCount: number | null } | Error) {
  const query = jest.fn();
  if (result instanceof Error) {
    query.mockRejectedValue(result);
  } else {
    query.mockResolvedValue(result);
  }
  const store = new PgNonceStore({ query } as unknown as Pool);
  return { store, query };
}

describe('PgNonceStore', () => {
  beforeEach(() => {
    nonceOperations.reset();
  });

  it('reserves a nonce with an atomic conditional insert', async () => {
    const { store, query } = makeStore({ rowCount: 1 });

    await store.reserve('session-key', 42);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO used_nonces');
    expect(sql).toContain('ON CONFLICT (account, nonce) DO NOTHING');
    expect(sql).toContain('RETURNING');
    expect(params).toEqual(['session-key', 42]);
    expect(nonceOperations.snapshot().valid).toBe(1);
  });

  it('treats a zero row count from reserve as a replay', async () => {
    const { store } = makeStore({ rowCount: 0 });

    await expect(store.reserve('session-key', 42)).rejects.toThrow('Nonce already used');
    expect(nonceOperations.snapshot().replay).toBe(1);
  });

  it('throws from track when the nonce already exists', async () => {
    const { store } = makeStore({ rowCount: 0 });

    await expect(store.track('session-key', 42)).rejects.toThrow('Nonce already used');
  });

  it('releases a reserved nonce', async () => {
    const { store, query } = makeStore({ rowCount: 1 });

    await store.release('session-key', 42);

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('DELETE FROM used_nonces');
    expect(params).toEqual(['session-key', 42]);
  });

  it('rethrows storage errors from reserve and increments the error metric', async () => {
    const { store } = makeStore(new Error('connect ECONNREFUSED'));

    await expect(store.reserve('session-key', 42)).rejects.toThrow('connect ECONNREFUSED');
    expect(nonceOperations.snapshot().error).toBe(1);
  });
});
