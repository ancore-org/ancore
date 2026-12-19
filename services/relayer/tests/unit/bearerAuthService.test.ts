import { BearerAuthService } from '../../src/services/bearerAuthService';

describe('BearerAuthService', () => {
  const secret = 'super-secret-token';
  let authService: BearerAuthService;

  beforeEach(() => {
    authService = new BearerAuthService(secret);
  });

  it('verifies token successfully when it matches the secret', async () => {
    const result = await authService.verifyToken(secret);
    expect(result).toEqual({ callerId: 'relay-client' });
  });

  it('verifies token successfully when it includes Bearer prefix', async () => {
    const result = await authService.verifyToken(`Bearer ${secret}`);
    expect(result).toEqual({ callerId: 'relay-client' });
  });

  it('throws an error when the token is incorrect', async () => {
    await expect(authService.verifyToken('wrong-token')).rejects.toThrow('unauthorized');
  });

  it('throws an error when the token is empty', async () => {
    await expect(authService.verifyToken('')).rejects.toThrow('unauthorized');
  });

  it('rejects a token with the correct length but wrong value', async () => {
    const sameLengthWrong = 'x'.repeat(secret.length);
    expect(sameLengthWrong).toHaveLength(secret.length);
    await expect(authService.verifyToken(sameLengthWrong)).rejects.toThrow('unauthorized');
  });

  it('rejects the double-prefixed Bearer form', async () => {
    await expect(authService.verifyToken(`Bearer Bearer ${secret}`)).rejects.toThrow('unauthorized');
  });

  it('exercises the timing-safe comparison path for correct and same-length wrong tokens', async () => {
    const correct = await authService.verifyToken(secret);
    expect(correct).toEqual({ callerId: 'relay-client' });

    const sameLengthWrong = 'y'.repeat(secret.length);
    await expect(authService.verifyToken(sameLengthWrong)).rejects.toThrow('unauthorized');
  });

  describe('with multiple configured clients', () => {
    const clients = [
      { token: 'client-one-token', callerId: 'client-one' },
      { token: 'client-two-token', callerId: 'client-two' },
    ];
    let multiClientService: BearerAuthService;

    beforeEach(() => {
      multiClientService = new BearerAuthService(clients);
    });

    it('maps each credential to its own callerId', async () => {
      const first = await multiClientService.verifyToken('client-one-token');
      const second = await multiClientService.verifyToken('client-two-token');

      expect(first).toEqual({ callerId: 'client-one' });
      expect(second).toEqual({ callerId: 'client-two' });
      expect(first.callerId).not.toEqual(second.callerId);
    });

    it('accepts the Bearer prefix for a configured client', async () => {
      const result = await multiClientService.verifyToken('Bearer client-one-token');
      expect(result).toEqual({ callerId: 'client-one' });
    });

    it('rejects a same-length wrong token for a configured client', async () => {
      const sameLengthWrong = 'z'.repeat('client-one-token'.length);
      await expect(multiClientService.verifyToken(sameLengthWrong)).rejects.toThrow('unauthorized');
    });

    it('rejects the double-prefixed Bearer form for a configured client', async () => {
      await expect(multiClientService.verifyToken('Bearer Bearer client-one-token')).rejects.toThrow(
        'unauthorized'
      );
    });

    it('rejects empty and unknown tokens', async () => {
      await expect(multiClientService.verifyToken('')).rejects.toThrow('unauthorized');
      await expect(multiClientService.verifyToken('unknown-token')).rejects.toThrow('unauthorized');
    });
  });
});