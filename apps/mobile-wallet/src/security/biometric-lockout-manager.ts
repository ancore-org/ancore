import {
  BIOMETRIC_MAX_ATTEMPTS,
  LOCKOUT_DURATION_MS,
  LOCKOUT_STORAGE_KEY,
  DEFAULT_LOCKOUT_STATE,
  type BiometricFailureReason,
  type BiometricLockoutState,
} from './biometric-lockout.types';

export interface ISecureStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class BiometricLockoutManager {
  private state: BiometricLockoutState = { ...DEFAULT_LOCKOUT_STATE };
  private storage: ISecureStorage;

  constructor(storage: ISecureStorage) {
    this.storage = storage;
  }

  // Lifecycle
  async initialize(): Promise<void> {
    const raw = await this.storage.getItem(LOCKOUT_STORAGE_KEY);
    if (raw) {
      let persisted: BiometricLockoutState;
      try {
        const candidate: unknown = JSON.parse(raw);
        // Basic shape validation
        if (
          !candidate ||
          typeof candidate !== 'object' ||
          typeof (candidate as BiometricLockoutState).failedAttempts !== 'number' ||
          typeof (candidate as BiometricLockoutState).permanentlyLocked !== 'boolean' ||
          ((candidate as BiometricLockoutState).lockedUntil !== null &&
            typeof (candidate as BiometricLockoutState).lockedUntil !== 'number')
        ) {
          throw new Error('Invalid state shape');
        }
        persisted = candidate as BiometricLockoutState;
      } catch {
        // Corrupt state: reset to safe default
        await this.reset();
        return;
      }

      this.state = persisted;
      // Storage errors here must propagate; they are not evidence of corruption.
      if (this.isTimedLockoutExpired()) {
        await this.clearTimedLockout();
      }
    }
  }

  // State Accessors
  getState(): Readonly<BiometricLockoutState> {
    return { ...this.state };
  }

  isLocked(): boolean {
    if (this.state.permanentlyLocked) return true;
    if (this.state.lockedUntil !== null) {
      if (Date.now() < this.state.lockedUntil) return true;
      // Expired; will be cleared lazily
    }
    return false;
  }

  isTemporarilyLocked(): boolean {
    return this.state.lockedUntil !== null && Date.now() < this.state.lockedUntil;
  }

  remainingLockoutMs(): number {
    if (!this.state.lockedUntil) return 0;
    return Math.max(0, this.state.lockedUntil - Date.now());
  }

  isPermanentlyLocked(): boolean {
    return this.state.permanentlyLocked;
  }

  // Failure Recording
  async recordFailure(reason: BiometricFailureReason): Promise<BiometricLockoutState> {
    if (this.isTimedLockoutExpired()) {
      await this.clearTimedLockout();
    }

    if (reason === 'LOCKOUT_PERMANENT') {
      return this.setPermanentLockout(reason);
    }

    if (reason === 'LOCKOUT') {
      // OS-level temporary lockout — align our state with it
      return this.setTimedLockout(reason);
    }

    if (reason === 'USER_CANCEL') {
      // User-initiated cancel: do not count as a failure attempt
      return this.getState() as BiometricLockoutState;
    }

    // Genuine authentication failure
    this.state = {
      ...this.state,
      failedAttempts: this.state.failedAttempts + 1,
      lastFailureReason: reason,
    };

    if (this.state.failedAttempts >= BIOMETRIC_MAX_ATTEMPTS) {
      return this.setTimedLockout(reason);
    }

    await this.persist();
    return this.getState() as BiometricLockoutState;
  }

  // Success Handling

  async recordSuccess(): Promise<void> {
    await this.reset();
  }

  // Reset / Clear
  async reset(): Promise<void> {
    this.state = { ...DEFAULT_LOCKOUT_STATE };
    await this.storage.removeItem(LOCKOUT_STORAGE_KEY);
  }

  // Private Helpers
  private async setTimedLockout(reason: BiometricFailureReason): Promise<BiometricLockoutState> {
    this.state = {
      ...this.state,
      lockedUntil: Date.now() + LOCKOUT_DURATION_MS,
      lastFailureReason: reason,
    };
    await this.persist();
    return this.getState() as BiometricLockoutState;
  }

  private async setPermanentLockout(
    reason: BiometricFailureReason
  ): Promise<BiometricLockoutState> {
    this.state = {
      ...this.state,
      permanentlyLocked: true,
      lockedUntil: null,
      lastFailureReason: reason,
    };
    await this.persist();
    return this.getState() as BiometricLockoutState;
  }

  private async clearTimedLockout(): Promise<void> {
    this.state = {
      ...this.state,
      failedAttempts: 0,
      lockedUntil: null,
      lastFailureReason: null,
    };
    await this.persist();
  }

  private isTimedLockoutExpired(): boolean {
    return this.state.lockedUntil !== null && Date.now() >= this.state.lockedUntil;
  }

  private async persist(): Promise<void> {
    await this.storage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify(this.state));
  }
}
