import { z } from 'zod';
import { validatePasswordStrength } from '@ancore/crypto';

/**
 * Stellar public key regex: starts with G, followed by 55 base32 chars (A-Z2-7)
 * Total 56 characters — matches the Stellar Ed25519 public key encoding.
 */
export const STELLAR_ADDRESS_REGEX = /^G[A-Z2-7]{55}$/;

/**
 * Returns true if the value is a valid Stellar public key.
 */
export function isStellarAddress(value: string): boolean {
  return STELLAR_ADDRESS_REGEX.test(value);
}

/**
 * Zod schema for a Stellar public key address.
 */
export const stellarAddressSchema = z
  .string()
  .min(1, 'Address is required')
  .refine(isStellarAddress, {
    message: 'Invalid Stellar address. Must start with G and be 56 characters.',
  });

const MAX_STELLAR_AMOUNT_STROOPS = 9_223_372_036_854_775_807n;
const STROOPS_PER_UNIT = 10_000_000n;

function isWithinStellarAmountLimit(value: string): boolean {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(value);
  if (!match) {
    return true;
  }
  const stroops = BigInt(match[1]) * STROOPS_PER_UNIT + BigInt(match[2]?.padEnd(7, '0') ?? '0');
  return stroops <= MAX_STELLAR_AMOUNT_STROOPS;
}

/**
 * Zod schema for a transaction amount.
 * Accepts decimal strings with up to 7 decimal places (Stellar precision).
 */
export const amountSchema = z
  .string()
  .min(1, 'Amount is required')
  .refine((val) => !isNaN(parseFloat(val)), { message: 'Amount must be a number' })
  .refine((val) => parseFloat(val) > 0, { message: 'Amount must be greater than zero' })
  .refine((val) => /^\d+(\.\d{1,7})?$/.test(val), {
    message: 'Too many decimal places (max 7)',
  })
  .refine(isWithinStellarAmountLimit, {
    message: 'Amount exceeds the maximum Stellar amount (922337203685.4775807)',
  });

/**
 * Returns the number of decimal places in a numeric string.
 * Returns 0 if the value has no decimal part.
 */
export function getDecimalPlaces(value: string): number {
  const match = value.match(/\.(\d+)$/);
  return match ? match[1].length : 0;
}

/**
 * Validates that an amount string does not exceed the asset's decimal precision.
 * Returns an error message if the precision is violated, or undefined if valid.
 *
 * @param value - The raw amount string entered by the user
 * @param decimals - The maximum decimal places allowed for the asset (e.g. 7 for XLM)
 */
export function validateAmountPrecision(value: string, decimals: number): string | undefined {
  if (!value || isNaN(parseFloat(value))) return undefined;
  const actual = getDecimalPlaces(value);
  if (actual > decimals) {
    return `Too many decimal places — ${decimals === 0 ? 'whole numbers only' : `max ${decimals}`}`;
  }
  return undefined;
}

/**
 * Parses an unsigned decimal amount, allowing surrounding whitespace and a
 * leading decimal point. Returns NaN for invalid input, including a trailing dot.
 */
export function parseAmount(value: string): number {
  const amount = value.trim();
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(amount) ? Number(amount) : NaN;
}

/**
 * Formats a number to a Stellar-safe decimal string (up to 7 decimal places).
 */
export function formatAmount(value: number, decimals = 7): string {
  const fixed = value.toFixed(decimals);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

/**
 * Zod schema for a wallet password.
 */
export const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password is too long')
  .refine(
    (val) => validatePasswordStrength(val).valid,
    (val) => ({
      message:
        validatePasswordStrength(val).reasons[0] ||
        'Password does not meet canonical strength requirements',
    })
  );

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  /** Tailwind text-color class */
  colorClass: string;
  /** 0–100 progress bar fill */
  percent: number;
}

const STRENGTH_LABELS: PasswordStrength['label'][] = [
  'Very Weak',
  'Weak',
  'Fair',
  'Strong',
  'Very Strong',
];

const STRENGTH_COLOR_CLASSES: string[] = [
  'text-destructive',
  'text-warning',
  'text-info',
  'text-primary',
  'text-success',
];

const STRENGTH_BG_CLASSES: string[] = [
  'bg-destructive',
  'bg-warning',
  'bg-info',
  'bg-primary',
  'bg-success',
];

/**
 * Returns a password strength score (0–4) and associated metadata.
 * Uses canonical @ancore/crypto validatePasswordStrength evaluation.
 */
export function getPasswordStrength(password: string): PasswordStrength & { bgClass: string } {
  if (!password) {
    return {
      score: 0,
      label: 'Very Weak',
      colorClass: STRENGTH_COLOR_CLASSES[0],
      bgClass: STRENGTH_BG_CLASSES[0],
      percent: 0,
    };
  }

  const result = validatePasswordStrength(password);

  let score: 0 | 1 | 2 | 3 | 4;

  if (!result.valid) {
    if (password.length < 8 || result.reasons.length >= 4) {
      score = 0;
    } else {
      score = 1;
    }
  } else {
    if (result.strength === 'strong') {
      score = 4;
    } else if (password.length >= 14) {
      score = 3;
    } else {
      score = 2;
    }
  }

  return {
    score,
    label: STRENGTH_LABELS[score],
    colorClass: STRENGTH_COLOR_CLASSES[score],
    bgClass: STRENGTH_BG_CLASSES[score],
    percent: (score / 4) * 100,
  };
}
