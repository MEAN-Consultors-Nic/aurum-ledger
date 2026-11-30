/**
 * Pure rules of the Loans module. No database, no Nest: everything here is
 * tested on its own, and LoansService calls these instead of re-deriving
 * them in several places.
 */

export const money = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

// ------------------------------------------------------------ debt type

export const DEBT_TYPES = ['store_credit', 'personal_loan', 'other'] as const;
export type DebtType = (typeof DEBT_TYPES)[number];

export function debtTypeOf(value: unknown): DebtType {
  return (DEBT_TYPES as readonly string[]).includes(value as string)
    ? (value as DebtType)
    : 'other';
}

// --------------------------------------------------------------- status

type LoanStatusValue = 'active' | 'settled' | 'cancelled';

export type LoanStateInput = {
  status: LoanStatusValue;
  currentBalance: number;
  isActive: boolean;
  settledAt?: Date;
};

export type LoanStateResult = {
  status: LoanStatusValue;
  isActive: boolean;
  /** What to do with settledAt: set it, clear it, or leave it alone. */
  settledAt: 'set' | 'clear' | 'keep';
  changed: boolean;
};

/**
 * The invariant, written once: a loan is `settled` exactly when nothing is
 * owed. A settled loan that still owes money is active again; an active loan
 * whose balance reached zero is settled (and switched off). `cancelled`
 * (deleted) is never touched. `reactivate` also switches a loan that was
 * disabled back on — used when the user fixes the balance or enables it.
 */
export function normalizeLoanState(
  loan: LoanStateInput,
  options: { reactivate?: boolean } = {},
): LoanStateResult {
  if (loan.status === 'cancelled') {
    return { status: 'cancelled', isActive: loan.isActive, settledAt: 'keep', changed: false };
  }
  const balance = money(loan.currentBalance);
  if (balance > 0) {
    const isActive = options.reactivate ? true : loan.isActive;
    const reopened = loan.status === 'settled';
    return {
      status: 'active',
      isActive,
      settledAt: reopened || loan.settledAt ? 'clear' : 'keep',
      changed: reopened || isActive !== loan.isActive,
    };
  }
  const settling = loan.status === 'active';
  return {
    status: 'settled',
    isActive: false,
    settledAt: settling || !loan.settledAt ? 'set' : 'keep',
    changed: settling || loan.isActive,
  };
}

/** A settled loan that still owes money: what the UI flags with a warning. */
export function isSettledButOwed(loan: { status: string; currentBalance: number }) {
  return loan.status === 'settled' && money(loan.currentBalance) > 0;
}

// ---------------------------------------------------------- adjustments

export type AdjustmentLike = {
  _id: { toString(): string };
  date: Date;
  previousBalance: number;
  newBalance: number;
  createdAt: Date;
  undoneAt?: Date | null;
};

