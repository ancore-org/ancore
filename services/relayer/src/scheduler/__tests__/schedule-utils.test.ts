import { computeNextRunAt, formatFrequencyLabel, isDue } from '../schedule-utils';

describe('schedule-utils', () => {
  it('computes next daily run', () => {
    const from = new Date('2026-05-27T12:00:00.000Z');
    const next = computeNextRunAt(from, 'daily');
    expect(next?.toISOString()).toBe('2026-05-28T12:00:00.000Z');
  });

  it('returns null for one-time schedules', () => {
    const from = new Date('2026-05-27T12:00:00.000Z');
    expect(computeNextRunAt(from, 'once')).toBeNull();
  });

  it('respects endAt for recurring schedules', () => {
    const from = new Date('2026-05-27T12:00:00.000Z');
    const endAt = new Date('2026-05-28T00:00:00.000Z');
    expect(computeNextRunAt(from, 'daily', endAt)).toBeNull();
  });

  it('detects due schedules', () => {
    expect(isDue('2026-01-01T00:00:00.000Z', new Date('2026-05-27T00:00:00.000Z'))).toBe(true);
    expect(isDue('2099-01-01T00:00:00.000Z', new Date('2026-05-27T00:00:00.000Z'))).toBe(false);
  });

  it('formats frequency labels', () => {
    expect(formatFrequencyLabel('monthly')).toBe('Monthly');
  });

  describe('monthly recurrence day clamping', () => {
    it('clamps Jan 31 to Feb 28 in a non-leap year instead of overflowing to March', () => {
      const from = new Date('2025-01-31T12:00:00.000Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2025-02-28T12:00:00.000Z');
    });

    it('clamps Jan 31 to Feb 29 in a leap year', () => {
      const from = new Date('2028-01-31T12:00:00.000Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2028-02-29T12:00:00.000Z');
    });

    it('clamps a 31st-of-the-month schedule to the 30th for 30-day months', () => {
      const from = new Date('2026-05-31T12:00:00.000Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2026-06-30T12:00:00.000Z');
    });

    it('does not clamp when the day-of-month exists in the next month', () => {
      const from = new Date('2026-01-15T12:00:00.000Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2026-02-15T12:00:00.000Z');
    });


    it('clamps March 31 to April 30', () => {
      const from = new Date('2026-03-31T12:00:00.000Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2026-04-30T12:00:00.000Z');
    });

    it('preserves the UTC time across a leap-day month boundary', () => {
      const from = new Date('2028-01-31T23:45:12.345Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2028-02-29T23:45:12.345Z');
    });

    it('does not mutate the original date when clamping a month end', () => {
      const from = new Date('2025-01-31T12:00:00.000Z');
      computeNextRunAt(from, 'monthly');
      expect(from.toISOString()).toBe('2025-01-31T12:00:00.000Z');
    });

    it('returns null when a clamped monthly run would exceed endAt', () => {
      const from = new Date('2025-01-31T12:00:00.000Z');
      const endAt = new Date('2025-02-28T11:59:59.999Z');
      expect(computeNextRunAt(from, 'monthly', endAt)).toBeNull();
    });

    it('rolls over the year correctly for a December run', () => {
      const from = new Date('2026-12-31T12:00:00.000Z');
      const next = computeNextRunAt(from, 'monthly');
      expect(next?.toISOString()).toBe('2027-01-31T12:00:00.000Z');
    });

    it('keeps a Jan 31 anchor after the February clamp', () => {
      const anchor = new Date('2025-01-31T12:00:00.000Z');
      const february = computeNextRunAt(anchor, 'monthly', undefined, anchor);
      expect(february?.toISOString()).toBe('2025-02-28T12:00:00.000Z');

      const march = computeNextRunAt(
        february as Date,
        'monthly',
        undefined,
        anchor
      );
      expect(march?.toISOString()).toBe('2025-03-31T12:00:00.000Z');
    });

    it('accepts an explicit anchor day number', () => {
      const february = new Date('2025-02-28T12:00:00.000Z');
      const march = computeNextRunAt(february, 'monthly', undefined, 31);
      expect(march?.toISOString()).toBe('2025-03-31T12:00:00.000Z');
    });

    it('preserves a Feb 29 anchor across non-leap and leap years', () => {
      const anchor = new Date('2024-02-29T09:00:00.000Z');

      const february2028 = computeNextRunAt(
        new Date('2028-01-29T09:00:00.000Z'),
        'monthly',
        undefined,
        anchor
      );
      expect(february2028?.toISOString()).toBe('2028-02-29T09:00:00.000Z');

      const march = computeNextRunAt(
        new Date('2025-02-28T09:00:00.000Z'),
        'monthly',
        undefined,
        anchor
      );
      expect(march?.toISOString()).toBe('2025-03-29T09:00:00.000Z');

      const nonLeapFebruary = computeNextRunAt(
        new Date('2025-01-29T09:00:00.000Z'),
        'monthly',
        undefined,
        anchor
      );
      expect(nonLeapFebruary?.toISOString()).toBe('2025-02-28T09:00:00.000Z');
    });
  });

  describe('drift-free anchoring and outage catch-up', () => {
    it('anchors daily next run on the scheduled time regardless of execution lag', () => {
      const scheduled = new Date('2026-05-01T09:00:00.000Z');
      const executedAt = new Date('2026-05-01T09:00:37.000Z');
      const next = computeNextRunAt(scheduled, 'daily', undefined, scheduled, executedAt);
      expect(next?.toISOString()).toBe('2026-05-02T09:00:00.000Z');
    });

    it('anchors weekly next run on the scheduled time regardless of execution lag', () => {
      const scheduled = new Date('2026-05-01T09:00:00.000Z');
      const executedAt = new Date('2026-05-01T09:15:42.000Z');
      const next = computeNextRunAt(scheduled, 'weekly', undefined, scheduled, executedAt);
      expect(next?.toISOString()).toBe('2026-05-08T09:00:00.000Z');
    });

    it('anchors monthly next run on the scheduled time regardless of execution lag', () => {
      const scheduled = new Date('2026-05-01T09:00:00.000Z');
      const executedAt = new Date('2026-05-01T10:22:11.000Z');
      const next = computeNextRunAt(scheduled, 'monthly', undefined, scheduled, executedAt);
      expect(next?.toISOString()).toBe('2026-06-01T09:00:00.000Z');
    });

    it('catches up past missed daily periods after an outage so nextRunAt is strictly after now', () => {
      const scheduled = new Date('2026-05-01T09:00:00.000Z');
      const now = new Date('2026-05-04T09:00:37.000Z'); // 3 days + 37s outage
      const next = computeNextRunAt(scheduled, 'daily', undefined, scheduled, now);
      expect(next?.toISOString()).toBe('2026-05-05T09:00:00.000Z');
      expect(next!.getTime()).toBeGreaterThan(now.getTime());
    });

    it('catches up past missed weekly periods after an outage', () => {
      const scheduled = new Date('2026-05-01T09:00:00.000Z');
      const now = new Date('2026-05-16T09:00:00.000Z'); // > 2 weeks later
      const next = computeNextRunAt(scheduled, 'weekly', undefined, scheduled, now);
      expect(next?.toISOString()).toBe('2026-05-22T09:00:00.000Z');
      expect(next!.getTime()).toBeGreaterThan(now.getTime());
    });

    it('catches up past missed monthly periods after an outage without losing anchor day', () => {
      const scheduled = new Date('2025-01-31T09:00:00.000Z');
      const now = new Date('2025-03-10T09:00:00.000Z');
      const next = computeNextRunAt(scheduled, 'monthly', undefined, scheduled, now);
      expect(next?.toISOString()).toBe('2025-03-31T09:00:00.000Z');
      expect(next!.getTime()).toBeGreaterThan(now.getTime());
    });

    it('returns null when outage catch-up advances past endAt', () => {
      const scheduled = new Date('2026-05-01T09:00:00.000Z');
      const endAt = new Date('2026-05-03T09:00:00.000Z');
      const now = new Date('2026-05-04T09:00:00.000Z');
      expect(computeNextRunAt(scheduled, 'daily', endAt, scheduled, now)).toBeNull();
    });
  });
});
