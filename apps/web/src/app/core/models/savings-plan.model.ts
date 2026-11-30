import { Currency } from './fortnight-plan.model';

export type SavingsAccountBrief = {
  _id: string;
  name: string;
  type: string;
  currency: Currency;
  balance: number;
};

export type SavingsPayoutEntry = {
  _id?: string;
  date: string;
  day: string | null;
  amount: number;
  interest: number;
  toAccountId: string;
  note?: string;
};

export type SavingsPlanItem = {
  _id: string;
  name: string;
  toAccountId: string;
  currency: Currency;
  amountPerPeriod: number;
  defaultFromAccountId?: string;
  daysOfMonth: number[];
  startDay: string | null;
  payoutDay: string | null;
  cycleStartDay: string | null;
  isActive: boolean;
  notes?: string;
  toAccount: SavingsAccountBrief | null;
  defaultFromAccount: SavingsAccountBrief | null;
  /** Current balance of the savings account. */
  accountBalance: number;
  savedThisCycle: number;
  contributionsThisCycle: number;
  /** Where the cycle ends up if every upcoming contribution is made. */
  projectedTotal: number | null;
  nextContribution: { _id: string; day: string; amount: number } | null;
  overdueCount: number;
  daysToPayout: number | null;
  /** Share of the cycle's time already elapsed (0..1). */
  cycleProgress: number | null;
  payouts: SavingsPayoutEntry[];
};

export type SavingsPlanPayload = {
  name: string;
  toAccountId: string;
  amountPerPeriod: number;
  defaultFromAccountId?: string | null;
  daysOfMonth?: number[];
  startDate?: string;
  payoutDate?: string | null;
  notes?: string;
  isActive?: boolean;
};

export type SavingsContributionStatus = 'planned' | 'confirmed' | 'omitted';

export type SavingsContribution = {
  _id: string;
  planId: string;
  planName: string | null;
  day: string;
  amount: number;
  currency: Currency;
  status: SavingsContributionStatus;
  fromAccountId?: string;
  paidAmount?: number;
  paidDay?: string | null;
  accountAmount?: number;
  accountCurrency?: Currency;
  exchangeRate?: number;
  confirmedTransactionId?: string;
  extra: boolean;
  overdue: boolean;
  note?: string;
};

export type ConfirmContributionPayload = {
  amount?: number;
  fromAccountId?: string;
  paidDate?: string;
  note?: string;
};

export type PayoutPayload = {
  amount: number;
  toAccountId: string;
  date?: string;
  categoryId?: string;
  closePlan?: boolean;
  nextPayoutDate?: string;
  note?: string;
};

export type PayoutResult = {
  plan: SavingsPlanItem;
  payout: {
    received: number;
    interest: number;
    remainingInSavings: number;
    balanceBefore: number;
    currency: Currency;
  };
};
