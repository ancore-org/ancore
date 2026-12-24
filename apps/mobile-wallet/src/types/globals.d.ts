/** React Native global flags available at runtime. */
declare const __DEV__: boolean;

/** Native clipboard module (optional — only available on device). */
declare module '@react-native-clipboard/clipboard' {
  const Clipboard: {
    setString(value: string): void;
    getString(): Promise<string>;
  };
  export default Clipboard;
}
