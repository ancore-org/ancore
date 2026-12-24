import fs from 'fs';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const AI_AGENT_API_KEY_ENV = 'VITE_AI_AGENT_API_KEY';

/**
 * Vite inlines every VITE_* variable into the built bundle, so a service
 * credential named VITE_AI_AGENT_API_KEY would be readable by anyone who
 * installs the extension. Fail extension builds when it is configured.
 */
export function assertNoExtensionAiAgentKey(value: string | undefined): void {
  if (value) {
    throw new Error(
      `${AI_AGENT_API_KEY_ENV} must not be set for extension builds because Vite would ` +
        'inline the secret into the bundle. Route ai-agent requests through a backend proxy.'
    );
  }
}

/**
 * Fails the build if the popup HTML output contains inline scripts or
 * inline event handlers, which would be blocked by the extension CSP.
 */
function cspInlineScriptGuard(): Plugin {
  return {
    name: 'csp-inline-script-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      const inlineScriptRe = /<script(?![^>]*\bsrc=)[^>]*>/i;
      const inlineHandlerRe = /\bon\w+\s*=/i;
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (!fileName.endsWith('.html')) continue;
        const source = chunk.type === 'asset' ? String(chunk.source) : '';
        if (inlineScriptRe.test(source) || inlineHandlerRe.test(source)) {
          this.error(
            `CSP violation: "${fileName}" contains an inline script or event handler. ` +
              'Move all scripts to external files to comply with the extension CSP.'
          );
        }
      }
    },
  };
}

/**
 * Fails the build if the AI-agent API key is present in the environment or
 * ends up inlined into any emitted bundle chunk. The key must never ship
 * inside the extension; requests go through a backend that holds the secret.
 */
function aiAgentApiKeyGuard(): Plugin {
  return {
    name: 'ai-agent-api-key-guard',
    apply: 'build',
    buildStart() {
      const key = process.env.VITE_AI_AGENT_API_KEY;
      if (key && key.trim().length > 0) {
        this.error(
          'VITE_AI_AGENT_API_KEY must not be set for the extension build. ' +
            'The AI-agent API key is a server-side secret and must never be inlined into the bundle.'
        );
      }
    },
    generateBundle(_options, bundle) {
      const key = process.env.VITE_AI_AGENT_API_KEY;
      if (!key || key.trim().length === 0) return;
      for (const [fileName, chunk] of Object.entries(bundle)) {
        const source =
          chunk.type === 'asset'
            ? String(chunk.source)
            : chunk.type === 'chunk'
              ? chunk.code
              : '';
        if (source.includes(key)) {
          this.error(
            `Secret leak: VITE_AI_AGENT_API_KEY value was found in emitted file "${fileName}".`
          );
        }
      }
    },
  };
}

function manifestPlugin(): Plugin {
  return {
    name: 'extension-manifest',
    apply: 'build',
    generateBundle() {
      const source = fs.readFileSync(path.resolve(__dirname, 'manifest.json'), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source,
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const env = loadEnv(mode, __dirname, 'VITE_');
    assertNoExtensionAiAgentKey(env[AI_AGENT_API_KEY_ENV]);
  }

  const aliases: Record<string, string> = {
    '@': path.resolve(__dirname, './src'),
    '@ancore/core-sdk': path.resolve(__dirname, '../../packages/core-sdk/src/index.ts'),
    '@ancore/types': path.resolve(__dirname, '../../packages/types/src/index.ts'),
    '@ancore/wallet-shared': path.resolve(__dirname, '../../packages/wallet-shared/src/index.ts'),
    'ed25519-hd-key': path.resolve(__dirname, './src/stubs/ed25519-hd-key.ts'),
    buffer: 'buffer',
  };

  // Browser-dev preview cannot use real WebHID; production extension builds need the real module.
  if (mode === 'development') {
    aliases['@ledgerhq/hw-transport-webhid'] = path.resolve(
      __dirname,
      './src/stubs/ledger-transport.ts'
    );
  }

  return {
    plugins: [react(), cspInlineScriptGuard(), aiAgentApiKeyGuard(), manifestPlugin()],
    publicDir: 'public',
    define: {
      'import.meta.env.VITE_RELAYER_URL': JSON.stringify(
        process.env.VITE_RELAYER_URL ?? 'http://localhost:3000'
      ),
      'process.env.NODE_ENV': JSON.stringify('development'),
      'process.browser': true,
      'process.version': JSON.stringify('v20.0.0'),
      'process.versions': JSON.stringify({ node: '20.0.0' }),
      global: 'globalThis',
    },
    optimizeDeps: {
      // Force eager pre-bundling so these are ready before the first request that
      // needs them (e.g. clicking "Create wallet"). Left to lazy/on-demand discovery,
      // Vite can serve that first request mid-optimization and throw "Buffer is not
      // defined" from the not-yet-patched bip39 chunk.
      include: ['bip39', '@noble/hashes/hmac', '@noble/hashes/sha2', 'buffer'],
      exclude: ['ed25519-hd-key', '@ledgerhq/hw-transport-webhid'],
      esbuildOptions: {
        define: {
          global: 'globalThis',
          'process.env.NODE_ENV': '"development"',
          'process.browser': 'true',
          'process.version': '"v20.0.0"',
        },
      },
    },
    resolve: {
      alias: aliases,
    },
    css: {
      postcss: './postcss.config.js',
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          'popup/index': path.resolve(__dirname, 'src/popup/index.html'),
          background: path.resolve(__dirname, 'src/background/service-worker.ts'),
          'content-script/content-script': path.resolve(__dirname, 'src/content-script/index.ts'),
          'sidepanel/index': path.resolve(__dirname, 'src/sidepanel/index.html'),
        },
        output: {
          entryFileNames: (chunkInfo) => {
            if (chunkInfo.name === 'background') {
              return 'background/service-worker.js';
            }
            if (chunkInfo.name === 'content-script/content-script') {
              return 'content-script/content-script.js';
            }
            return 'assets/[name]-[hash].js';
          },
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
});
