import {
  type AncoreNetwork,
  NETWORK_PROFILES,
  getNetworkProfile,
  isAncoreNetwork,
  validateNetwork,
} from '../network';

const VALID_NETWORKS: AncoreNetwork[] = ['testnet', 'mainnet', 'futurenet', 'local'];

const EXPECTED_PASSPHRASES: Record<AncoreNetwork, string> = {
  testnet: 'Test SDF Network ; September 2015',
  mainnet: 'Public Global Stellar Network ; September 2015',
  futurenet: 'Test SDF Future Network ; October 2022',
  local: 'Standalone Network ; February 2017',
};

describe('network profile helpers', () => {
  describe('NETWORK_PROFILES', () => {
    test('defines non-empty passphrase, horizonUrl, sorobanRpcUrl, and description for all networks', () => {
      expect(Object.keys(NETWORK_PROFILES).sort()).toEqual([...VALID_NETWORKS].sort());

      for (const network of VALID_NETWORKS) {
        const profile = NETWORK_PROFILES[network];
        expect(profile.networkPassphrase.trim().length).toBeGreaterThan(0);
        expect(profile.horizonUrl.trim().length).toBeGreaterThan(0);
        expect(profile.sorobanRpcUrl.trim().length).toBeGreaterThan(0);
        expect(profile.description.trim().length).toBeGreaterThan(0);
      }
    });
  });

  describe('isAncoreNetwork', () => {
    test.each(VALID_NETWORKS)('returns true for valid network %s', (network) => {
      expect(isAncoreNetwork(network)).toBe(true);
    });

    test('returns false for invalid strings, mixed case, and non-string values', () => {
      expect(isAncoreNetwork('Mainnet')).toBe(false);
      expect(isAncoreNetwork('TESTNET')).toBe(false);
      expect(isAncoreNetwork('devnet')).toBe(false);
      expect(isAncoreNetwork('')).toBe(false);
      expect(isAncoreNetwork(null)).toBe(false);
      expect(isAncoreNetwork(undefined)).toBe(false);
      expect(isAncoreNetwork(123)).toBe(false);
      expect(isAncoreNetwork({})).toBe(false);
    });
  });

  describe('getNetworkProfile', () => {
    test.each(VALID_NETWORKS)('returns expected passphrase for %s', (network) => {
      const profile = getNetworkProfile(network);
      expect(profile).toEqual(NETWORK_PROFILES[network]);
      expect(profile.networkPassphrase).toBe(EXPECTED_PASSPHRASES[network]);
    });

    test('throws for an unknown network id', () => {
      expect(() => getNetworkProfile('devnet' as AncoreNetwork)).toThrow('Invalid network: devnet');
    });
  });

  describe('validateNetwork', () => {
    test.each(VALID_NETWORKS)('returns typed value for %s', (network) => {
      const result: AncoreNetwork = validateNetwork(network);
      expect(result).toBe(network);
    });

    test('throws an error listing all valid networks for invalid input', () => {
      expect(() => validateNetwork('Mainnet')).toThrow(/Invalid network "Mainnet"/);
      for (const valid of VALID_NETWORKS) {
        expect(() => validateNetwork('unknown')).toThrow(valid);
      }
    });
  });
});
