import {
  Account,
  Address,
  authorizeEntry,
  Keypair,
  Networks,
  TransactionBuilder,
  authorizeEntry,
  hash,
  xdr,
} from '@stellar/stellar-sdk';

import { createVaultSignService } from '../mobile-sign-service';
import { getSigningKeypair } from '../../security/signing-key';

jest.mock('../../security/signing-key', () => ({
  getSigningKeypair: jest.fn(),
}));

jest.mock('@ancore/stellar', () => ({
  createStellarClient: jest.fn(() => ({
    submitTransaction: jest.fn().mockResolvedValue({ hash: 'abc123hash' }),
  })),
}));

describe('createVaultSignService', () => {
  const kp = Keypair.random();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getSigningKeypair).mockResolvedValue(kp);
  });

  it('signs transaction XDR with the vault keypair', async () => {
    const service = createVaultSignService({ network: 'testnet' });
    const unsigned = new TransactionBuilder(new Account(kp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: 'Test SDF Network ; September 2015',
    })
      .setTimeout(0)
      .build()
      .toXDR();

    const result = await service.signTransaction(unsigned);

    expect(result.signedXdr).toBeDefined();
    expect(result.signedXdr).not.toEqual(unsigned);
  });

  it('signs messages as hex', async () => {
    const service = createVaultSignService({ network: 'testnet' });
    const result = await service.signMessage('hello');
    expect(result.signature).toMatch(/^[0-9a-f]+$/);
  });

  it('signs the Soroban authorization preimage using the SDK reference helper vector', async () => {
    const service = createVaultSignService({ network: 'testnet' });
    const address = new Address(kp.publicKey()).toScAddress();
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address,
          nonce: xdr.Int64.fromString('7'),
          signatureExpirationLedger: 555,
          signature: xdr.ScVal.scvVoid(),
        })
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: address,
            functionName: 'transfer',
            args: [],
          })
        ),
        subInvocations: [],
      }),
    });
    const expected = await authorizeEntry(entry, kp, 555, Networks.TESTNET);

    const result = await service.signAuthEntry(entry.toXDR('base64'));

    expect(result.signedAuthEntry).toBe(expected.toXDR('base64'));
  const networkPassphrase = 'Test SDF Network ; September 2015';

  function buildInvocation(): xdr.SorobanAuthorizedInvocation {
    return new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: xdr.ScAddress.scAddressTypeContract(Buffer.alloc(32, 7)),
          functionName: 'transfer',
          args: [],
        })
      ),
      subInvocations: [],
    });
  }

  function buildAddressAuthEntry(expirationLedger = 12345): xdr.SorobanAuthorizationEntry {
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: xdr.ScAddress.scAddressTypeAccount(kp.xdrPublicKey()),
          nonce: xdr.Int64.fromString('987654321'),
          signatureExpirationLedger: expirationLedger,
          signature: xdr.ScVal.scvVoid(),
        })
      ),
      rootInvocation: buildInvocation(),
    });
  }

  it('signs the Soroban authorization preimage hash that stellar-sdk authorizes', async () => {
    const service = createVaultSignService({ network: 'testnet' });
    const entry = buildAddressAuthEntry();
    let referenceHash = Buffer.alloc(0);

    await authorizeEntry(
      entry,
      (preimage) => {
        referenceHash = hash(preimage.toXDR());
        return kp.sign(referenceHash);
      },
      12345,
      networkPassphrase
    );

    const result = await service.signAuthEntry(entry.toXDR('base64'));
    const expectedSignature = kp.sign(referenceHash);
    const actualSignature = Buffer.from(result.signedAuthEntry, 'base64');

    expect(referenceHash.length).toBeGreaterThan(0);
    expect(result.signedAuthEntry).toBe(expectedSignature.toString('base64'));
    expect(actualSignature.equals(expectedSignature)).toBe(true);
    expect(kp.verify(referenceHash, actualSignature)).toBe(true);
  });

  it('rejects auth entries without address credentials', async () => {
    const service = createVaultSignService({ network: 'testnet' });
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: buildInvocation(),
    });

    await expect(service.signAuthEntry(entry.toXDR('base64'))).rejects.toThrow(
      'Unsupported auth entry credentials'
    );
  });
});
