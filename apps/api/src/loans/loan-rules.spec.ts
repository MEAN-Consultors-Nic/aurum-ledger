import {
  activeAdjustments,
  adjustmentUndoBlocker,
  debtTypeOf,
  isSettledButOwed,
  maxPayable,
  namesMatch,
  normalizeLoanState,
  normalizeName,
  paymentUndoBlockedByAdjustment,
  pickInstallmentForFortnight,
  splitPayment,
  utcFortnightKey,
} from './loan-rules';

const id = (value: string) => ({ toString: () => value });
const adj = (key: string, createdAt: string, newBalance: number, undoneAt?: string) => ({
  _id: id(key),
  date: new Date(createdAt),
  previousBalance: 0,
  newBalance,
  createdAt: new Date(createdAt),
  undoneAt: undoneAt ? new Date(undoneAt) : undefined,
});

describe('normalizeLoanState', () => {
  it('reopens a settled loan that still owes money (Credito Martha)', () => {
    const state = normalizeLoanState({
      status: 'settled',
      currentBalance: 33220,
      isActive: false,
      settledAt: new Date('2026-10-10'),
    });
    expect(state).toMatchObject({ status: 'active', settledAt: 'clear', changed: true });
    // not switched on by itself unless asked to
    expect(state.isActive).toBe(false);
  });

  it('switches it on when reactivating', () => {
    expect(
      normalizeLoanState(
        { status: 'settled', currentBalance: 29700, isActive: false },
        { reactivate: true },
      ),
    ).toMatchObject({ status: 'active', isActive: true });
  });

  it('settles an active loan whose balance reached zero', () => {
    expect(
      normalizeLoanState({ status: 'active', currentBalance: 0, isActive: true }),
    ).toMatchObject({ status: 'settled', isActive: false, settledAt: 'set', changed: true });
  });

  it('leaves a healthy loan and a cancelled one alone', () => {
    expect(
      normalizeLoanState({ status: 'active', currentBalance: 10, isActive: true }),
    ).toMatchObject({ status: 'active', changed: false, settledAt: 'keep' });
    expect(
      normalizeLoanState({ status: 'cancelled', currentBalance: 10, isActive: false }).changed,
    ).toBe(false);
  });

  it('flags settled-but-owed rows', () => {
    expect(isSettledButOwed({ status: 'settled', currentBalance: 0.01 })).toBe(true);
    expect(isSettledButOwed({ status: 'settled', currentBalance: 0 })).toBe(false);
    expect(isSettledButOwed({ status: 'active', currentBalance: 5 })).toBe(false);
  });
});

describe('adjustment undo rule', () => {
  const adjustments = [adj('a', '2026-10-01', 100), adj('b', '2026-10-02', 80)];

  it('allows undoing the last one while the balance is untouched', () => {
    expect(
      adjustmentUndoBlocker({ adjustments, adjustmentId: 'b', currentBalance: 80, settledAfter: 0 }),
    ).toBeNull();
  });
  it('refuses an older one', () => {
    expect(
      adjustmentUndoBlocker({ adjustments, adjustmentId: 'a', currentBalance: 80, settledAfter: 0 }),
    ).toMatch(/newer adjustment/);
  });
  it('lets the older one go once the newer is undone', () => {
    const list = [adj('a', '2026-10-01', 100), adj('b', '2026-10-02', 80, '2026-10-03')];
    expect(activeAdjustments(list).map((x) => x._id.toString())).toEqual(['a']);
    expect(
      adjustmentUndoBlocker({ adjustments: list, adjustmentId: 'a', currentBalance: 100, settledAfter: 0 }),
    ).toBeNull();
  });
  it('refuses after a payment or when the balance moved', () => {
    expect(
      adjustmentUndoBlocker({ adjustments, adjustmentId: 'b', currentBalance: 80, settledAfter: 1 }),
    ).toMatch(/payment was settled/);
    expect(
      adjustmentUndoBlocker({ adjustments, adjustmentId: 'b', currentBalance: 60, settledAfter: 0 }),
    ).toMatch(/balance has changed/);
  });
  it('refuses unknown or already undone', () => {
    expect(
      adjustmentUndoBlocker({ adjustments, adjustmentId: 'zz', currentBalance: 80, settledAfter: 0 }),
    ).toMatch(/not found/);
    const list = [adj('a', '2026-10-01', 100, '2026-10-02')];
    expect(
      adjustmentUndoBlocker({ adjustments: list, adjustmentId: 'a', currentBalance: 100, settledAfter: 0 }),
    ).toMatch(/already undone/);
  });
  it('blocks undoing a payment older than an adjustment', () => {
    const list = [adj('a', '2026-10-05', 100)];
    expect(paymentUndoBlockedByAdjustment(new Date('2026-10-01'), list)).toBe(true);
    expect(paymentUndoBlockedByAdjustment(new Date('2026-10-09'), list)).toBe(false);
    expect(paymentUndoBlockedByAdjustment(undefined, list)).toBe(false);
  });
});

