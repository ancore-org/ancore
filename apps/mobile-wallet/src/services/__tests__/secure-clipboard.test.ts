import { copySecure, clearClipboard } from '../secure-clipboard';

const mockSetString = jest.fn<Promise<void>, [string]>();
const mockGetString = jest.fn<Promise<string>, []>();

jest.mock(
  '@react-native-clipboard/clipboard',
  () => ({
    __esModule: true,
    default: {
      setString: (...args: [string]) => mockSetString(...args),
      getString: (...args: []) => mockGetString(...args),
    },
  }),
  { virtual: true }
);

describe('copySecure', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockSetString.mockResolvedValue(undefined);
    mockGetString.mockResolvedValue('');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('copies value to clipboard and clears after 60s by default', async () => {
    await copySecure('test mnemonic');

    expect(mockSetString).toHaveBeenCalledWith('test mnemonic');
    await jest.advanceTimersByTimeAsync(59_999);
    expect(mockSetString).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockSetString).toHaveBeenLastCalledWith('');
  });

  it('clears clipboard after custom timeout', async () => {
    await copySecure('secret key', 10_000);

    expect(mockSetString).toHaveBeenCalledWith('secret key');
    await jest.advanceTimersByTimeAsync(10_000);
    expect(mockSetString).toHaveBeenLastCalledWith('');
  });

  it('cancels pending timer when copySecure is called repeatedly', async () => {
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');

    await copySecure('secret A', 60_000);
    await jest.advanceTimersByTimeAsync(10_000);
    await copySecure('secret B', 60_000);

    expect(clearTimeoutSpy).toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(50_000);
    expect(mockSetString).not.toHaveBeenCalledWith('');
    await jest.advanceTimersByTimeAsync(10_000);
    expect(mockSetString).toHaveBeenLastCalledWith('');
    clearTimeoutSpy.mockRestore();
  });

  it('rejects without scheduling a clear when setString fails', async () => {
    mockSetString.mockRejectedValueOnce(new Error('clipboard write failed'));

    await expect(copySecure('secret')).rejects.toThrow('clipboard write failed');
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('clearClipboard', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockSetString.mockResolvedValue(undefined);
    mockGetString.mockResolvedValue('');
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('clears clipboard immediately without throwing and cancels pending timers', async () => {
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    await copySecure('secret', 60_000);

    await expect(clearClipboard()).resolves.toBeUndefined();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(mockSetString).toHaveBeenLastCalledWith('');
    expect(jest.getTimerCount()).toBe(0);
    clearTimeoutSpy.mockRestore();
  });
});
