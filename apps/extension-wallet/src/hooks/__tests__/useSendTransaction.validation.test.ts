import { describe, expect, it } from 'vitest';
import { validateAmount, validateRecipientAddress } from '@/hooks/useSendTransaction';

describe('useSendTransaction validation', () => {
  it('rejects invalid recipient addresses', () => {
    expect(validateRecipientAddress('')).toBe('Recipient address or @username is required');
    expect(validateRecipientAddress('G123')).toBe('Invalid Stellar address');
  });

  it('accepts a valid stellar address or @username handle', () => {
    const valid = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
    expect(validateRecipientAddress(valid)).toBeUndefined();
    expect(validateRecipientAddress('@alice')).toBeUndefined();
    expect(validateRecipientAddress('@')).toBe('Enter a valid @username handle');
  });

  it('rejects malformed handles instead of treating them as addresses', () => {
    expect(validateRecipientAddress('@bad space')).toBe('Enter a valid @username handle');
    expect(validateRecipientAddress('@' + 'a'.repeat(32))).toBe('Enter a valid @username handle');
    expect(validateRecipientAddress('  @Alice  ')).toBeUndefined();
  });

  it('rejects invalid amounts', () => {
    expect(validateAmount('', 100)).toBe('Amount is required');
    expect(validateAmount('0', 100)).toBe('Amount must be greater than zero');
    expect(validateAmount('100.12345678', 200)).toBe('Too many decimal places (max 7)');
  });

  it('rejects overspending and accepts safe amount', () => {
    expect(validateAmount('15', 10)).toBe('Insufficient balance');
    expect(validateAmount('8.5', 10)).toBeUndefined();
  });

  it('rejects typed XLM amounts that leave less than the fee plus base reserve', () => {
    expect(validateAmount('10', 10)).toBe('Amount leaves less than the minimum reserve');
    // Balance minus fee (9.99999) still leaves less than the 1 XLM base reserve.
    expect(validateAmount('9.99999', 10)).toBe('Amount leaves less than the minimum reserve');
    // Balance minus reserve (9) leaves less than the fee plus base reserve.
    expect(validateAmount('9', 10)).toBe('Amount leaves less than the minimum reserve');
    // computeMaxSendable(10 - 0.00001 fee - 1 reserve) passes.
    expect(validateAmount('8.99999', 10)).toBeUndefined();
  });

  it('leaves non-XLM asset validation unchanged', () => {
    expect(validateAmount('10', 10, 7, { asset: 'USDC' })).toBeUndefined();
    expect(validateAmount('10.5', 10, 7, { asset: 'USDC' })).toBe('Insufficient balance');
  });
});
