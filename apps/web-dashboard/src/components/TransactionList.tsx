import React, { useState, useMemo } from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Badge,
  Button,
  EmptyState,
} from '@ancore/ui-kit';
import { Download, Clock, ChevronUp, ChevronDown, Inbox, SearchX } from 'lucide-react';
import type { Transaction, TransactionStatus } from '../types/dashboard';
import { useTableDensity } from '../contexts/TableDensityContext';
import { formatTxDate } from '../lib/formatDate';
import { formatAssetAmount, formatAssetAmountValue } from '../lib/format-asset-amount';

interface TransactionListProps {
  transactions: Transaction[];
  pageSize?: number;
  optimisticTransaction?: Transaction | null;
  /**
   * Optional call to action rendered in the empty state, e.g. a link to the
   * send flow. Kept as a prop so this component stays router-independent.
   */
  emptyAction?: React.ReactNode;
}

type SortField = 'date' | 'amount' | 'status';
type SortDirection = 'asc' | 'desc';

export const TransactionList: React.FC<TransactionListProps> = ({
  transactions,
  pageSize = 5,
  optimisticTransaction = null,
  emptyAction,
}) => {
  const { density } = useTableDensity();
  const [page, setPage] = useState(0);
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Combine optimistic and confirmed transactions
  const allTransactions = optimisticTransaction
    ? [optimisticTransaction, ...transactions]
    : transactions;

  // Sort transactions
  const sortedTransactions = useMemo(() => {
    const sorted = [...allTransactions];
    sorted.sort((a, b) => {
      let comparison = 0;

      switch (sortField) {
        case 'date':
          comparison = a.timestamp.getTime() - b.timestamp.getTime();
          break;
        case 'amount':
          comparison = a.amount - b.amount;
          break;
        case 'status':
          comparison = a.status.localeCompare(b.status);
          break;
      }

      return sortDirection === 'asc' ? comparison : -comparison;
    });

    // Keep optimistic transaction at the top regardless of sort
    if (optimisticTransaction) {
      const optimisticIndex = sorted.findIndex(
        (tx: Transaction) => tx.id === optimisticTransaction.id
      );
      if (optimisticIndex > 0) {
        const [optimistic] = sorted.splice(optimisticIndex, 1);
        sorted.unshift(optimistic);
      }
    }

    return sorted;
  }, [allTransactions, sortField, sortDirection, optimisticTransaction]);

  const total = Math.ceil(sortedTransactions.length / pageSize);
  const visible = sortedTransactions.slice(page * pageSize, (page + 1) * pageSize);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev: SortDirection) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const handleExportCSV = () => {
    if (transactions.length === 0) return;

    const escapeCSV = (str: string) => `"${str.replace(/"/g, '""')}"`;

    const headers = ['ID', 'Type', 'Amount (XLM)', 'Timestamp', 'Status', 'Counterparty'];
    const rows = transactions.map((tx) => [
      escapeCSV(tx.id),
      escapeCSV(tx.type),
      escapeCSV(formatAssetAmountValue(tx.amount)),
      escapeCSV(tx.timestamp.toISOString()),
      escapeCSV(tx.status),
      escapeCSV(tx.counterparty),
    ]);

    const csvContent = [headers.map(escapeCSV), ...rows].map((row) => row.join(',')).join('\n');
    const blob = new window.Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'transactions.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const getStatusBadgeVariant = (status: TransactionStatus, isOptimistic: boolean) => {
    if (isOptimistic && status === 'pending') {
      return 'secondary';
    }
    if (status === 'failed') {
      return 'destructive';
    }
    return status === 'confirmed' ? 'default' : 'secondary';
  };

  const getStatusDisplay = (status: TransactionStatus, isOptimistic: boolean) => {
    if (isOptimistic && status === 'pending') {
      return 'pending (optimistic)';
    }
    return status;
  };

  const densityPadding = density === 'compact' ? 'py-1' : 'py-2';

  const SortHeader: React.FC<{ field: SortField; label: string }> = ({
    field,
    label,
  }: {
    field: SortField;
    label: string;
  }) => (
    <Button
      variant="ghost"
      size="sm"
      className="h-auto p-1 font-normal"
      onClick={() => handleSort(field)}
    >
      <span className="flex items-center gap-1">
        {label}
        {sortField === field &&
          (sortDirection === 'asc' ? (
            <ChevronUp className="w-3 h-3" />
          ) : (
            <ChevronDown className="w-3 h-3" />
          ))}
      </span>
    </Button>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Recent Transactions</CardTitle>
        <Button
          variant="outline"
          size="sm"
          onClick={handleExportCSV}
          disabled={transactions.length === 0}
        >
          <Download className="w-4 h-4 mr-2" />
          Export CSV
        </Button>
      </CardHeader>
      <CardContent className={density === 'compact' ? 'space-y-1' : 'space-y-2'}>
        {allTransactions.length > 0 && (
          <div className="flex items-center justify-between px-2 pb-2 border-b">
            <div className="flex items-center gap-2">
              <SortHeader field="date" label="Date" />
              <SortHeader field="amount" label="Amount" />
              <SortHeader field="status" label="Status" />
            </div>
          </div>
        )}
        {allTransactions.length === 0 ? (
          // The indexer returned an empty page — say so, rather than leaving a
          // blank card that reads as a broken widget.
          <EmptyState
            icon={<Inbox className="h-5 w-5" />}
            title="No transactions yet"
            description="Payments sent from or received by this account will appear here once the indexer picks them up."
            action={emptyAction}
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<SearchX className="h-5 w-5" />}
            title="Nothing on this page"
            description="Go back a page to see this account's transactions."
          />
        ) : (
          visible.map((tx: Transaction, index: number) => {
            const isOptimistic = tx.id === optimisticTransaction?.id;
            const rowClassName = isOptimistic ? 'bg-amber-50 border-l-2 border-amber-500 pl-2' : '';

            return (
              <div
                key={`${tx.id}-${index}`}
                className={`flex items-center justify-between ${densityPadding} border-b last:border-0 ${rowClassName}`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Badge variant={tx.type === 'receive' ? 'default' : 'secondary'}>
                      {tx.type}
                    </Badge>
                    {isOptimistic && <Clock className="w-4 h-4 text-amber-600" />}
                  </div>
                  <span className="text-sm text-muted-foreground">
                    {formatTxDate(tx.timestamp.toISOString())}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-medium">
                    {tx.type === 'send' ? '-' : '+'}
                    {formatAssetAmount(tx.amount)}
                  </span>
                  <Badge variant={getStatusBadgeVariant(tx.status, isOptimistic)}>
                    {getStatusDisplay(tx.status, isOptimistic)}
                  </Badge>
                </div>
              </div>
            );
          })
        )}
        {total > 1 && (
          <div className="flex justify-between items-center pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p: number) => p - 1)}
              disabled={page === 0}
            >
              Previous
            </Button>
            <span className="text-sm text-muted-foreground">
              {page + 1} / {total}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p: number) => p + 1)}
              disabled={page >= total - 1}
            >
              Next
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
