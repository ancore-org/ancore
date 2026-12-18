export interface EncryptedPayload {
  /** Payload format version (defaults to 1 when omitted on legacy payloads) */
  version?: number;
  /** PBKDF2 iteration count used for key derivation (defaults to v1 count when omitted) */
  iterations?: number;
  /** Base64-encoded Initialization Vector */
  iv: string;
  /** Base64-encoded Salt used for PBKDF2 */
  salt: string;
  /** Base64-encoded encrypted data (ciphertext + auth tag) */
  data: string;
}

export interface PlatformStorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface StorageAdapter {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface AccountData {
  privateKey: string;
  [key: string]: unknown;
}

export interface SessionKeysData {
  keys: Record<string, string>;
  [key: string]: unknown;
}
export interface RecentRecipient {
  address: string;
  name?: string;
  timestamp: number;
}

export interface RecentRecipientsData {
  recipients: RecentRecipient[];
}
