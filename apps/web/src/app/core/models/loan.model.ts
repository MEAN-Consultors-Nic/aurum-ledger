export type LoanKind = 'fixed_installment' | 'interest_bearing';
export type LoanScheduleType = 'monthly_days' | 'interval_days';
export type LoanStatus = 'active' | 'settled' | 'cancelled';

export type DebtType = 'store_credit' | 'personal_loan' | 'other';

export const DEBT_TYPE_LABELS: Record<DebtType, string> = {
  store_credit: 'Store credit',
  personal_loan: 'Personal loan',
  other: 'Other',
};

export type LoanBalanceAdjustment = {
  _id: string;
  date: string;
  previousBalance: number;
  newBalance: number;
  delta: number;
  reason: string;
  createdAt: string;
  undoneAt?: string;
};

/** An active recurring expense that looks like the same obligation as a debt. */
export type DuplicateRecurring = {
  _id: string;
  name: string;
  amount: number;
  currency: 'USD' | 'NIO';
};

export type LoanItem = {
  _id: string;
  name: string;
  kind: LoanKind;
  debtType: DebtType;
  principal: number;
  currentBalance: number;
  currency: 'USD' | 'NIO';
  accountId: string | { _id: string; name: string; currency: 'USD' | 'NIO' };
  categoryId: string | { _id: string; name: string; type: 'income' | 'expense' };

  scheduleType: LoanScheduleType;
  daysOfMonth: number[];
  intervalDays?: number;
  startDate?: string;

  installmentAmount: number;
  totalInstallments?: number;

  interestRatePercent: number;
  capitalizedInterest: number;
  interestPaidTotal: number;
  principalPaidTotal: number;

  status: LoanStatus;
  settledAt?: string;
  /** Set when the loan was paid off in one go. */
  payoffAmount?: number;
  /** Part of the balance forgiven at payoff. */
  payoffWrittenOff?: number;
  rebaselinedAt?: string;
  rebaselineNote?: string;
  isActive: boolean;
  notes?: string;
  balanceAdjustments?: LoanBalanceAdjustment[];

  // computed by the API
  /** Marked settled but a balance is still owed: fix it with "Adjust balance". */
  settledButOwed?: boolean;
  duplicateRecurring?: DuplicateRecurring[];
  remainingInstallments: number | null;
  nextInterestDue: number;
  progressPercent: number;
  settledPayments: number;
  accountCurrency: 'USD' | 'NIO';
  exchangeRate: number;
  crossCurrency: boolean;
  nextDueInAccountCurrency: number;
  balanceInAccountCurrency: number;

  createdAt?: string;
  updatedAt?: string;
};

export type LoanPaymentOccurrence = {
  _id: string;
  loanId:
    | string
    | { _id: string; name: string; kind?: LoanKind; interestRatePercent?: number; currentBalance?: number };
  accountId: string | { _id: string; name: string; currency: 'USD' | 'NIO' };
  categoryId: string | { _id: string; name: string; type: 'income' | 'expense' };
  date: string;
  amount: number;
  currency: 'USD' | 'NIO';
  status: 'planned' | 'confirmed' | 'omitted';
  sequence?: number;

  balanceBefore: number;
  balanceAfter: number;
  interestDue: number;
  paidAmount?: number;
  interestPaid: number;
  principalPaid: number;
  interestCapitalized: number;
  accountCurrency?: 'USD' | 'NIO';
  accountAmount?: number;
  exchangeRate?: number;
  note?: string;
  payoff?: boolean;
  adhoc?: boolean;
  writtenOff?: number;

  confirmedTransactionId?: string;
  updatedAt?: string;
};

export type LoanScheduleRow = {
  sequence: number;
  occurrenceId?: string;
  balanceBefore?: number;
  adhoc?: boolean;
  payoff?: boolean;
  note?: string;
  accountAmount?: number;
  accountCurrency?: 'USD' | 'NIO';
  /** The latest payment, when nothing was adjusted after it. */
  undoable?: boolean;
  date: string;
  status: 'confirmed' | 'omitted' | 'projected';
  paid: number;
  interest: number;
  principal: number;
  capitalized: number;
  balanceAfter: number;
  actual: boolean;
};

export type LoanSchedule = {
  loan: LoanItem;
  history: LoanScheduleRow[];
  lastUndoableAdjustmentId?: string | null;
  projection: LoanScheduleRow[];
  projectionBasis: number;
  projectionIsSimulation: boolean;
  projectionNote: string;
};

export type LoanAlerts = {
  count: number;
  items: LoanPaymentOccurrence[];
};

export type LoanPayload = {
  name: string;
  kind: LoanKind;
  debtType?: DebtType;
  principal: number;
  currency: 'USD' | 'NIO';
  accountId: string;
  categoryId: string;
  scheduleType: LoanScheduleType;
  daysOfMonth?: number[];
  intervalDays?: number;
  startDate?: string;
  installmentAmount?: number;
  totalInstallments?: number;
  interestRatePercent?: number;
  notes?: string;
  isActive?: boolean;
};

export type LoanPaymentPayload = {
  amount: number;
  accountId: string;
  date?: string;
  note?: string;
  applyToInstallment?: boolean;
  idempotencyKey?: string;
};

export type LoanPaymentResult = {
  appliedToInstallment: boolean;
  occurrence: LoanPaymentOccurrence | null;
  loan: LoanItem;
};
