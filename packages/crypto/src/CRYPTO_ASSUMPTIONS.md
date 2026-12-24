# Crypto assumptions

- Mnemonic generation only produces 12-word BIP39 phrases.
- Mnemonic import and derivation accept only normalized 12-word phrases in the standard wordlist casing.
- BIP39 passphrases are not supported; derivation always uses the bare mnemonic with the `mnemonic` salt prefix.
- Stellar key derivation uses the hardened path `m/44'/148'/{index}'`.
- Secret material encryption uses PBKDF2-SHA256 with 600,000 iterations (v2) and AES-256-GCM; legacy v1 payloads (100,000+ iterations) remain supported for decryption using their stored iteration count.
- Signature helpers only support Stellar Ed25519 transaction envelopes and raw message verification.
- Compare secret bytes, MAC tags, and derived keys with `timingSafeEqual` from `timing-safe.ts`; do not use `===` or short-circuiting array equality on sensitive material.

## Supported transaction envelope types

The `signTransaction` function only supports the following envelope types:

| Type                 | Description                                                  |
| -------------------- | ------------------------------------------------------------ |
| `Transaction`        | Standard Stellar transaction envelope containing operations. |
| `FeeBumpTransaction` | Envelope wrapping another transaction to increase the fee.   |

Other envelope types (e.g., `MuxedTransaction`, custom `TransactionEnvelope` variants) are not supported.
Attempting to sign an unsupported type will throw a descriptive error referencing this document.

# Unsupported scenarios

- 15, 18, 21, or 24-word public mnemonic validation through `validateMnemonic`.
- Hardware-wallet signing flows.
- Alternative key curves or derivation paths.
- User-provided BIP39 passphrases.
- Cross-chain signature formats or non-Stellar transaction encodings.