describe('splitPayment', () => {
  it('fixed instalment is all principal', () => {
    expect(splitPayment({ kind: 'fixed_installment', interestRatePercent: 0 }, 29700, 1500)).toEqual({
      interestDue: 0,
      interestPaid: 0,
      principalPaid: 1500,
      interestCapitalized: 0,
      balanceAfter: 28200,
    });
  });
  it('interest first, then principal', () => {
    const loan = { kind: 'interest_bearing' as const, interestRatePercent: 10 };
    expect(splitPayment(loan, 1000, 300)).toEqual({
      interestDue: 100,
      interestPaid: 100,
      principalPaid: 200,
      interestCapitalized: 0,
      balanceAfter: 800,
    });
  });
  it('unpaid interest is capitalised', () => {
    const loan = { kind: 'interest_bearing' as const, interestRatePercent: 10 };
    expect(splitPayment(loan, 1000, 60)).toMatchObject({
      interestPaid: 60,
      principalPaid: 0,
      interestCapitalized: 40,
      balanceAfter: 1040,
    });
  });
  it('never goes below zero and maxPayable includes the interest', () => {
    const loan = { kind: 'interest_bearing' as const, interestRatePercent: 10 };
    expect(maxPayable(loan, 1000)).toBe(1100);
    expect(splitPayment(loan, 1000, 1100).balanceAfter).toBe(0);
    expect(splitPayment({ kind: 'fixed_installment', interestRatePercent: 0 }, 50, 80).balanceAfter).toBe(0);
  });
});

describe('fortnight matching', () => {
  it('keys the UTC fortnight', () => {
    expect(utcFortnightKey(new Date('2026-11-15T23:59:00Z'))).toBe('2026-11-1');
    expect(utcFortnightKey(new Date('2026-11-16T00:00:00Z'))).toBe('2026-11-2');
  });
  it('picks the planned instalment of the same fortnight only', () => {
    const planned = [
      { date: new Date('2026-11-15T00:00:00Z'), status: 'planned', n: 1 },
      { date: new Date('2026-11-30T00:00:00Z'), status: 'planned', n: 2 },
      { date: new Date('2026-12-15T00:00:00Z'), status: 'planned', n: 3 },
    ];
    expect(pickInstallmentForFortnight(planned, new Date('2026-11-30T12:00:00Z'))?.n).toBe(2);
    expect(pickInstallmentForFortnight(planned, new Date('2026-11-10T12:00:00Z'))?.n).toBe(1);
    expect(pickInstallmentForFortnight(planned, new Date('2026-11-20T12:00:00Z'))?.n).toBe(2);
    expect(pickInstallmentForFortnight(planned, new Date('2027-01-05T00:00:00Z'))).toBeNull();
  });
  it('ignores instalments already settled', () => {
    const planned = [{ date: new Date('2026-11-15T00:00:00Z'), status: 'confirmed' }];
    expect(pickInstallmentForFortnight(planned, new Date('2026-11-14T00:00:00Z'))).toBeNull();
  });
});

describe('duplicate names', () => {
  it('normalises accents and case', () => {
    expect(normalizeName('  Crédito   Martha ')).toBe('credito martha');
  });
  it('matches equal, containing and contained names', () => {
    expect(namesMatch('Credito Martha', 'credito martha')).toBe(true);
    expect(namesMatch('Crédito Martha', 'Credito Martha - cuota')).toBe(true);
    expect(namesMatch('Loan payment: Danny', 'Danny')).toBe(true);
  });
  it('does not match unrelated or too short names', () => {
    expect(namesMatch('Credito Martha', 'Credito Don Luis')).toBe(false);
    expect(namesMatch('Ana', 'Banana split')).toBe(false);
    expect(namesMatch('', 'Danny')).toBe(false);
  });
  it('defaults the debt type', () => {
    expect(debtTypeOf(undefined)).toBe('other');
    expect(debtTypeOf('store_credit')).toBe('store_credit');
    expect(debtTypeOf('x')).toBe('other');
  });
});
