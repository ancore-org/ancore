import * as React from 'react';
import {
  FiArrowDownLeft,
  FiArrowUpRight,
  FiRefreshCw,
  FiRepeat,
  FiTrendingDown,
  FiTrendingUp,
  FiDollarSign,
} from 'react-icons/fi';
import { cn } from '@/lib/utils';
import {
  formatAddress,
  formatTime,
  formatTransactionAmount,
  type TransactionRecord,
  type TransactionStatus,
} from '@/utils/transaction-formatter';

const STATUS_STYLES: Record<TransactionStatus, string> = {
  confirmed: 'bg-success/10 text-success',
  pending: 'bg-warning/10 text-warning',
  failed: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
};

const TYPE_ICONS: Record<string, React.ReactNode> = {
  sent: <FiArrowUpRight className="h-4 w-4" aria-hidden="true" />,
  received: <FiArrowDownLeft className="h-4 w-4" aria-hidden="true" />,
  swap: <FiRepeat className="h-4 w-4" aria-hidden="true" />,
  payment: <FiDollarSign className="h-4 w-4" aria-hidden="true" />,
  deposit: <FiTrendingUp className="h-4 w-4" aria-hidden="true" />,
  withdrawal: <FiTrendingDown className="h-4 w-4" aria-hidden="true" />,
};

export interface TransactionItemProps extends Omit<
  React.HTMLAttributes<HTMLButtonElement>,
  'onClick'
> {
  transaction: TransactionRecord;
  onClick?: (transaction: TransactionRecord) => void;
}

export function TransactionItem({
  transaction,
  onClick,
  className,
  ...props
}: TransactionItemProps) {
  const isOutgoing = transaction.type === 'sent' || transaction.type === 'withdrawal';
  const icon = TYPE_ICONS[transaction.type] ?? (
    <FiRefreshCw className="h-4 w-4" aria-hidden="true" />
  );
  const formattedAmount = formatTransactionAmount(transaction.amount, transaction.assetCode);
  const accessibleLabel = `${transaction.type} ${formattedAmount} from ${formatAddress(transaction.from)} to ${formatAddress(transaction.to)}, ${transaction.status}`;

  return (
    <button
      type="button"
      aria-label={accessibleLabel}
      className={cn(
        'w-full rounded-lg border border-border px-3 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}
      onClick={() => onClick?.(transaction)}
      {...props}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 rounded-full bg-muted p-2 text-muted-foreground">{icon}</span>
          <span className="block min-w-0">
            <span className="block text-sm font-medium capitalize text-foreground">
              {transaction.type}
            </span>
            <span className="block text-xs text-muted-foreground">
              {formatAddress(transaction.from)} &rarr; {formatAddress(transaction.to)}
            </span>
          </span>
        </span>

        <span className="block text-right">
          <span
            className={cn(
              'block text-sm font-semibold',
              isOutgoing ? 'text-foreground' : 'text-success'
            )}
          >
            {isOutgoing ? '-' : '+'}
            {formattedAmount}
          </span>
          <span className="block text-xs text-muted-foreground">
            {formatTime(transaction.timestamp)}
          </span>
        </span>
      </span>

      <span className="mt-2 flex items-center justify-end">
        <span
          className={cn(
            'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize',
            STATUS_STYLES[transaction.status]
          )}
        >
          {transaction.status}
        </span>
      </span>
    </button>
  );
}