/** The adjustments still in force, oldest first. */
export function activeAdjustments<T extends AdjustmentLike>(items: T[] = []) {
  return items
    .filter((item) => !item.undoneAt)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * Only the last adjustment can be undone, and only while nothing changed the
 * balance after it (a payment, an omission that capitalised interest, a
 * later adjustment). Returns an error message, or null when it can be undone.
 */
export function adjustmentUndoBlocker(input: {
  adjustments: AdjustmentLike[];
  adjustmentId: string;
  currentBalance: number;
  /** Settled (confirmed / omitted) payments touched after the adjustment was made. */
  settledAfter: number;
}): string | null {
  const target = (input.adjustments ?? []).find(
    (item) => item._id.toString() === input.adjustmentId,
  );
  if (!target) return 'Adjustment not found';
  if (target.undoneAt) return 'This adjustment was already undone';
  const active = activeAdjustments(input.adjustments);
  const last = active[active.length - 1];
  if (!last || last._id.toString() !== input.adjustmentId) {
    return 'A newer adjustment exists on this debt. Undo the newer one first.';
  }
  if (input.settledAfter > 0) {
    return 'A payment was settled after this adjustment, so it can no longer be undone. Undo the payment first, or make a new adjustment.';
  }
  if (money(input.currentBalance) !== money(target.newBalance)) {
    return `The balance has changed since this adjustment (it is ${money(input.currentBalance).toFixed(2)}, the adjustment left ${money(target.newBalance).toFixed(2)}), so it can no longer be undone.`;
  }
  return null;
}

/**
 * Undoing a payment restores the balance it started from. That would wipe an
 * adjustment recorded after it, so the payment is blocked until the
 * adjustment is undone.
 */
export function paymentUndoBlockedByAdjustment(
  paymentSettledAt: Date | undefined,
  adjustments: AdjustmentLike[] = [],
): boolean {
  if (!paymentSettledAt) return false;
  return activeAdjustments(adjustments).some(
    (item) => item.createdAt.getTime() > paymentSettledAt.getTime(),
  );
}

// -------------------------------------------------------------- payment

export type SplitInput = {
  kind: 'fixed_installment' | 'interest_bearing';
  interestRatePercent: number;
};

export function interestFor(loan: SplitInput, balance: number) {
  if (loan.kind !== 'interest_bearing') return 0;
  return money((balance * loan.interestRatePercent) / 100);
}

/**
 * The rule Joseph described: the interest for the period is covered first,
 * whatever is left reduces the capital, and interest left unpaid is added to
 * the balance so it earns interest in turn. Fixed instalments are all capital.
 */
export function splitPayment(
  loan: SplitInput,
  balanceBefore: number,
  paidAmount: number,
) {
  if (loan.kind !== 'interest_bearing') {
    const principalPaid = Math.min(paidAmount, balanceBefore);
    return {
      interestDue: 0,
      interestPaid: 0,
      principalPaid: money(principalPaid),
      interestCapitalized: 0,
      balanceAfter: money(balanceBefore - principalPaid),
    };
  }

  const interestDue = interestFor(loan, balanceBefore);
  if (paidAmount >= interestDue) {
    const principalPaid = Math.min(money(paidAmount - interestDue), balanceBefore);
    return {
      interestDue,
      interestPaid: interestDue,
      principalPaid,
      interestCapitalized: 0,
      balanceAfter: money(balanceBefore - principalPaid),
    };
  }

  const interestCapitalized = money(interestDue - paidAmount);
  return {
    interestDue,
    interestPaid: paidAmount,
    principalPaid: 0,
    interestCapitalized,
    balanceAfter: money(balanceBefore + interestCapitalized),
  };
}

/** What a payment may not exceed: the balance plus, if any, this period's interest. */
export function maxPayable(loan: SplitInput, balance: number) {
  return money(balance + interestFor(loan, balance));
}

// ------------------------------------------------------------ fortnight

/** "YYYY-MM-1" (1st–15th) or "YYYY-MM-2" (16th–end) of a UTC date. */
export function utcFortnightKey(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}-${date.getUTCDate() <= 15 ? 1 : 2}`;
}

/**
 * The planned instalment a payment on `paidDate` belongs to: due in the same
 * UTC fortnight, the closest one to the payment. Never borrows from another
 * fortnight (that would show the payment in the wrong plan).
 */
export function pickInstallmentForFortnight<
  T extends { date: Date; status?: string },
>(planned: T[], paidDate: Date): T | null {
  const key = utcFortnightKey(paidDate);
  const candidates = planned
    .filter((item) => (item.status ?? 'planned') === 'planned')
    .filter((item) => utcFortnightKey(item.date) === key)
    .sort(
      (a, b) =>
        Math.abs(a.date.getTime() - paidDate.getTime()) -
        Math.abs(b.date.getTime() - paidDate.getTime()),
    );
  return candidates[0] ?? null;
}

// ----------------------------------------------------- duplicate guard

/** Lowercase, no accents, single spaces. */
export function normalizeName(value: string | undefined | null): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const MIN_MATCH_LENGTH = 4;

/**
 * Two names refer to the same obligation when one equals, contains or is
 * contained by the other (after normalising). Names shorter than four
 * characters never match by containment.
 */
export function namesMatch(a: string | undefined | null, b: string | undefined | null) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length < MIN_MATCH_LENGTH || y.length < MIN_MATCH_LENGTH) return false;
  return x.includes(y) || y.includes(x);
}
