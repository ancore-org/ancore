import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Account } from '../Account';
import { TableDensityProvider } from '../../contexts/TableDensityContext';
import type { Transaction } from '../../types/dashboard';

const mockUseAccountData = vi.fn();
const mockUseIndexerActivity = vi.fn();

vi.mock('../../hooks/useAccountData', () => ({
  useAccountData: (address: string) => mockUseAccountData(address),
}));

vi.mock('../../hooks/useIndexerActivity', () => ({
  useIndexerActivity: (accountId: string) => mockUseIndexerActivity(accountId),
}));

vi.mock('../../components/AccountSummary', () => ({
  AccountSummary: () => <div>Account Summary</div>,
}));

const ADDRESS = 'GACCOUNT7NPZQZQKDVQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const transactions: Transaction[] = [
  {
    id: 'tx-1',
    type: 'send',
    amount: 12.5,
    timestamp: new Date('2026-04-24T10:00:00Z'),
    status: 'confirmed',
    counterparty: 'GRECIPIENT1',
  },
  {
    id: 'tx-2',
    type: 'receive',
    amount: 3,
    timestamp: new Date('2026-04-23T09:00:00Z'),
    status: 'confirmed',
    counterparty: 'GSENDER1',
  },
];

function renderAccount() {
  return render(
    <TableDensityProvider>
      <MemoryRouter initialEntries={[`/account/${ADDRESS}`]}>
        <Routes>
          <Route path="/account/:address" element={<Account />} />
        </Routes>
      </MemoryRouter>
    </TableDensityProvider>
  );
}

describe('Account page', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockUseAccountData.mockReturnValue({
      account: {
        address: ADDRESS,
        balance: 100,
        status: 'active',
        lastActivity: new Date('2026-04-24T10:00:00Z'),
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    mockUseIndexerActivity.mockReturnValue({
      items: transactions,
      loading: false,
      error: null,
      loadMore: vi.fn(),
      hasMore: false,
      refetch: vi.fn(),
    });
  });

  it('renders indexer activity rows for a funded account', () => {
    renderAccount();

    expect(mockUseAccountData).toHaveBeenCalledWith(ADDRESS);
    expect(mockUseIndexerActivity).toHaveBeenCalledWith(ADDRESS);
    expect(screen.getByText('Account Summary')).toBeInTheDocument();
    expect(screen.getByText('Recent Transactions')).toBeInTheDocument();
    expect(screen.getByText(/12\.5\s*XLM/)).toBeInTheDocument();
    expect(screen.getByText(/3\s*XLM/)).toBeInTheDocument();
    expect(screen.queryByText('No transactions yet')).not.toBeInTheDocument();
  });

  it('shows the empty state when the indexer has no history', () => {
    mockUseIndexerActivity.mockReturnValue({
      items: [],
      loading: false,
      error: null,
      loadMore: vi.fn(),
      hasMore: false,
      refetch: vi.fn(),
    });

    renderAccount();

    expect(screen.getByText('No transactions yet')).toBeInTheDocument();
    expect(
      screen.getByText(/will appear here once the indexer picks them up/i)
    ).toBeInTheDocument();
  });
});
