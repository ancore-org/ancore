describe('native module declarations', () => {
  it('declares clipboard and haptic modules in package.json', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pkg = require('../../../package.json') as {
      dependencies?: Record<string, string>;
    };

    expect(pkg.dependencies?.['@react-native-clipboard/clipboard']).toBeDefined();
    expect(pkg.dependencies?.['react-native-haptic-feedback']).toBeDefined();
  });
});
