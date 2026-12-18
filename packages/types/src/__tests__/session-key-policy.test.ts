import { isSessionKeyPolicy, isValidPermission } from '../guards';
import {
  MAX_SESSION_KEY_PERMISSION,
  MIN_SESSION_KEY_PERMISSION,
  SessionKeyPolicySchema,
} from '../session-key-policy';

describe('SessionKeyPolicySchema & guards (#1808)', () => {
  const fixedNow = 1_750_000_000_000;
  let originalDateNow: () => number;

  beforeEach(() => {
    originalDateNow = Date.now;
    Date.now = () => fixedNow;
  });

  afterEach(() => {
    Date.now = originalDateNow;
  });

  describe('permissions validation (1..15)', () => {
    test.each([1, 2, 3, 4, 8, 15])('accepts valid permission bitmask %i', (permissions) => {
      const policy = { expiresAt: fixedNow + 60_000, permissions };
      expect(SessionKeyPolicySchema.safeParse(policy).success).toBe(true);
      expect(isValidPermission(permissions)).toBe(true);
      expect(isSessionKeyPolicy(policy)).toBe(true);
    });

    test.each([0, -1, 16, 99, 1.5, MIN_SESSION_KEY_PERMISSION - 1, MAX_SESSION_KEY_PERMISSION + 1])(
      'rejects out-of-range or non-integer permission %p',
      (permissions) => {
        const policy = { expiresAt: fixedNow + 60_000, permissions };
        expect(SessionKeyPolicySchema.safeParse(policy).success).toBe(false);
        expect(isValidPermission(permissions)).toBe(false);
        expect(isSessionKeyPolicy(policy)).toBe(false);
      }
    );
  });

  describe('expiresAt future-timestamp validation', () => {
    test('accepts expiresAt strictly in the future', () => {
      const policy = { expiresAt: fixedNow + 1, permissions: 1 };
      expect(SessionKeyPolicySchema.safeParse(policy).success).toBe(true);
      expect(isSessionKeyPolicy(policy)).toBe(true);
    });

    test.each([1, 0, -1, fixedNow - 1000, fixedNow])(
      'rejects non-future or already-expired expiresAt=%p',
      (expiresAt) => {
        const policy = { expiresAt, permissions: 1 };
        const parsed = SessionKeyPolicySchema.safeParse(policy);
        expect(parsed.success).toBe(false);
        expect(isSessionKeyPolicy(policy)).toBe(false);
      }
    );
  });
});
