import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionsPage } from '../transactions';

const mockUseIndexerActivity = vi.fn();
const mockUseWalletConnection = vi.fn();
const mockUseAccountState = vi.fn();

vi.mock('../../hooks/useIndexerActivity', () => ({
  useIndexerActivity: (accountId: string) => mockUseIndexerActivity(accountId),
}));

vi.mock('../../hooks/useWalletConnection', () => ({
  useWalletConnection: () => mockUseWalletConnection(),
}));

vi.mock('../../hooks/useAccountState', () => ({
  useAccountState: () => mockUseAccountState(),
}));

vi.mock('../../components/transactions/TransactionTable', () => ({
  TransactionTable: ({ transactions }: { transactions: Array<{ id: string }> }) => (
    <div data-testid="transaction-table">
      {transactions.map((tx) => (
        <span key={tx.id}>{tx.id}</span>
      ))}
    </div>
  ),
}));

vi.mock('../../features/statements/StatementExportModal', () => ({
  StatementExportModal: () => null,
}));

vi.mock('../../features/payments', () => ({
  PaymentDetail: () => null,
}));

const ADDRESS = 'GTRANSACTIONS1234567890';

const tx = (id: string) => ({
  id,
  type: 'send' as const,
  amount: 10,
  timestamp: new Date('2026-04-24T10:00:00Z'),
  status: 'confirmed' as const,
  counterparty: 'GRECIPIENT',
});

function indexer(overrides: Record<string, unknown> = {}) {
  return {
    items: [],
    loading: false,
    error: null,
    loadMore: vi.fn(),
    hasMore: false,
    refetch: vi.fn(),
    ...overrides,
  };
}

describe('TransactionsPage indexer state', () => {
  beforeEach(() => {
    mockUseWalletConnection.mockReturnValue({ smartAccountId: ADDRESS });
    mockUseAccountState.mockReturnValue({
      accounts: [],
      currentAccount: null,
      setCurrentAccount: vi.fn(),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseIndexerActivity.mockReturnValue(indexer());
  });

  it('queries the selected account switcher address over the connected wallet (#1937)', () => {
    const switchedAddress = 'GSWITCHEDTRANSACTIONS999999';
    mockUseAccountState.mockReturnValue({
      accounts: [{ address: switchedAddress, balance: 50, status: 'active' }],
      currentAccount: { address: switchedAddress, balance: 50, status: 'active' },
      setCurrentAccount: vi.fn(),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<TransactionsPage />);

    expect(mockUseIndexerActivity).toHaveBeenCalledWith(switchedAddress);
  });

  it('shows an error alert instead of the empty table when the indexer fails', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    mockUseIndexerActivity.mockReturnValue(
      indexer({
        error: new Error('Failed to fetch transactions: Internal Server Error'),
        refetch,
      })
    );

    render(<TransactionsPage />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Failed to fetch transactions: Internal Server Error'
    );
    expect(
      screen.queryByText('No transactions match the selected filters.')
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('transaction-table')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  });

  it('shows a skeleton during the first load', () => {
    mockUseIndexerActivity.mockReturnValue(indexer({ loading: true }));

    render(<TransactionsPage />);

    expect(screen.getByTestId('transaction-list-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('transaction-table')).not.toBeInTheDocument();
  });

  it('loads another page and extends the rendered transactions', async () => {
    const loadMore = vi.fn().mockResolvedValue(undefined);
    mockUseIndexerActivity.mockReturnValue(
      indexer({ items: [tx('tx-1')], hasMore: true, loadMore })
    );

    const { rerender } = render(<TransactionsPage />);

    expect(screen.getByText('tx-1')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Load more' });
    await userEvent.click(button);
    await waitFor(() => expect(loadMore).toHaveBeenCalledTimes(1));

    mockUseIndexerActivity.mockReturnValue(
      indexer({ items: [tx('tx-1'), tx('tx-2')], hasMore: false, loadMore })
    );
    rerender(<TransactionsPage />);

    expect(screen.getByText('tx-2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('keeps existing rows visible and offers retry when loading another page fails', async () => {
    const loadMore = vi.fn().mockResolvedValue(undefined);
    mockUseIndexerActivity.mockReturnValue(
      indexer({
        items: [tx('tx-1')],
        hasMore: true,
        loadMore,
        error: new Error('Failed to fetch transactions: Bad Gateway'),
      })
    );

    render(<TransactionsPage />);

    expect(screen.getByText('tx-1')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Failed to fetch transactions: Bad Gateway'
    );

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(loadMore).toHaveBeenCalledTimes(1));
  });
});
