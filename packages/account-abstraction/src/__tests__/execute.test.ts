/**
 * Unit tests for execute integration.
 * Tests XDR encoding, contract execution, and error mapping.
 */

import { Address, xdr, nativeToScVal } from '@stellar/stellar-sdk';
import { AccountContract } from '../account-contract';
import {
  EXECUTE_SIGNING_DOMAIN_TAG,
  buildExecuteSigningPayload,
  encodeContractArgs,
  parseExecuteResult,
} from '../execute';
import { mapContractError } from '../errors';

describe('execute integration', () => {
  const contractId = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
  let contract: AccountContract;

  beforeEach(() => {
    contract = new AccountContract(contractId);
  });

  describe('encodeContractArgs', () => {
    it('should encode basic types', () => {
      const args = ['hello', 42, true, null];
      const encoded = encodeContractArgs(args);

      expect(encoded).toHaveLength(4);
      expect(encoded[0]).toEqual(nativeToScVal('hello'));
      expect(encoded[1]).toEqual(nativeToScVal(42));
      expect(encoded[2]).toEqual(nativeToScVal(true));
      expect(encoded[3]).toEqual(xdr.ScVal.scvVoid());
    });

    it('should encode arrays and objects', () => {
      const args = [[1, 2, 3], { key: 'value' }];
      const encoded = encodeContractArgs(args);

      expect(encoded).toHaveLength(2);
      expect(encoded[0]).toEqual(nativeToScVal([1, 2, 3]));
      expect(encoded[1]).toEqual(nativeToScVal({ key: 'value' }));
    });

    it('should handle undefined as void', () => {
      const args = [undefined];
      const encoded = encodeContractArgs(args);

      expect(encoded).toHaveLength(1);
      expect(encoded[0]).toEqual(xdr.ScVal.scvVoid());
    });

    it('should throw on encoding errors', () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;

      expect(() => encodeContractArgs([circular])).toThrow(/Converting circular structure to JSON/);
    });
  });

  describe('parseExecuteResult', () => {
    it('should parse basic types', () => {
      const stringVal = nativeToScVal('hello');
      const numberVal = nativeToScVal(42);
      const boolVal = nativeToScVal(true);

      expect(parseExecuteResult(stringVal)).toBe('hello');
      expect(parseExecuteResult(numberVal)).toBe(42n); // Numbers become BigInt
      expect(parseExecuteResult(boolVal)).toBe(true);
    });

    it('should parse complex types', () => {
      const arrayVal = nativeToScVal([1, 2, 3]);
      const objectVal = nativeToScVal({ key: 'value' });

      expect(parseExecuteResult(arrayVal)).toEqual([1n, 2n, 3n]); // Numbers become BigInt
      expect(parseExecuteResult(objectVal)).toEqual({ key: 'value' });
    });

    it('should throw on parsing errors', () => {
      const invalidScVal = {} as unknown as xdr.ScVal;

      expect(() => parseExecuteResult(invalidScVal)).toThrow(/Failed to parse contract result/);
    });
  });

  describe('buildExecuteSigningPayload', () => {
    const target = 'GAHG263T37V5SGDTTQSN4PFFBKP5P7PRV6V4GERDJETX7U6APOX67O6Y';

    it('encodes account address, domain tag, target, function, args, and nonce in order', () => {
      const args = [xdr.ScVal.scvVoid(), nativeToScVal(42)];
      const payload = buildExecuteSigningPayload({
        accountContract: contractId,
        to: target,
        functionName: 'transfer',
        args,
        nonce: 7,
      });

      const expected = Buffer.concat([
        new Address(contractId).toScVal().toXDR(),
        xdr.ScVal.scvSymbol(Buffer.from(EXECUTE_SIGNING_DOMAIN_TAG, 'utf8')).toXDR(),
        new Address(target).toScVal().toXDR(),
        xdr.ScVal.scvSymbol(Buffer.from('transfer', 'utf8')).toXDR(),
        xdr.ScVal.scvVec(args).toXDR(),
        xdr.ScVal.scvU64(new xdr.Uint64(BigInt(7))).toXDR(),
      ]);

      expect(payload.equals(expected)).toBe(true);
      expect(payload.toString('hex')).toBe(
        '00000012000000010000000000000000000000000000000000000000000000000000000000000001' +
          '0000000f00000011616e636f72655f657865637574655f7631000000000000120000000000000000' +
          '0e6d7b73dfebd918739c24de3ca50a9fd7fdf1afabc3122349277fd3c07bafef0000000f000000087' +
          '472616e736665720000001000000001000000020000000100000005000000000000002a00000005' +
          '0000000000000007'
      );
    });

    it('produces a different payload for a different account contract', () => {
      const otherContract = 'CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ';
      const args = [xdr.ScVal.scvVoid()];
      const payloadA = buildExecuteSigningPayload({
        accountContract: contractId,
        to: target,
        functionName: 'transfer',
        args,
        nonce: 7,
      });
      const payloadB = buildExecuteSigningPayload({
        accountContract: otherContract,
        to: target,
        functionName: 'transfer',
        args,
        nonce: 7,
      });

      expect(payloadA.equals(payloadB)).toBe(false);
    });
  });

  describe('error mapping integration', () => {
    it('should map contract-specific errors correctly', () => {
      const testCases = [
        { message: 'Already initialized', expectedError: 'AlreadyInitializedError' },
        { message: 'Not initialized', expectedError: 'NotInitializedError' },
        { message: 'Invalid nonce', expectedError: 'InvalidNonceError' },
        { message: 'unauthorized access', expectedError: 'UnauthorizedError' },
        { message: 'unknown error', expectedError: 'ContractInvocationError' },
      ];

      testCases.forEach(({ message, expectedError }) => {
        const mappedError = mapContractError(message, new Error(message));
        expect(mappedError.constructor.name).toBe(expectedError);
      });
    });
  });

  describe('AccountContract integration methods', () => {
    it('should have executeContract method', () => {
      expect(typeof contract.executeContract).toBe('function');
    });

    it('should have simulateExecute method', () => {
      expect(typeof contract.simulateExecute).toBe('function');
    });

    it('should build execute invocation correctly', () => {
      const invocation = contract.execute(
        'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
        'transfer',
        [
          nativeToScVal('GCKFBEIYTKP6RCZX6DSQF22OLNXY2SOGLVUQ6RGE4VW6HKPOLJZX6YTV'),
          nativeToScVal(1000),
        ],
        1
      );

      expect(invocation.method).toBe('execute');
      expect(invocation.args).toHaveLength(6);
    });
  });
});
