export type StellarNetwork = 'mainnet' | 'testnet' | 'futurenet';

const STELLAR_EXPERT_BASE_URL: Record<StellarNetwork, string> = {
  mainnet: 'https://stellar.expert/explorer/public',
  testnet: 'https://stellar.expert/explorer/testnet',
  futurenet: 'https://stellar.expert/explorer/futurenet',
};

const STELLAR_NETWORK_LABELS: Record<StellarNetwork, string> = {
  mainnet: 'Mainnet',
  testnet: 'Testnet',
  futurenet: 'Futurenet',
};

export function getStellarNetworkLabel(network: StellarNetwork): string {
  return STELLAR_NETWORK_LABELS[network];
}

export function getTransactionExplorerLink(
  hash: string,
  network: StellarNetwork = 'mainnet'
): string {
  return `${STELLAR_EXPERT_BASE_URL[network]}/tx/${encodeURIComponent(hash)}`;
}

export function getAccountExplorerLink(
  accountId: string,
  network: StellarNetwork = 'mainnet'
): string {
  return `${STELLAR_EXPERT_BASE_URL[network]}/account/${encodeURIComponent(accountId)}`;
}
