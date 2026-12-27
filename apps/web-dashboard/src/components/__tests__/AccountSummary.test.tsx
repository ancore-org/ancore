import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { AccountSummary } from '../AccountSummary';
import { TableDensityProvider } from '../../contexts/TableDensityContext';
import type { AccountData } from '../../types/dashboard';

vi.mock('@ancore/ui-kit', () => ({
  Card: ({ children }: any) => <div>{children}</div>,
  CardHeader: ({ children }: any) => <div>{children}</div>,
  CardTitle: ({ children }: any) => <div>{children}</div>,
  CardContent: ({ children, className }: any) => <div className={className}>{children}</div>,
  Badge: ({ children }: any) => <span>{children}</span>,
  AddressDisplay: ({ address }: any) => <span>{address}</span>,
}));

const LAST_ACTIVITY = new Date('2026-01-01');

const MOCK_ACCOUNT: AccountData = {
  address: 'GABC...XYZ',
  balance: 500.5,
  status: 'active',
  lastActivity: LAST_ACTIVITY,
};

describe('AccountSummary', () => {
  it('renders address, balance, status, and last activity', () => {
    render(
      <TableDensityProvider>
        <AccountSummary account={MOCK_ACCOUNT} />
      </TableDensityProvider>
    );
    expect(screen.getByText('GABC...XYZ')).toBeInTheDocument();
    expect(screen.getByText('500.5 XLM')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText(LAST_ACTIVITY.toLocaleDateString())).toBeInTheDocument();
  });

  it('renders sub-cent balances without rounding them to zero', () => {
    render(
      <TableDensityProvider>
        <AccountSummary account={{ ...MOCK_ACCOUNT, balance: 0.004 }} />
      </TableDensityProvider>
    );
    expect(screen.getByText('0.004 XLM')).toBeInTheDocument();
  });

  it('renders inactive status', () => {
    render(
      <TableDensityProvider>
        <AccountSummary account={{ ...MOCK_ACCOUNT, status: 'inactive' }} />
      </TableDensityProvider>
    );
    expect(screen.getByText('inactive')).toBeInTheDocument();
  });
});
