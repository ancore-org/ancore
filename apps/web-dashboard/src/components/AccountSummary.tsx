import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, Badge, AddressDisplay } from '@ancore/ui-kit';
import type { AccountData } from '../types/dashboard';
import { useTableDensity } from '../contexts/TableDensityContext';
import { formatAssetAmount } from '../lib/format-asset-amount';

interface AccountSummaryProps {
  account: AccountData;
}

export const AccountSummary: React.FC<AccountSummaryProps> = ({ account }) => {
  const { density } = useTableDensity();
  const spacing = density === 'compact' ? 'space-y-2' : 'space-y-3';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Account Summary</CardTitle>
      </CardHeader>
      <CardContent className={spacing}>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Address</span>
          <AddressDisplay address={account.address} />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Balance</span>
          <span className="font-medium">{formatAssetAmount(account.balance)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Status</span>
          <Badge variant={account.status === 'active' ? 'default' : 'secondary'}>
            {account.status}
          </Badge>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Last Activity</span>
          <span className="text-sm">
            {account.lastActivity
              ? account.lastActivity.toLocaleDateString()
              : account.status === 'unfunded'
                ? 'Never'
                : 'Unknown'}
          </span>
        </div>
      </CardContent>
    </Card>
  );
};
