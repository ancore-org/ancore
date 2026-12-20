import { copySecure } from '../secure-clipboard';

jest.mock(
  '@react-native-clipboard/clipboard',
  () => {
    throw new Error('Native clipboard module unavailable');
  },
  { virtual: true }
);

describe('secure clipboard unavailable', () => {
  it('rejects copySecure when the clipboard module cannot be loaded', async () => {
    await expect(copySecure('secret')).rejects.toThrow('Secure clipboard module is unavailable');
  });
});
