import { format, isToday, isYesterday } from 'date-fns';

export type TransactionType = 'sent' | 'received' | 'swap' | 'payment' | 'deposit' | 'withdrawal';

export type TransactionStatus = 'confirmed' | 'pending' | 'failed' | 'cancelled';

export interface TransactionRecord {
  id: string;
  type: TransactionType | (string & {});
  status: TransactionStatus;
  from: string;
  to: string;
  amount: number | string;
  assetCode?: string;
  timestamp: string | Date;
}

export interface TransactionGroup {
  label: string;
  dateKey: string;
  items: TransactionRecord[];
}

export function formatTransactionAmount(
  value: number | string,
  assetCode = 'XLM',
  options?: Intl.NumberFormatOptions
): string {
  if (typeof value === 'string' ? !/^-?\d+(\.\d+)?$/.test(value) : !Number.isFinite(value)) {
    return `0 ${assetCode}`;
  }

  const { format } = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 7,
    ...options,
  });
  // ES2022 types omit the decimal-string overload supported by modern runtimes.
  const formatted = (format as (amount: number | string) => string)(value);

  return `${formatted} ${assetCode}`;
}

function isValidDate(date: Date): boolean {
  return !Number.isNaN(date.getTime());
}

export function formatTime(value: string | Date): string {
  const date = new Date(value);
  return isValidDate(date) ? format(date, 'h:mm a') : '--';
}

export function formatAddress(value: string, visibleCharacters = 6): string {
  if (value.length <= visibleCharacters * 2) {
    return value;
  }

  return `${value.slice(0, visibleCharacters)}...${value.slice(-visibleCharacters)}`;
}

export function getDateGroupLabel(value: string | Date): string {
  const date = new Date(value);

  if (!isValidDate(date)) {
    return 'Unknown date';
  }

  if (isToday(date)) {
    return 'Today';
  }

  if (isYesterday(date)) {
    return 'Yesterday';
  }

  return format(date, 'MMMM d, yyyy');
}

export function groupTransactionsByDate(transactions: TransactionRecord[]): TransactionGroup[] {
  const sorted = [...transactions].sort((a, b) => {
    const aTime = new Date(a.timestamp).getTime();
    const bTime = new Date(b.timestamp).getTime();
    const safeATime = Number.isNaN(aTime) ? Number.NEGATIVE_INFINITY : aTime;
    const safeBTime = Number.isNaN(bTime) ? Number.NEGATIVE_INFINITY : bTime;

    if (safeATime === safeBTime) {
      return 0;
    }

    return safeATime > safeBTime ? -1 : 1;
  });

  const groupedMap = new Map<string, TransactionGroup>();

  for (const transaction of sorted) {
    const date = new Date(transaction.timestamp);
    const dateKey = isValidDate(date) ? format(date, 'yyyy-MM-dd') : 'unknown';

    if (!groupedMap.has(dateKey)) {
      groupedMap.set(dateKey, {
        label: getDateGroupLabel(transaction.timestamp),
        dateKey,
        items: [],
      });
    }

    groupedMap.get(dateKey)?.items.push(transaction);
  }

  return Array.from(groupedMap.values());
}
