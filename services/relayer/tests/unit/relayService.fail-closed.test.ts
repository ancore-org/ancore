jest.mock('@ancore/account-abstraction', () => ({
  getSessionKey: jest.fn(),
}));

import express from 'express';
import request from 'supertest';
import { getSessionKey } from '@ancore/account-abstraction';
import { createValidateRelayHandler } from '../../src/handlers/validateRelay';
import { RelayService } from '../../src/services/relayService';
import type { RelayExecuteRequest, SignatureServiceContract } from '../../src/types';
import type { NonceStore } from '../../src/store/nonceStore';

const mockedGetSessionKey = jest.mocked(getSessionKey);

function makeRequest(): RelayExecuteRequest {
  return {
    sessionKey: 'a'.repeat(64),
    operation: 'relay_execute',
    parameters: { accountAddress: 'GABC' },
    signature: 'b'.repeat(128),
    nonce: 1,
  };
}

describe('RelayService session-key lookup', () => {
  it('fails closed when the on-chain lookup is unavailable', async () => {
    mockedGetSessionKey.mockRejectedValueOnce(new Error('RPC unavailable'));
    const signatureService: SignatureServiceContract = { verify: jest.fn().mockReturnValue(true) };
    const service = new RelayService(signatureService);

    const result = await service.validateRelay(makeRequest());

    expect(result).toEqual({
      valid: false,
      error: {
        code: 'INVALID_SIGNATURE',
        message: 'Session key verification unavailable: RPC unavailable',
      },
    });
    expect(signatureService.verify).not.toHaveBeenCalled();
  });
});

describe('RelayService nonce storage failures', () => {
  function makeThrowingNonceStore(message = 'connect ECONNREFUSED 127.0.0.1:5432'): NonceStore {
    return {
      assertFresh: jest.fn().mockRejectedValue(new Error(message)),
      reserve: jest.fn().mockRejectedValue(new Error(message)),
      release: jest.fn(),
      track: jest.fn(),
      clearExpired: jest.fn(),
    };
  }

  function makeService(nonceStore: NonceStore): RelayService {
    const signatureService: SignatureServiceContract = { verify: jest.fn().mockReturnValue(true) };
    return new RelayService(
      signatureService,
      undefined,
      undefined,
      undefined,
      { useMockSubmission: true },
      nonceStore
    );
  }

  it('reports nonce storage failures as INTERNAL_ERROR without a replay audit event', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const nonceStore = makeThrowingNonceStore();
    const service = makeService(nonceStore);

    try {
      const result = await service.validateRelay(makeRequest(), { clientIp: '203.0.113.10' });

      expect(result).toEqual({
        valid: false,
        error: { code: 'INTERNAL_ERROR', message: 'Internal storage error' },
      });
      expect(nonceStore.assertFresh).toHaveBeenCalledWith('a'.repeat(64), 1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('NONCE_REPLAY_DETECTED');
      expect(JSON.stringify(errorLog.mock.calls)).toContain('NONCE_STORAGE_ERROR');
      expect(JSON.stringify(errorLog.mock.calls)).toContain('ECONNREFUSED');
      expect(JSON.stringify(errorLog.mock.calls)).toContain('aaaa\u2026aaaa');
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('a'.repeat(64));
    } finally {
      warn.mockRestore();
      errorLog.mockRestore();
    }
  });

  it('returns HTTP 500 with INTERNAL_ERROR when the nonce store connection fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const service = makeService(makeThrowingNonceStore());
    const app = express();
    app.use(express.json());
    app.post('/relay/validate', createValidateRelayHandler(service));

    try {
      const response = await request(app).post('/relay/validate').send(makeRequest());

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        valid: false,
        error: { code: 'INTERNAL_ERROR', message: 'Internal storage error' },
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain('NONCE_REPLAY_DETECTED');
    } finally {
      warn.mockRestore();
      errorLog.mockRestore();
    }
  });
});
