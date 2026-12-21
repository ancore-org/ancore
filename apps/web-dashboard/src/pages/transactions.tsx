import { useMemo, useState } from 'react';

import { TransactionTable } from '../components/transactions/TransactionTable';
import { TransactionListSkeleton } from '../components/LoadingSkeletons';
import { StatementExportModal } from '../features/statements/StatementExportModal';
import { PaymentDetail } from '../features/payments';
import { mapMerchantMetadata } from '../components/merchant/merchant-metadata';
import type { Transaction as TableTransaction } from '../components/transactions/transaction-types';
import { useWalletConnection } from '../hooks/useWalletConnection';
import { useIndexerActivity } from '../hooks/useIndexerActivity';

function mapIndexerToTable(tx: any): TableTransaction {
  return {
    id: tx.id,
    occurredAt:
      tx.timestamp instanceof Date
        ? tx.timestamp.toISOString()
        : new Date(tx.timestamp).toISOString(),
    type: tx.type === 'send' ? 'transfer' : 'payment',
    status:
      tx.status === 'confirmed' ? 'completed' : tx.status === 'pending' ? 'pending' : 'failed',
    amount: tx.amount,
    counterparty: tx.counterparty,
    memo: tx.memo ?? '',
    merchant: tx.merchant ? mapMerchantMetadata(tx.merchant) : null,
  };
}

export function TransactionsPage() {
  const [isStatementExportOpen, setIsStatementExportOpen] = useState(false);
  const { smartAccountId } = useWalletConnection();

  const {
    items: indexerItems,
    loading,
    error,
    hasMore,
    loadMore,
    refetch,
  } = useIndexerActivity(smartAccountId ?? '');

  const transactions: TableTransaction[] = useMemo(
    () => indexerItems.map((t) => mapIndexerToTable(t)),
    [indexerItems]
  );

  const hasTransactions = transactions.length > 0;
  const isInitialLoading = loading && !hasTransactions;
  const retry = () => {
    void (hasTransactions ? loadMore() : refetch());
  };

  return (
    <>
      <div className="space-y-6">
        {transactions[0] ? <PaymentDetail transaction={transactions[0]} /> : null}
        {isInitialLoading ? (
          <TransactionListSkeleton />
        ) : error && !hasTransactions ? (
          <div
            role="alert"
            className="flex items-start justify-between gap-4 rounded-2xl border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <div>
              <p className="font-medium">Unable to load transactions</p>
              <p className="mt-1">{error.message}</p>
            </div>
            <button
              type="button"
              onClick={retry}
              className="rounded-full border border-destructive/30 px-3 py-1.5 font-medium transition-colors hover:bg-destructive/10"
            >
              Retry
            </button>
          </div>
        ) : (
          <TransactionTable
            onExportStatement={() => setIsStatementExportOpen(true)}
            transactions={transactions}
          />
        )}
        {error && hasTransactions ? (
          <div
            role="alert"
            className="flex items-start justify-between gap-4 rounded-2xl border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <div>
              <p className="font-medium">Unable to load more transactions</p>
              <p className="mt-1">{error.message}</p>
            </div>
            <button
              type="button"
              onClick={retry}
              disabled={loading}
              className="rounded-full border border-destructive/30 px-3 py-1.5 font-medium transition-colors hover:bg-destructive/10 disabled:opacity-60"
            >
              {loading ? 'Retrying...' : 'Retry'}
            </button>
          </div>
        ) : null}
        {hasMore ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loading}
              className="rounded-full border border-border px-4 py-2 text-sm transition-colors hover:bg-accent disabled:opacity-50"
            >
              {loading ? 'Loading...' : 'Load more'}
            </button>
          </div>
        ) : null}
      </div>
      <StatementExportModal
        accountId={smartAccountId ?? ''}
        isOpen={isStatementExportOpen}
        onClose={() => setIsStatementExportOpen(false)}
      />
    </>
  );
}
