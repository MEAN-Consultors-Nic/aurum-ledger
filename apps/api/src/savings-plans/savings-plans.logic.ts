/**
 * Pure rules of the savings plans (no database), so they can be tested alone.
 *
 * Dates follow the rest of the app: the server's local calendar
 * (`new Date(year, monthIndex, day)`), like the recurring-expense and loan
 * schedules, so a contribution and the fortnight it falls in always agree.
 */
export type Currency = 'USD' | 'NIO';

export const round2 = (value: number) => Math.round(value * 100) / 100;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Days beyond the month's length (30 in February) land on its last day. */
export function normalizeDays(
  days: number[],
  year: number,
  monthIndex: number,
): number[] {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const clamped = days.map((day) =>
    Math.min(Math.max(Math.trunc(day), 1), daysInMonth),
  );
  return Array.from(new Set(clamped)).sort((a, b) => a - b);
}

/**
 * Every contribution date of a plan from `from`'s month up to `monthsAhead`
 * months later, never before the plan's start and never after its payout.
 */
export function scheduleDates(input: {
  daysOfMonth: number[];
  startDate: Date;
  payoutDate?: Date | null;
  from: Date;
  monthsAhead: number;
}): Date[] {
  const start = startOfDay(input.startDate);
  const end = input.payoutDate ? startOfDay(input.payoutDate) : null;
  const dates: Date[] = [];
  for (let offset = 0; offset <= input.monthsAhead; offset += 1) {
    const cursor = new Date(
      input.from.getFullYear(),
      input.from.getMonth() + offset,
      1,
    );
    for (const day of normalizeDays(
      input.daysOfMonth,
      cursor.getFullYear(),
      cursor.getMonth(),
    )) {
      const date = new Date(cursor.getFullYear(), cursor.getMonth(), day);
      if (date < start) continue;
      if (end && date > end) continue;
      dates.push(date);
    }
  }
  return dates;
}

/**
 * What leaves the paying account for a contribution expressed in the plan's
 * currency. A córdoba plan paid from a dollar account debits the dollar
 * equivalent at the global rate (córdobas per dollar); the savings account
 * always receives the plan amount exactly.
 */
export function contributionLegs(input: {
  amount: number;
  planCurrency: Currency;
  fromCurrency: Currency;
  fxRate: number;
}) {
  const { amount, planCurrency, fromCurrency, fxRate } = input;
  if (planCurrency === fromCurrency) {
    return {
      fromAmount: round2(amount),
      toAmount: round2(amount),
      exchangeRate: undefined as number | undefined,
    };
  }
  const fromAmount =
    fromCurrency === 'USD'
      ? round2(amount / fxRate)
      : round2(amount * fxRate);
  return { fromAmount, toAmount: round2(amount), exchangeRate: fxRate };
}

/** Time elapsed between the cycle start and the payout, 0..1. */
export function cycleProgress(
  cycleStart: Date,
  payoutDate: Date | undefined | null,
  now: Date,
): number | null {
  if (!payoutDate) return null;
  const start = startOfDay(cycleStart).getTime();
  const end = startOfDay(payoutDate).getTime();
  if (end <= start) return 1;
  const ratio = (now.getTime() - start) / (end - start);
  return Math.min(1, Math.max(0, ratio));
}

/** The savings account's balance after the payout is split into transfer and interest. */
export function splitPayout(received: number, balance: number) {
  const amount = round2(received);
  const interest = round2(Math.max(0, amount - balance));
  const remaining = round2(Math.max(0, balance - amount));
  return { amount, interest, remaining };
}
