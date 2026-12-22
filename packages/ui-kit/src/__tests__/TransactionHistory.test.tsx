import { render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subDays, set } from 'date-fns';

import { TransactionHistory } from '../components/TransactionHistory';
import { groupTransactionsByDate, formatTransactionAmount } from '../utils/transaction-formatter';

const now = new Date('2026-03-29T12:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

const baseTransactions = [
  {
    id: 'tx-1',
    type: 'received' as const,
    status: 'confirmed' as const,
    from: 'GA1111111111111111111111111111111111111111111111111111111111',
    to: 'GB2222222222222222222222222222222222222222222222222222222222',
    amount: '45.24',
    assetCode: 'XLM',
    timestamp: set(now, { hours: 10, minutes: 30 }),
  },
  {
    id: 'tx-2',
    type: 'sent' as const,
    status: 'pending' as const,
    from: 'GB2222222222222222222222222222222222222222222222222222222222',
    to: 'GC3333333333333333333333333333333333333333333333333333333333',
    amount: '12.5',
    assetCode: 'USDC',
    timestamp: set(subDays(now, 1), { hours: 8, minutes: 15 }),
  },
];

describe('transaction-formatter', () => {
  it('formats amounts with asset code', () => {
    expect(formatTransactionAmount('1234.56', 'XLM')).toBe('1,234.56 XLM');
  });

  it.each([
    ['12345678901234567.1234567', '12,345,678,901,234,567.1234567 XLM'],
    ['0.0000001', '0.0000001 XLM'],
    [42, '42.00 XLM'],
  ])('formats transaction amount %s as %s', (amount, expected) => {
    expect(formatTransactionAmount(amount)).toBe(expected);
  });

  it.each(['', 'garbage', 'Infinity', '1e3', '0x10', ' 2 '])(
    'falls back to zero for invalid transaction amount %j',
    (amount) => {
      expect(formatTransactionAmount(amount, 'USDC')).toBe('0 USDC');
    }
  );


  it('formats invalid timestamps with safe fallbacks', async () => {
    const { formatTime, getDateGroupLabel } = await import('../utils/transaction-formatter');
    expect(formatTime('not-a-date')).toBe('--');
    expect(getDateGroupLabel('not-a-date')).toBe('Unknown date');
  });

  it('groups invalid timestamps last without crashing', () => {
    const invalidTransaction = {
      ...baseTransactions[0]!,
      id: 'tx-invalid',
      timestamp: 'not-a-date',
    };
    const groups = groupTransactionsByDate([...baseTransactions, invalidTransaction]);

    expect(groups).toHaveLength(3);
    expect(groups[2]?.label).toBe('Unknown date');
    expect(groups[2]?.dateKey).toBe('unknown');
    expect(groups[2]?.items.map(({ id }) => id)).toEqual(['tx-invalid']);
  });

  it('groups transactions by date', () => {
    const groups = groupTransactionsByDate(baseTransactions);

    expect(groups).toHaveLength(2);
    expect(groups[0]?.label).toBe('Today');
    expect(groups[1]?.label).toBe('Yesterday');
  });
});

describe('TransactionHistory', () => {
  it('renders grouped transactions', () => {
    render(<TransactionHistory transactions={baseTransactions} />);

    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('Yesterday')).toBeInTheDocument();
    expect(screen.getByText('received')).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();
  });

  it('shows loading state', () => {
    render(<TransactionHistory transactions={[]} loading />);

    expect(screen.getByLabelText('Loading transactions')).toBeInTheDocument();
  });

  it('shows empty state when no transactions exist', () => {
    render(<TransactionHistory transactions={[]} emptyMessage="Nothing to show" />);

    expect(screen.getByText('Nothing to show')).toBeInTheDocument();
  });

  it('calls onTransactionClick when item is clicked', () => {
    const onTransactionClick = vi.fn();

    render(
      <TransactionHistory transactions={baseTransactions} onTransactionClick={onTransactionClick} />
    );

    fireEvent.click(screen.getByRole('button', { name: /received/i }));

    expect(onTransactionClick).toHaveBeenCalledTimes(1);
    expect(onTransactionClick).toHaveBeenCalledWith(expect.objectContaining({ id: 'tx-1' }));
  });

  it('announces loading with status semantics and busy state', () => {
    render(<TransactionHistory transactions={[]} loading />);

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading transactions');
    expect(status).toHaveAttribute('aria-busy', 'true');
  });

  it('uses phrasing content inside item buttons and gives each item a readable name', () => {
    render(<TransactionHistory transactions={baseTransactions} />);

    const receivedButton = screen.getByRole('button', {
      name: /received 45\.24 XLM.*confirmed/i,
    });
    const sentButton = screen.getByRole('button', { name: /sent 12\.50 USDC.*pending/i });

    for (const button of [receivedButton, sentButton]) {
      expect(button.querySelector('div, p')).toBeNull();
    }
  });
});
