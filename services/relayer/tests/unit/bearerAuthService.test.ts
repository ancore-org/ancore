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

  it('rejects a token that repeats the Bearer prefix', async () => {
    await expect(authService.verifyToken(`Bearer ${secret}`)).rejects.toThrow('unauthorized');
  });

  it('throws an error when the token is incorrect', async () => {
    await expect(authService.verifyToken('wrong-token')).rejects.toThrow('unauthorized');
  });

  it('rejects a token with the same length but a different value', async () => {
    const sameLength = `${secret.slice(0, -1)}x`;
    await expect(authService.verifyToken(sameLength)).rejects.toThrow('unauthorized');
  });

  it('throws an error when the token is empty', async () => {
    await expect(authService.verifyToken('')).rejects.toThrow('unauthorized');
  });

  it('uses timingSafeEqual to compare token digests', async () => {
    const safeCompare = jest.spyOn(
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('node:crypto'),
      'timingSafeEqual'
    );
    await authService.verifyToken(secret);
    expect(safeCompare).toHaveBeenCalled();
    expect(safeCompare).toHaveBeenCalledWith(expect.any(Buffer), expect.any(Buffer));
    safeCompare.mockRestore();
  });

  it('gives each configured credential its own callerId', async () => {
    const multiClientAuth = new BearerAuthService({
      'client-a-secret': 'client-a',
      'client-b-secret': 'client-b',
    });

    await expect(multiClientAuth.verifyToken('client-a-secret')).resolves.toEqual({
      callerId: 'client-a',
    });
    await expect(multiClientAuth.verifyToken('client-b-secret')).resolves.toEqual({
      callerId: 'client-b',
    });
    await expect(multiClientAuth.verifyToken('client-c-secret')).rejects.toThrow('unauthorized');
  });

  it('accepts a credential list and rejects empty configurations', async () => {
    const listAuth = new BearerAuthService([
      { token: 'first-token', callerId: 'first' },
      { token: 'second-token', callerId: 'second' },
    ]);
    await expect(listAuth.verifyToken('second-token')).resolves.toEqual({ callerId: 'second' });
    expect(() => new BearerAuthService([])).toThrow('At least one bearer credential is required');
    expect(() => new BearerAuthService({ '': 'client' })).toThrow(
      'Bearer credential token must not be empty'
    );
  });
});
