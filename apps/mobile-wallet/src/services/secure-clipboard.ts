/**
 * Secure clipboard service.
 *
 * Copies a value to the system clipboard and schedules an automatic clear
 * after a configurable timeout (default 60 seconds).
 *
 * Freighter reference: SecureClipboardService auto-clears clipboard after
 * 60s for mnemonics, private keys, and wallet addresses.
 *
 * Use only for sensitive data: mnemonic words, private keys, wallet addresses.
 * Do NOT use for non-sensitive data like display names or URLs.
 */

type ClipboardApi = {
  setString: (value: string) => void | Promise<void>;
};

type ClipboardModuleNamespace = ClipboardApi & {
  default?: ClipboardApi;
};

let clipboardModule: ClipboardApi | null = null;
let activeTimer: ReturnType<typeof setTimeout> | null = null;

async function getClipboard(): Promise<ClipboardApi> {
  if (!clipboardModule) {
    let loaded: ClipboardModuleNamespace;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loaded = require('@react-native-clipboard/clipboard') as ClipboardModuleNamespace;
    } catch {
      throw new Error('Secure clipboard module is unavailable');
    }
    // The package exposes a default export; accept a flat namespace as well for
    // bundlers and test doubles that unwrap CommonJS modules.
    const clipboard = loaded.default ?? loaded;
    if (typeof clipboard.setString !== 'function') {
      throw new Error('Secure clipboard module is unavailable');
    }
    clipboardModule = clipboard;
  }
  return clipboardModule;
}

/**
 * Copy a sensitive value to the clipboard and schedule auto-clear.
 *
 * @param value - The string to copy (mnemonic, private key, wallet address)
 * @param clearAfterMs - Milliseconds before clipboard is cleared (default 60s)
 */
export async function copySecure(value: string, clearAfterMs = 60_000): Promise<void> {
  if (activeTimer !== null) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }

  const Clipboard = await getClipboard();
  await Clipboard.setString(value);

  activeTimer = setTimeout(async () => {
    activeTimer = null;
    try {
      await Clipboard.setString('');
    } catch {
      // Silently ignore clear failures — best-effort cleanup
    }
  }, clearAfterMs);
}

/**
 * Immediately clear the clipboard (e.g. on app background or navigation away).
 */
export async function clearClipboard(): Promise<void> {
  if (activeTimer !== null) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }

  const Clipboard = await getClipboard();
  try {
    await Clipboard.setString('');
  } catch {
    // Silently ignore
  }
}
