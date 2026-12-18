/**
 * Policy parameters for dApp-initiated session key requests (issue #873).
 */

import { z } from 'zod';

/** Minimum valid session key permission bitmask (at least one permission bit set). */
export const MIN_SESSION_KEY_PERMISSION = 1;

/** Maximum valid 4-bit session key permission bitmask (`0b1111` = 15). */
export const MAX_SESSION_KEY_PERMISSION = 15;

/**
 * Zod schema for SessionKeyPolicy runtime validation.
 * - expiresAt must be a positive integer strictly in the future (Unix timestamp in ms)
 * - permissions must be an integer bitmask in the range 1..15
 * - allowedContracts is an optional array of C-address strings
 * - maxAmountPerCall is an optional numeric string
 */
export const SessionKeyPolicySchema = z.object({
  expiresAt: z
    .number()
    .int()
    .positive('expiresAt must be a positive integer (Unix timestamp in ms)')
    .refine((ts) => ts > Date.now(), {
      message: 'expiresAt must be a future Unix timestamp in ms',
    }),
  permissions: z
    .number()
    .int('permissions must be an integer bitmask')
    .min(
      MIN_SESSION_KEY_PERMISSION,
      `permissions must be between ${MIN_SESSION_KEY_PERMISSION} and ${MAX_SESSION_KEY_PERMISSION}`
    )
    .max(
      MAX_SESSION_KEY_PERMISSION,
      `permissions must be between ${MIN_SESSION_KEY_PERMISSION} and ${MAX_SESSION_KEY_PERMISSION}`
    ),
  allowedContracts: z
    .array(z.string().regex(/^C[A-Z0-9]{55}$/, 'Invalid contract C-address'))
    .optional(),
  maxAmountPerCall: z
    .string()
    .regex(/^\d+(\.\d+)?$/, 'maxAmountPerCall must be a numeric string')
    .optional(),
});

export type SessionKeyPolicyFromSchema = z.infer<typeof SessionKeyPolicySchema>;

/** Policy parameters for dApp-initiated session key requests (issue #873). */
export interface SessionKeyPolicy {
  /** Unix timestamp (ms) when the session key expires. */
  expiresAt: number;
  /** Permission bitmask matching on-chain session key permissions. */
  permissions: number;
  /** Optional contract allowlist (C-addresses). */
  allowedContracts?: string[];
  /** Optional per-call spend cap (stroops / smallest unit string). */
  maxAmountPerCall?: string;
}

export interface RequestSessionKeyResult {
  publicKey: string;
  expiresAt: number;
}
