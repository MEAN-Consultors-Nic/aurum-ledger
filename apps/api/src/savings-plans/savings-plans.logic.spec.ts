import {
  contributionLegs,
  cycleProgress,
  normalizeDays,
  scheduleDates,
  splitPayout,
} from './savings-plans.logic';

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const iso = (dates: Date[]) =>
  dates.map(
    (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  );

describe('savings plan schedule', () => {
  it('clamps day 30 to the last day of February', () => {
    expect(normalizeDays([15, 30], 2027, 1)).toEqual([15, 28]);
    expect(normalizeDays([15, 30], 2028, 1)).toEqual([15, 29]);
  });

  it('generates the 15th and 30th from the start date, not before it', () => {
    const dates = scheduleDates({
      daysOfMonth: [15, 30],
      startDate: day(2026, 12, 20),
      from: day(2026, 12, 1),
      monthsAhead: 1,
    });
    expect(iso(dates)).toEqual(['2026-12-30', '2027-01-15', '2027-01-30']);
  });

  it('stops at the payout date', () => {
    const dates = scheduleDates({
      daysOfMonth: [15, 30],
      startDate: day(2026, 11, 1),
      payoutDate: day(2027, 1, 15),
      from: day(2026, 11, 1),
      monthsAhead: 6,
    });
    expect(iso(dates).at(-1)).toBe('2027-01-15');
    expect(dates).toHaveLength(5);
  });
});

describe('savings contribution legs', () => {
  it('keeps one currency untouched', () => {
    expect(
      contributionLegs({
        amount: 3000,
        planCurrency: 'NIO',
        fromCurrency: 'NIO',
        fxRate: 36.62,
      }),
    ).toEqual({ fromAmount: 3000, toAmount: 3000, exchangeRate: undefined });
  });

  it('debits the dollar equivalent of a córdoba plan and credits the exact plan amount', () => {
    expect(
      contributionLegs({
        amount: 3000,
        planCurrency: 'NIO',
        fromCurrency: 'USD',
        fxRate: 36.62,
      }),
    ).toEqual({ fromAmount: 81.92, toAmount: 3000, exchangeRate: 36.62 });
  });

  it('debits córdobas for a dollar plan paid from a córdoba account', () => {
    expect(
      contributionLegs({
        amount: 100,
        planCurrency: 'USD',
        fromCurrency: 'NIO',
        fxRate: 36,
      }),
    ).toEqual({ fromAmount: 3600, toAmount: 100, exchangeRate: 36 });
  });
});

describe('payout and progress', () => {
  it('books the excess over the balance as interest', () => {
    expect(splitPayout(80000, 72000)).toEqual({
      amount: 80000,
      interest: 8000,
      remaining: 0,
    });
  });

  it('leaves the rest in the savings account when less arrives', () => {
    expect(splitPayout(70000, 72000)).toEqual({
      amount: 70000,
      interest: 0,
      remaining: 2000,
    });
  });

  it('measures time elapsed in the cycle', () => {
    expect(
      cycleProgress(day(2026, 1, 1), day(2027, 1, 1), day(2026, 7, 2)),
    ).toBeCloseTo(0.5, 1);
    expect(cycleProgress(day(2026, 1, 1), null, day(2026, 7, 2))).toBeNull();
    expect(
      cycleProgress(day(2026, 1, 1), day(2027, 1, 1), day(2028, 1, 1)),
    ).toBe(1);
  });
});
