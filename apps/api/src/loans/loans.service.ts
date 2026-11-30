import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AccountsService } from '../accounts/accounts.service';
import { ConfigService } from '@nestjs/config';
import { RecurringExpensesService } from '../recurring-expenses/recurring-expenses.service';
import { SettingsService } from '../settings/settings.service';
import { TransactionsService } from '../transactions/transactions.service';
import { AdjustLoanBalanceDto } from './dto/adjust-balance.dto';
import { ConfirmLoanPaymentDto } from './dto/confirm-occurrence.dto';
import { CreateLoanDto } from './dto/create-loan.dto';
import { FilterLoanDto } from './dto/filter-loan.dto';
import { PayoffLoanDto } from './dto/payoff-loan.dto';
import { RecordLoanPaymentDto } from './dto/record-payment.dto';
import { LoanProjectionQueryDto } from './dto/projection-query.dto';
import { UpdateLoanDto } from './dto/update-loan.dto';
import {
  adjustmentUndoBlocker,
  debtTypeOf,
  interestFor as interestForRules,
  isSettledButOwed,
  maxPayable,
  money,
  namesMatch,
  normalizeLoanState,
  paymentUndoBlockedByAdjustment,
  pickInstallmentForFortnight,
  splitPayment as splitPaymentRules,
} from './loan-rules';
import { Loan, LoanDocument } from './schemas/loan.schema';
import {
  LoanPaymentOccurrence,
  LoanPaymentOccurrenceDocument,
} from './schemas/loan-payment-occurrence.schema';

export type DuplicateRecurring = {
  _id: string;
  name: string;
  amount: number;
  currency: 'USD' | 'NIO';
};

/** A claim (payoff / ad-hoc payment) older than this is a crashed attempt. */
const CLAIM_STALE_MS = 2 * 60 * 1000;

const staleBefore = () => new Date(Date.now() - CLAIM_STALE_MS);

/** Midnight UTC of the calendar day of a date. */
const utcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** timestamps are on, but the schema class does not declare them. */
const updatedAtOf = (doc: unknown): Date | undefined =>
  (doc as { updatedAt?: Date }).updatedAt;

@Injectable()
export class LoansService {
  private readonly monthsAhead = 12;
  private readonly maxScheduledPeriods = 60;

  constructor(
    @InjectModel(Loan.name) private readonly loanModel: Model<LoanDocument>,
    @InjectModel(LoanPaymentOccurrence.name)
    private readonly occurrenceModel: Model<LoanPaymentOccurrenceDocument>,
    private readonly accountsService: AccountsService,
    private readonly recurringExpensesService: RecurringExpensesService,
    private readonly settingsService: SettingsService,
    private readonly transactionsService: TransactionsService,
    private readonly config: ConfigService,
  ) {}

  /**
   * One global rate (córdobas per dollar) from Settings, so a payment is
   * never asked for its own. Falls back to FX_USD_TO_NIO, then 36.
   */
  private async fxRate(): Promise<number> {
    const fromSettings = await this.settingsService.getNumber('fxUsdToNio');
    if (fromSettings && fromSettings > 0) {
      return fromSettings;
    }
    const raw = Number(this.config.get<string>('FX_USD_TO_NIO') ?? '36');
    return Number.isFinite(raw) && raw > 0 ? raw : 36;
  }

  /**
   * A debt is denominated in its own currency and may be paid from an
   * account in the other one: a córdoba debt settled from a dollar account
   * debits the dollar equivalent at the global rate.
   */
  private convert(amount: number, from: 'USD' | 'NIO', to: 'USD' | 'NIO', rate: number) {
    if (from === to) return money(amount);
    return to === 'USD' ? money(amount / rate) : money(amount * rate);
  }

  // ---------------------------------------------------------------- loans

  async create(dto: CreateLoanDto, userId?: Types.ObjectId) {
    // The debt's currency is independent of the account that pays it.
    await this.accountsService.findById(dto.accountId);
    this.assertShape(dto);

    const loan = await this.loanModel.create({
      name: dto.name,
      kind: dto.kind,
      debtType: debtTypeOf(dto.debtType),
      principal: dto.principal,
      currentBalance: dto.principal,
      currency: dto.currency,
      accountId: new Types.ObjectId(dto.accountId),
      categoryId: new Types.ObjectId(dto.categoryId),
      scheduleType: dto.scheduleType,
      daysOfMonth: dto.scheduleType === 'monthly_days' ? dto.daysOfMonth : [],
      intervalDays: dto.scheduleType === 'interval_days' ? dto.intervalDays : undefined,
      startDate: dto.startDate ? new Date(dto.startDate) : new Date(),
      installmentAmount: dto.kind === 'fixed_installment' ? dto.installmentAmount : 0,
      totalInstallments: dto.totalInstallments,
      interestRatePercent: dto.kind === 'interest_bearing' ? dto.interestRatePercent : 0,
      status: 'active',
      isActive: dto.isActive ?? true,
      notes: dto.notes,
      createdBy: userId,
      updatedBy: userId,
    });

    // NOTE: loans deliberately no longer create a shadow recurring expense.
    // Doing so recorded every loan payment twice in the books.
    await this.rebuildSchedule(loan);
    return loan;
  }

  async findAll(filter: FilterLoanDto) {
    const query: Record<string, unknown> = {};
    if (filter.isActive !== undefined) {
      query.isActive = filter.isActive === 'true';
    }
    const loans = await this.loanModel
      .find(query)
      .sort({ status: 1, name: 1 })
      .populate('accountId', 'name currency')
      .populate('categoryId', 'name type');

    const links = await this.duplicateLinks(loans);
    return Promise.all(
      loans.map((loan) =>
        this.decorateWithFx(loan, links.get(loan._id.toString()) ?? []),
      ),
    );
  }

  async findById(id: string) {
    const loan = await this.loanModel
      .findById(id)
      .populate('accountId', 'name currency')
      .populate('categoryId', 'name type');
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    const links = await this.duplicateLinks([loan]);
    return this.decorateWithFx(loan, links.get(loan._id.toString()) ?? []);
  }

  async update(id: string, dto: UpdateLoanDto, userId?: Types.ObjectId) {
    const loan = await this.loanModel.findById(id);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    if (dto.accountId) {
      await this.accountsService.findById(dto.accountId);
    }

    const confirmedCount = await this.occurrenceModel.countDocuments({
      loanId: loan._id,
      status: 'confirmed',
    });
    const hasAdjustments = (loan.balanceAdjustments ?? []).length > 0;
    const wasSettled = loan.status === 'settled';
    const previousPrincipal = loan.principal;

    loan.name = dto.name ?? loan.name;
    loan.kind = dto.kind ?? loan.kind;
    loan.debtType = dto.debtType ?? debtTypeOf(loan.debtType);
    loan.currency = dto.currency ?? loan.currency;
    loan.accountId = dto.accountId ? new Types.ObjectId(dto.accountId) : loan.accountId;
    loan.categoryId = dto.categoryId ? new Types.ObjectId(dto.categoryId) : loan.categoryId;
    loan.scheduleType = dto.scheduleType ?? loan.scheduleType;
    loan.daysOfMonth = dto.daysOfMonth ?? loan.daysOfMonth;
    loan.intervalDays = dto.intervalDays ?? loan.intervalDays;
    loan.startDate = dto.startDate ? new Date(dto.startDate) : loan.startDate;
    loan.installmentAmount = dto.installmentAmount ?? loan.installmentAmount;
    loan.totalInstallments = dto.totalInstallments ?? loan.totalInstallments;
    loan.interestRatePercent = dto.interestRatePercent ?? loan.interestRatePercent;
    loan.isActive = dto.isActive ?? loan.isActive;
    loan.notes = dto.notes ?? loan.notes;
    loan.updatedBy = userId;

    // The original amount is history. It only changes while nothing has
    // happened to the debt (no payments, no adjustments) — and only when the
    // value really differs, so saving an unrelated edit never resets the balance.
    if (
      dto.principal !== undefined &&
      money(dto.principal) !== money(loan.principal)
    ) {
      if (confirmedCount > 0 || hasAdjustments) {
        throw new BadRequestException(
          'This debt already has payments or balance adjustments, so the original amount stays as it was recorded. Use "Adjust balance" to correct what is still owed.',
        );
      }
      loan.principal = dto.principal;
      loan.currentBalance = dto.principal;
    }

    // Legacy: a balance sent through Edit is not a silent overwrite any more —
    // it goes through the same structured adjustment as the explicit action.
    const principalChanged =
      dto.principal !== undefined && money(dto.principal) === money(loan.principal) &&
      money(dto.principal) !== money(previousPrincipal);
    const requestedBalance =
      dto.currentBalance !== undefined && !principalChanged
        ? money(dto.currentBalance)
        : undefined;
    const balanceEdit =
      requestedBalance !== undefined &&
      requestedBalance !== money(loan.currentBalance);

    // The invariant lives in normalizeLoanState: settled <=> nothing owed.
    // Enabling a settled loan that still owes money makes it active again.
    const reopening = wasSettled && money(loan.currentBalance) > 0;
    this.applyState(
      loan,
      normalizeLoanState(loan, { reactivate: reopening && dto.isActive !== false }),
    );

    this.assertShape(loan);
    await loan.save();

    if (reopening && loan.status === 'active') {
      await this.reopenSchedule(loan);
    } else {
      await this.rebuildSchedule(loan);
    }

    if (balanceEdit) {
      return this.adjustBalance(
        id,
        { newBalance: requestedBalance, reason: 'Edited' },
        userId,
      );
    }
    return this.findById(id);
  }

  async softDelete(id: string, userId?: Types.ObjectId) {
    const loan = await this.loanModel.findById(id);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    loan.isActive = false;
    loan.status = 'cancelled';
    loan.updatedBy = userId;
    await loan.save();
    await this.occurrenceModel.deleteMany({ loanId: loan._id, status: 'planned' });
    return loan;
  }

  // ------------------------------------------------- balance adjustments

  /**
   * Corrects what is owed to the figure the lender shows. It is a correction,
   * not money: no transaction, and the principal never changes. Works with or
   * without payments, and is recorded so the last one can be undone.
   */
  async adjustBalance(id: string, dto: AdjustLoanBalanceDto, userId?: Types.ObjectId) {
    const loan = await this.loanModel.findById(id);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    if (loan.status === 'cancelled') {
      throw new BadRequestException('This debt was deleted; its balance cannot be adjusted');
    }

    const newBalance = money(dto.newBalance);
    if (!(newBalance >= 0)) {
      throw new BadRequestException('The balance cannot be negative');
    }
    const previous = loan.currentBalance;
    const consistent =
      !isSettledButOwed(loan) && !(loan.status === 'active' && money(previous) <= 0);
    if (money(previous) === newBalance && consistent) {
      throw new BadRequestException(
        `The balance is already ${newBalance.toFixed(2)} — nothing to adjust`,
      );
    }

    const date = dto.date ? new Date(dto.date) : new Date();
    const now = new Date();
    const next = normalizeLoanState(
      { ...this.stateOf(loan), currentBalance: newBalance },
      { reactivate: true },
    );
    const adjustment = {
      _id: new Types.ObjectId(),
      date,
      previousBalance: money(previous),
      newBalance,
      delta: money(newBalance - previous),
      reason: dto.reason.trim(),
      previousStatus: loan.status,
      previousIsActive: loan.isActive,
      previousSettledAt: loan.settledAt,
      createdBy: userId,
      createdAt: now,
    };
    const set: Record<string, unknown> = {
      currentBalance: newBalance,
      status: next.status,
      isActive: next.isActive,
    };
    const unset: Record<string, ''> = {};
    if (userId) set.updatedBy = userId;
    if (next.settledAt === 'set') set.settledAt = date;
    if (next.settledAt === 'clear') unset.settledAt = '';

    // Conditional on the balance read above: a concurrent payment or
    // adjustment makes this one fail instead of overwriting it.
    const claimed = await this.loanModel.updateOne(
      { _id: loan._id, currentBalance: previous },
      {
        $set: set,
        ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
        $push: { balanceAdjustments: adjustment },
      },
    );
    if (claimed.modifiedCount === 0) {
      throw new BadRequestException(
        'The balance changed while you were adjusting it. Reload and try again.',
      );
    }

    const updated = await this.loanModel.findById(id);
    if (updated) {
      if (updated.status === 'active' && updated.isActive) {
        if (loan.status === 'settled') {
          await this.reopenSchedule(updated);
        } else {
          await this.ensurePlannedOccurrences(updated, utcDay(new Date()));
        }
      } else {
        await this.occurrenceModel.deleteMany({ loanId: updated._id, status: 'planned' });
      }
    }
    return this.findById(id);
  }

  /** Undoes the last adjustment: the previous balance and state come back. */
  async undoAdjustment(id: string, adjustmentId: string, userId?: Types.ObjectId) {
    const loan = await this.loanModel.findById(id);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    const adjustment = (loan.balanceAdjustments ?? []).find(
      (item) => item._id.toString() === adjustmentId,
    );
    if (!adjustment) {
      throw new NotFoundException('Adjustment not found');
    }

    const blocker = adjustmentUndoBlocker({
      adjustments: loan.balanceAdjustments,
      adjustmentId,
      currentBalance: loan.currentBalance,
      settledAfter: await this.settledAfter(loan, adjustment.createdAt),
    });
    if (blocker) {
      throw new BadRequestException(blocker);
    }

    const set: Record<string, unknown> = {
      currentBalance: adjustment.previousBalance,
      status: adjustment.previousStatus,
      isActive: adjustment.previousIsActive,
      'balanceAdjustments.$.undoneAt': new Date(),
    };
    const unset: Record<string, ''> = {};
    if (userId) {
      set.updatedBy = userId;
      set['balanceAdjustments.$.undoneBy'] = userId;
    }
    if (adjustment.previousSettledAt) set.settledAt = adjustment.previousSettledAt;
    else unset.settledAt = '';

    const claimed = await this.loanModel.updateOne(
      {
        _id: loan._id,
        currentBalance: loan.currentBalance,
        balanceAdjustments: {
          $elemMatch: { _id: adjustment._id, undoneAt: null },
        },
      },
      {
        $set: set,
        ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
      },
    );
    if (claimed.modifiedCount === 0) {
      throw new BadRequestException(
        'This adjustment is already being undone, or the balance changed. Reload and try again.',
      );
    }

    // Back to the previous state — even one that was inconsistent — and its schedule.
    const restored = await this.loanModel.findById(id);
    if (restored) {
      if (restored.status === 'active' && restored.isActive) {
        await this.rebuildSchedule(restored, utcDay(new Date()));
      } else {
        await this.occurrenceModel.deleteMany({ loanId: restored._id, status: 'planned' });
      }
    }
    return this.findById(id);
  }

  /** Payments settled (or interest-capitalising omissions) after a moment. */
  private async settledAfter(loan: LoanDocument, since: Date) {
    return this.occurrenceModel.countDocuments({
      loanId: loan._id,
      updatedAt: { $gt: since },
      $or: [
        { status: 'confirmed' },
        { status: 'omitted', interestCapitalized: { $gt: 0 } },
      ],
    });
  }

  /** The adjustment the UI may offer "Undo" on, or null. */
  private async undoableAdjustmentId(loan: LoanDocument): Promise<string | null> {
    const last = (loan.balanceAdjustments ?? [])
      .filter((item) => !item.undoneAt)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .pop();
    if (!last) return null;
    const blocker = adjustmentUndoBlocker({
      adjustments: loan.balanceAdjustments,
      adjustmentId: last._id.toString(),
      currentBalance: loan.currentBalance,
      settledAfter: await this.settledAfter(loan, last.createdAt),
    });
    return blocker ? null : last._id.toString();
  }

  private stateOf(loan: LoanDocument) {
    return {
      status: loan.status,
      currentBalance: loan.currentBalance,
      isActive: loan.isActive,
      settledAt: loan.settledAt,
    };
  }

  // ------------------------------------------------- ad-hoc payment (abono)

  /**
   * An off-schedule payment of any amount from a chosen account. The money
   * leaves the account (converted at the global rate when its currency
   * differs), and the balance falls with the same interest-first rule as an
   * instalment. With `applyToInstallment` it settles the instalment due in the
   * same fortnight instead of creating a new one, so the planner shows that
   * line as paid. Undo is the ordinary unconfirm.
   */
  async recordPayment(id: string, dto: RecordLoanPaymentDto, userId?: Types.ObjectId) {
    const found = await this.loanModel.findById(id);
    if (!found) {
      throw new NotFoundException('Loan not found');
    }

    // A repeated request (double submit) returns what the first one did.
    if (dto.idempotencyKey) {
      const prior = await this.occurrenceModel.findOne({
        loanId: found._id,
        paymentKey: dto.idempotencyKey,
        status: 'confirmed',
      });
      if (prior) {
        return this.paymentResult(found._id.toString(), prior, !prior.adhoc);
      }
    }

    this.assertCanReceivePayment(found);
    const amount = money(dto.amount);
    if (!(amount > 0)) {
      throw new BadRequestException('The amount paid must be greater than zero');
    }
    const account = await this.accountsService.findById(dto.accountId);

    // Claim the loan, so two clicks cannot record the payment twice.
    const now = new Date();
    const claim = await this.loanModel.updateOne(
      {
        _id: found._id,
        status: 'active',
        $and: [
          {
            $or: [
              { paymentStartedAt: { $exists: false } },
              { paymentStartedAt: null },
              { paymentStartedAt: { $lt: staleBefore() } },
            ],
          },
          {
            $or: [
              { payoffStartedAt: { $exists: false } },
              { payoffStartedAt: null },
              { payoffStartedAt: { $lt: staleBefore() } },
            ],
          },
        ],
      },
      { $set: { paymentStartedAt: now } },
    );
    if (claim.modifiedCount === 0) {
      throw new BadRequestException('A payment is already being recorded on this loan');
    }
    try {
      return await this.recordPaymentClaimed(found._id.toString(), dto, amount, account, userId);
    } finally {
      await this.loanModel.updateOne({ _id: found._id }, { $unset: { paymentStartedAt: '' } });
    }
  }

  private assertCanReceivePayment(loan: LoanDocument) {
    if (isSettledButOwed(loan)) {
      throw new BadRequestException(
        'This debt is marked settled but still shows a balance. Adjust the balance (or enable it) first.',
      );
    }
    if (loan.status !== 'active' || money(loan.currentBalance) <= 0) {
      throw new BadRequestException('Only a debt that still has a balance can receive a payment');
    }
  }

  private async recordPaymentClaimed(
    loanId: string,
    dto: RecordLoanPaymentDto,
    amount: number,
    account: Awaited<ReturnType<AccountsService['findById']>>,
    userId?: Types.ObjectId,
  ) {
    // Re-read under the claim: the balance may have moved since.
    const loan = await this.loanModel.findById(loanId);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    this.assertCanReceivePayment(loan);

    const balanceBefore = money(loan.currentBalance);
    const owed = maxPayable(loan, balanceBefore);
    if (amount > owed) {
      throw new BadRequestException(
        `That is more than what is owed (${loan.currency} ${owed.toFixed(2)}). Use "Pay off" to close the debt.`,
      );
    }

    const paidDate = dto.date ? new Date(dto.date) : new Date();
    if (Number.isNaN(paidDate.getTime())) {
      throw new BadRequestException('Invalid payment date');
    }

    if (dto.applyToInstallment) {
      const planned = pickInstallmentForFortnight(
        await this.occurrenceModel.find({
          loanId: loan._id,
          status: 'planned',
          adhoc: { $ne: true },
        }),
        paidDate,
      );
      if (planned) {
        // The instalment path: same maths, same transaction, same undo.
        const confirmed = await this.confirmOccurrence(
          planned._id.toString(),
          {
            paidAmount: amount,
            paidDate: paidDate.toISOString(),
            note: dto.note,
            accountId: account._id.toString(),
          },
          userId,
        );
        if (dto.idempotencyKey && confirmed) {
          await this.occurrenceModel.updateOne(
            { _id: confirmed._id },
            { $set: { paymentKey: dto.idempotencyKey } },
          );
        }
        return this.paymentResult(loanId, confirmed, true);
      }
    }

    const split = this.splitPayment(loan, balanceBefore, amount);
    const rate = await this.fxRate();
    const accountAmount = this.convert(amount, loan.currency, account.currency, rate);
    const settledCount = await this.settledInstallments(loan);

    const occurrence = await this.occurrenceModel.create({
      loanId: loan._id,
      accountId: account._id,
      categoryId: loan.categoryId,
      date: await this.freeOccurrenceDate(loan._id, utcDay(paidDate)),
      amount,
      currency: loan.currency,
      status: 'planned',
      adhoc: true,
      paymentKey: dto.idempotencyKey,
      sequence: settledCount + 1,
    });

    let transaction;
    try {
      transaction = await this.transactionsService.create(
        {
          type: 'expense',
          accountId: account._id.toString(),
          categoryId: loan.categoryId.toString(),
          amount: accountAmount,
          currency: account.currency,
          exchangeRate: account.currency === loan.currency ? undefined : rate,
          date: paidDate.toISOString(),
          reference: `Loan payment: ${loan.name}`,
          notes: [
            dto.note,
            this.transactionNote(loan, split, {
              paidAmount: amount,
              accountAmount,
              rate,
              debtCurrency: loan.currency,
              accountCurrency: account.currency,
            }),
            'extra payment',
          ]
            .filter(Boolean)
            .join(' — '),
        },
        userId,
      );
    } catch (err) {
      // Nothing moved: the placeholder never existed.
      await this.occurrenceModel.deleteOne({ _id: occurrence._id });
      throw err;
    }

    await this.occurrenceModel.updateOne(
      { _id: occurrence._id },
      {
        $set: {
          status: 'confirmed',
          paidAmount: amount,
          balanceBefore,
          balanceAfter: split.balanceAfter,
          interestDue: split.interestDue,
          interestPaid: split.interestPaid,
          principalPaid: split.principalPaid,
          interestCapitalized: split.interestCapitalized,
          accountCurrency: account.currency,
          accountAmount,
          exchangeRate: account.currency === loan.currency ? 1 : rate,
          note: dto.note,
          confirmedTransactionId: transaction._id,
          updatedBy: userId,
        },
      },
    );

    loan.currentBalance = split.balanceAfter;
    loan.interestPaidTotal = money(loan.interestPaidTotal + split.interestPaid);
    loan.principalPaidTotal = money(loan.principalPaidTotal + split.principalPaid);
    loan.capitalizedInterest = money(loan.capitalizedInterest + split.interestCapitalized);
    loan.updatedBy = userId;
    await loan.save();
    await this.afterBalanceChange(loan);

    return this.paymentResult(
      loanId,
      await this.occurrenceModel.findById(occurrence._id),
      false,
    );
  }

  private async paymentResult(
    loanId: string,
    occurrence: LoanPaymentOccurrenceDocument | null,
    appliedToInstallment: boolean,
  ) {
    return {
      appliedToInstallment,
      occurrence,
      loan: await this.findById(loanId),
    };
  }

  // -------------------------------------------- loans <-> recurring expenses

  /**
   * Active recurring expenses whose name equals, contains or is contained by
   * the name of a debt that is still owed: money leaves the account there, but
   * the loan balance never goes down (or the planner counts it twice).
   */
  private async duplicateLinks(loans: LoanDocument[]) {
    const result = new Map<string, DuplicateRecurring[]>();
    const live = loans.filter(
      (loan) => loan.status === 'active' || money(loan.currentBalance) > 0,
    );
    if (live.length === 0) return result;
    const recurring = await this.recurringExpensesService.findAll({ isActive: 'true' });
    for (const loan of live) {
      if (loan.status === 'cancelled') continue;
      const matches = recurring
        .filter((item) => namesMatch(loan.name, item.name))
        .map((item) => ({
          _id: item._id.toString(),
          name: item.name,
          amount: item.amount,
          currency: item.currency,
        }));
      if (matches.length > 0) result.set(loan._id.toString(), matches);
    }
    return result;
  }

  /** One row per (debt, recurring expense) pair that looks like the same obligation. */
  async findDuplicates() {
    const loans = await this.loanModel.find({ status: { $ne: 'cancelled' } });
    const links = await this.duplicateLinks(loans);
    const rows: Array<Record<string, unknown>> = [];
    for (const loan of loans) {
      for (const match of links.get(loan._id.toString()) ?? []) {
        rows.push({
          loanId: loan._id.toString(),
          loanName: loan.name,
          loanCurrency: loan.currency,
          loanBalance: money(loan.currentBalance),
          loanStatus: loan.status,
          recurringId: match._id,
          recurringName: match.name,
          recurringAmount: match.amount,
          recurringCurrency: match.currency,
        });
      }
    }
    return rows;
  }

  // ----------------------------------------------------------- occurrences

  async listOccurrences(month?: string) {
    const { start, end } = this.parseMonth(month);
    return this.occurrenceModel
      .find({ date: { $gte: start, $lte: end } })
      .sort({ date: 1 })
      .populate('loanId', 'name kind interestRatePercent currentBalance')
      .populate('accountId', 'name currency');
  }

  async confirmOccurrence(id: string, dto: ConfirmLoanPaymentDto, userId?: Types.ObjectId) {
    const occurrence = await this.occurrenceModel.findById(id);
    if (!occurrence) {
      throw new NotFoundException('Loan payment occurrence not found');
    }
    if (occurrence.status !== 'planned') {
      throw new BadRequestException('Only planned occurrences can be confirmed');
    }

    const loan = await this.loanModel.findById(occurrence.loanId);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    const paidAmount = money(dto.paidAmount ?? occurrence.amount);
    if (paidAmount <= 0) {
      throw new BadRequestException('The amount paid must be greater than zero');
    }

    const balanceBefore = money(loan.currentBalance);
    const split = this.splitPayment(loan, balanceBefore, paidAmount);

    const paidDate = dto.paidDate ? new Date(dto.paidDate) : occurrence.date;
    // The money may leave another account than the instalment's default one.
    const account = await this.accountsService.findById(
      (dto.accountId ?? occurrence.accountId).toString(),
    );
    const rate = await this.fxRate();
    const accountAmount = this.convert(paidAmount, loan.currency, account.currency, rate);

    // Claim the instalment, so two confirmations cannot both pay it. A claim
    // older than two minutes is a crashed attempt and can be taken over.
    const claimed = await this.occurrenceModel.updateOne(
      {
        _id: occurrence._id,
        status: 'planned',
        $or: [
          { confirmingAt: { $exists: false } },
          { confirmingAt: null },
          { confirmingAt: { $lt: staleBefore() } },
        ],
      },
      { $set: { confirmingAt: new Date() } },
    );
    if (claimed.modifiedCount === 0) {
      throw new BadRequestException('This payment is already being recorded');
    }

    let transaction;
    try {
      transaction = await this.transactionsService.create(
        {
          type: 'expense',
          accountId: account._id.toString(),
          categoryId: occurrence.categoryId.toString(),
          amount: accountAmount,
          currency: account.currency,
          exchangeRate: account.currency === loan.currency ? undefined : rate,
          date: paidDate.toISOString(),
          reference: `Loan payment: ${loan.name}`,
          notes: this.transactionNote(loan, split, {
            paidAmount,
            accountAmount,
            rate,
            debtCurrency: loan.currency,
            accountCurrency: account.currency,
          }),
        },
        userId,
      );
    } catch (err) {
      await this.occurrenceModel.updateOne(
        { _id: occurrence._id },
        { $unset: { confirmingAt: '' } },
      );
      throw err;
    }

    occurrence.accountId = account._id;
    occurrence.status = 'confirmed';
    occurrence.paidAmount = paidAmount;
    occurrence.balanceBefore = balanceBefore;
    occurrence.balanceAfter = split.balanceAfter;
    occurrence.interestDue = split.interestDue;
    occurrence.interestPaid = split.interestPaid;
    occurrence.principalPaid = split.principalPaid;
    occurrence.interestCapitalized = split.interestCapitalized;
    occurrence.accountCurrency = account.currency;
    occurrence.accountAmount = accountAmount;
    occurrence.exchangeRate = account.currency === loan.currency ? 1 : rate;
    occurrence.note = dto.note;
    occurrence.confirmedTransactionId = transaction._id;
    occurrence.updatedBy = userId;
    await occurrence.save();
    await this.occurrenceModel.updateOne(
      { _id: occurrence._id },
      { $unset: { confirmingAt: '' } },
    );

    loan.currentBalance = split.balanceAfter;
    loan.interestPaidTotal = money(loan.interestPaidTotal + split.interestPaid);
    loan.principalPaidTotal = money(loan.principalPaidTotal + split.principalPaid);
    loan.capitalizedInterest = money(loan.capitalizedInterest + split.interestCapitalized);
    loan.updatedBy = userId;
    await loan.save();

    await this.afterBalanceChange(loan);
    return this.occurrenceModel.findById(occurrence._id);
  }

  /**
   * Pays the loan off in one payment. The interest for the period is covered
   * first, as with any payment, then the capital. Paying less than what is
   * owed writes the rest off (a negotiated discount); paying more counts the
   * excess as interest/charges. The next scheduled payment is used when there
   * is one, so a fortnight plan that holds it sees it paid.
   */
  async payoff(id: string, dto: PayoffLoanDto, userId?: Types.ObjectId) {
    const loan = await this.loanModel.findById(id);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    if (loan.status !== 'active' || money(loan.currentBalance) <= 0) {
      throw new BadRequestException('Only a loan that still has a balance can be paid off');
    }
    const paidAmount = money(dto.paidAmount);
    if (paidAmount <= 0) {
      throw new BadRequestException('The amount paid must be greater than zero');
    }

    const account = await this.accountsService.findById(dto.accountId);

    // Claim the loan, so two clicks cannot pay it off twice. A claim older
    // than two minutes is a crashed attempt and can be taken over.
    const now = new Date();
    const claim = await this.loanModel.updateOne(
      {
        _id: loan._id,
        status: 'active',
        $and: [
          {
            $or: [
              { payoffStartedAt: { $exists: false } },
              { payoffStartedAt: null },
              { payoffStartedAt: { $lt: new Date(now.getTime() - CLAIM_STALE_MS) } },
            ],
          },
          {
            $or: [
              { paymentStartedAt: { $exists: false } },
              { paymentStartedAt: null },
              { paymentStartedAt: { $lt: new Date(now.getTime() - CLAIM_STALE_MS) } },
            ],
          },
        ],
      },
      { $set: { payoffStartedAt: now } },
    );
    if (claim.modifiedCount === 0) {
      throw new BadRequestException('This loan is already being paid off');
    }
    try {
      return await this.recordPayoff(loan._id.toString(), dto, account, userId);
    } finally {
      await this.loanModel.updateOne({ _id: loan._id }, { $unset: { payoffStartedAt: '' } });
    }
  }

  private async recordPayoff(
    loanId: string,
    dto: PayoffLoanDto,
    account: Awaited<ReturnType<AccountsService['findById']>>,
    userId?: Types.ObjectId,
  ) {
    // Re-read under the claim: the balance may have moved since.
    const loan = await this.loanModel.findById(loanId);
    if (!loan || loan.status !== 'active' || money(loan.currentBalance) <= 0) {
      throw new BadRequestException('Only a loan that still has a balance can be paid off');
    }
    const paidAmount = money(dto.paidAmount);
    const paidDate = dto.paidDate ? new Date(dto.paidDate) : new Date();
    const balanceBefore = money(loan.currentBalance);
    const interestDue = this.interestFor(loan, balanceBefore);

    const interestOnPeriod = Math.min(paidAmount, interestDue);
    const principalPaid = money(Math.min(paidAmount - interestOnPeriod, balanceBefore));
    const extra = money(paidAmount - interestOnPeriod - principalPaid);
    const interestPaid = money(interestOnPeriod + extra);
    const writtenOff = money(balanceBefore - principalPaid + (interestDue - interestOnPeriod));

    const rate = await this.fxRate();
    const accountAmount = this.convert(paidAmount, loan.currency, account.currency, rate);

    // Use a scheduled payment in the same fortnight as the payoff (the one a
    // fortnight plan holds), so the payoff lands where it was paid. A payment
    // due in another fortnight is never borrowed: that would show the payoff
    // as paid in a later plan. Otherwise create one on the payoff date.
    const plannedOnes = await this.occurrenceModel.find({
      loanId: loan._id,
      status: 'planned',
      adhoc: { $ne: true },
    });
    let occurrence = pickInstallmentForFortnight(plannedOnes, paidDate);
    // One payment per loan per day: an omitted one on the payoff day is
    // reused (and omitted again on undo) instead of colliding with it.
    let reopenedOmitted = false;
    if (!occurrence) {
      const omittedSameDay = await this.occurrenceModel.findOneAndUpdate(
        { loanId: loan._id, date: this.atMidnight(paidDate), status: 'omitted' },
        { $set: { status: 'planned', amount: balanceBefore } },
        { new: true },
      );
      if (omittedSameDay) {
        occurrence = omittedSameDay;
        reopenedOmitted = true;
      }
    }
    const created = !occurrence;
    if (!occurrence) {
      const settledCount = await this.occurrenceModel.countDocuments({
        loanId: loan._id,
        status: { $in: ['confirmed', 'omitted'] },
      });
      occurrence = await this.occurrenceModel.create({
        loanId: loan._id,
        accountId: account._id,
        categoryId: loan.categoryId,
        date: await this.freeOccurrenceDate(loan._id, this.atMidnight(paidDate)),
        amount: balanceBefore,
        currency: loan.currency,
        status: 'planned',
        sequence: settledCount + 1,
      });
    }

    // Claim it, so a second click cannot pay the same loan off twice.
    const claimed = await this.occurrenceModel.updateOne(
      { _id: occurrence._id, status: 'planned' },
      { $set: { status: 'confirmed', updatedBy: userId } },
    );
    if (claimed.modifiedCount === 0) {
      throw new BadRequestException('This loan is already being paid off');
    }

    const parts = ['payoff'];
    if (loan.kind === 'interest_bearing' || extra > 0) {
      parts.push(`interest ${interestPaid.toFixed(2)}`, `principal ${principalPaid.toFixed(2)}`);
    }
    if (writtenOff > 0) parts.push(`written off ${writtenOff.toFixed(2)}`);
    if (account.currency !== loan.currency) {
      parts.push(
        `${loan.currency} ${paidAmount.toFixed(2)} settled as ${account.currency} ${accountAmount.toFixed(2)} at ${rate}`,
      );
    }

    let transaction;
    try {
      transaction = await this.transactionsService.create(
        {
          type: 'expense',
          accountId: account._id.toString(),
          categoryId: loan.categoryId.toString(),
          amount: accountAmount,
          currency: account.currency,
          exchangeRate: account.currency === loan.currency ? undefined : rate,
          date: paidDate.toISOString(),
          reference: `Loan payoff: ${loan.name}`,
          notes: [dto.note, parts.join(' · ')].filter(Boolean).join(' — '),
        },
        userId,
      );
    } catch (err) {
      // Nothing moved: give the payment back to the schedule.
      if (created) {
        await this.occurrenceModel.deleteOne({ _id: occurrence._id });
      } else {
        await this.occurrenceModel.updateOne(
          { _id: occurrence._id },
          { $set: { status: reopenedOmitted ? 'omitted' : 'planned' } },
        );
      }
      throw err;
    }

    await this.occurrenceModel.updateOne(
      { _id: occurrence._id },
      {
        $set: {
          payoff: true,
          payoffCreated: created,
          payoffReopenedOmitted: reopenedOmitted,
          paidAmount,
          balanceBefore,
          balanceAfter: 0,
          interestDue,
          interestPaid,
          principalPaid,
          interestCapitalized: 0,
          writtenOff,
          accountId: account._id,
          accountCurrency: account.currency,
          accountAmount,
          exchangeRate: account.currency === loan.currency ? 1 : rate,
          note: dto.note,
          confirmedTransactionId: transaction._id,
        },
      },
    );

    loan.currentBalance = 0;
    loan.interestPaidTotal = money(loan.interestPaidTotal + interestPaid);
    loan.principalPaidTotal = money(loan.principalPaidTotal + principalPaid);
    loan.payoffAmount = paidAmount;
    loan.payoffWrittenOff = writtenOff;
    loan.status = 'settled';
    loan.settledAt = paidDate;
    loan.isActive = false;
    loan.payoffStartedAt = undefined;
    loan.updatedBy = userId;
    await loan.save();
    await this.occurrenceModel.deleteMany({ loanId: loan._id, status: 'planned' });

    return this.findById(loan._id.toString());
  }

  /** Undoes the payoff of a loan: same rules as undoing any payment. */
  /**
   * (loanId, date) is unique. An extra payment on a day that already holds
   * one is stored a few milliseconds later — same day everywhere it shows.
   */
  private async freeOccurrenceDate(loanId: Types.ObjectId, day: Date): Promise<Date> {
    const taken = await this.occurrenceModel
      .find({ loanId, date: { $gte: day, $lt: new Date(day.getTime() + 1000) } })
      .select('date')
      .lean();
    const used = new Set(taken.map((t) => new Date(t.date).getTime()));
    let t = day.getTime();
    while (used.has(t)) t += 1;
    return new Date(t);
  }

  async undoPayoff(id: string, userId?: Types.ObjectId) {
    const loan = await this.loanModel.findById(id);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }
    const occurrence = await this.occurrenceModel.findOne({
      loanId: loan._id,
      status: 'confirmed',
      payoff: true,
    });
    if (!occurrence) {
      throw new BadRequestException('This loan has no payoff to undo');
    }
    await this.unconfirmOccurrence(occurrence._id.toString(), userId);
    return this.findById(id);
  }

  async omitOccurrence(id: string, userId?: Types.ObjectId) {
    const occurrence = await this.occurrenceModel.findById(id);
    if (!occurrence) {
      throw new NotFoundException('Loan payment occurrence not found');
    }
    if (occurrence.status !== 'planned') {
      throw new BadRequestException('Only planned occurrences can be omitted');
    }

    const loan = await this.loanModel.findById(occurrence.loanId);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    occurrence.status = 'omitted';
    occurrence.balanceBefore = money(loan.currentBalance);

    if (loan.kind === 'interest_bearing') {
      // Nothing was paid, so the whole interest for the period is added to
      // the balance and will itself earn interest next period.
      const interestDue = this.interestFor(loan, loan.currentBalance);
      occurrence.interestDue = interestDue;
      occurrence.interestCapitalized = interestDue;
      occurrence.balanceAfter = money(loan.currentBalance + interestDue);

      loan.currentBalance = occurrence.balanceAfter;
      loan.capitalizedInterest = money(loan.capitalizedInterest + interestDue);
      loan.updatedBy = userId;
      await loan.save();
    } else {
      occurrence.balanceAfter = occurrence.balanceBefore;
    }

    occurrence.updatedBy = userId;
    await occurrence.save();

    await this.afterBalanceChange(loan);
    return occurrence;
  }

  /**
   * Undoes a confirmed payment: voids its transaction and puts the loan back
   * exactly as it was before (balance, totals, interest). Only the latest
   * settled payment can be undone, the same rule as reactivating an omission.
   */
  async unconfirmOccurrence(id: string, userId?: Types.ObjectId) {
    const occurrence = await this.occurrenceModel.findById(id);
    if (!occurrence) {
      throw new NotFoundException('Loan payment occurrence not found');
    }
    if (occurrence.status !== 'confirmed') {
      throw new BadRequestException('Only confirmed payments can be undone');
    }

    const loan = await this.loanModel.findById(occurrence.loanId);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    // "Later" is by due date, and by the time it was settled when an ad-hoc
    // payment is involved (its date is the day paid, not a schedule slot).
    const settledAt = updatedAtOf(occurrence);
    const laterClauses: Record<string, unknown>[] = [
      { date: { $gt: occurrence.date } },
    ];
    if (settledAt) {
      laterClauses.push({ adhoc: true, updatedAt: { $gt: settledAt } });
      if (occurrence.adhoc) laterClauses.push({ updatedAt: { $gt: settledAt } });
    }
    const laterSettled = await this.occurrenceModel.countDocuments({
      loanId: loan._id,
      _id: { $ne: occurrence._id },
      status: { $in: ['confirmed', 'omitted'] },
      $or: laterClauses,
    });
    if (laterSettled > 0) {
      throw new BadRequestException(
        'A later payment has already been settled on this loan, so this one can no longer be undone. Undo the newer payments first.',
      );
    }
    if (paymentUndoBlockedByAdjustment(settledAt, loan.balanceAdjustments)) {
      throw new BadRequestException(
        'The balance was adjusted after this payment, so undoing it would wipe that adjustment. Undo the adjustment first.',
      );
    }

    // Claim it first, so two undos cannot both roll the balance back.
    const transactionId = occurrence.confirmedTransactionId;
    const claimed = await this.occurrenceModel.updateOne(
      {
        _id: occurrence._id,
        status: 'confirmed',
        confirmedTransactionId: transactionId,
      },
      { $set: { status: 'planned', updatedBy: userId } },
    );
    if (claimed.modifiedCount === 0) {
      throw new BadRequestException('This payment is already being undone');
    }

    loan.currentBalance = money(occurrence.balanceBefore);
    loan.interestPaidTotal = money(
      Math.max(0, loan.interestPaidTotal - (occurrence.interestPaid ?? 0)),
    );
    loan.principalPaidTotal = money(
      Math.max(0, loan.principalPaidTotal - (occurrence.principalPaid ?? 0)),
    );
    loan.capitalizedInterest = money(
      Math.max(
        0,
        loan.capitalizedInterest - (occurrence.interestCapitalized ?? 0),
      ),
    );
    if (loan.status === 'settled') {
      // This payment is what settled it.
      loan.status = 'active';
      loan.isActive = true;
      loan.settledAt = undefined;
    }
    if (occurrence.payoff) {
      loan.payoffAmount = undefined;
      loan.payoffWrittenOff = undefined;
    }
    loan.updatedBy = userId;
    await loan.save();

    if (occurrence.adhoc || (occurrence.payoff && occurrence.payoffCreated)) {
      // It only existed to hold this payment (a payoff or an ad-hoc abono):
      // not a payment on the schedule.
      await this.occurrenceModel.deleteOne({ _id: occurrence._id });
      if (transactionId) {
        const tx = await this.transactionsService
          .findById(transactionId.toString())
          .catch(() => null);
        if (tx && !tx.voidedAt) {
          await this.transactionsService.void(transactionId.toString(), userId);
        }
      }
      await this.afterBalanceChange(loan);
      return null;
    }

    if (loan.kind === 'interest_bearing') {
      // The next payment was sized on the balance this one left; it is
      // generated again once this one is settled.
      await this.occurrenceModel.deleteMany({
        loanId: loan._id,
        status: 'planned',
        date: { $gt: occurrence.date },
      });
    }

    const interestDue =
      loan.kind === 'interest_bearing'
        ? this.interestFor(loan, loan.currentBalance)
        : 0;
    await this.occurrenceModel.updateOne(
      { _id: occurrence._id },
      {
        $set: {
          amount:
            loan.kind === 'interest_bearing' ? interestDue : occurrence.amount,
          interestDue,
          balanceBefore: money(loan.currentBalance),
          balanceAfter: 0,
          interestPaid: 0,
          principalPaid: 0,
          interestCapitalized: 0,
          payoff: false,
          payoffCreated: false,
          payoffReopenedOmitted: false,
          ...(occurrence.payoffReopenedOmitted ? { status: 'omitted' } : {}),
          writtenOff: 0,
          accountId: loan.accountId,
        },
        $unset: {
          paidAmount: '',
          accountCurrency: '',
          accountAmount: '',
          exchangeRate: '',
          note: '',
          confirmedTransactionId: '',
          paymentKey: '',
          confirmingAt: '',
        },
      },
    );

    if (transactionId) {
      const tx = await this.transactionsService
        .findById(transactionId.toString())
        .catch(() => null);
      if (tx && !tx.voidedAt) {
        await this.transactionsService.void(transactionId.toString(), userId);
      }
    }

    await this.afterBalanceChange(loan);
    return this.occurrenceModel.findById(occurrence._id);
  }

  async reactivateOccurrence(id: string, userId?: Types.ObjectId) {
    const occurrence = await this.occurrenceModel.findById(id);
    if (!occurrence) {
      throw new NotFoundException('Loan payment occurrence not found');
    }
    if (occurrence.status !== 'omitted') {
      throw new BadRequestException('Only omitted occurrences can be reactivated');
    }

    const loan = await this.loanModel.findById(occurrence.loanId);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    // Undoing the capitalisation is only safe while nothing later has been
    // settled on top of it. An omission that did not touch the balance
    // (fixed instalments, or no interest capitalised) can always come back.
    const laterSettled =
      occurrence.interestCapitalized > 0
        ? await this.occurrenceModel.countDocuments({
            loanId: loan._id,
            date: { $gt: occurrence.date },
            status: { $in: ['confirmed', 'omitted'] },
          })
        : 0;
    if (laterSettled > 0) {
      throw new BadRequestException(
        'A later payment has already been settled on this loan, so this one can no longer be reactivated. Adjust the newer payments first.',
      );
    }

    if (occurrence.interestCapitalized > 0) {
      loan.currentBalance = money(loan.currentBalance - occurrence.interestCapitalized);
      loan.capitalizedInterest = money(
        Math.max(0, loan.capitalizedInterest - occurrence.interestCapitalized),
      );
      loan.updatedBy = userId;
      await loan.save();
    }

    occurrence.status = 'planned';
    occurrence.interestCapitalized = 0;
    occurrence.balanceAfter = 0;
    occurrence.amount =
      loan.kind === 'interest_bearing'
        ? this.interestFor(loan, loan.currentBalance)
        : loan.installmentAmount;
    occurrence.interestDue =
      loan.kind === 'interest_bearing' ? this.interestFor(loan, loan.currentBalance) : 0;
    occurrence.updatedBy = userId;
    await occurrence.save();

    await this.afterBalanceChange(loan);
    return occurrence;
  }

  async getAlerts(month?: string) {
    const { start, end } = this.parseMonth(month);
    const today = new Date();

    const items = await this.occurrenceModel
      .find({ status: 'planned', date: { $gte: start, $lte: end, $lt: today } })
      .sort({ date: 1 })
      .populate('loanId', 'name kind')
      .populate('accountId', 'name currency');

    return { count: items.length, items };
  }

  // ------------------------------------------------------------- schedule

  /**
   * History of what really happened, plus — for an open-payment loan — a
   * simulation of what follows if a given amount is paid each period. The
   * future of such a loan is not knowable: it depends on what gets paid.
   */
  async getSchedule(loanId: string, query: LoanProjectionQueryDto) {
    const loan = await this.loanModel.findById(loanId);
    if (!loan) {
      throw new NotFoundException('Loan not found');
    }

    // The simulation continues from the next payment already on the
    // calendar, so it never overlaps dates that are already history.
    const nextPlanned = await this.occurrenceModel
      .findOne({ loanId: loan._id, status: 'planned' })
      .sort({ date: 1 });
    const lastSettled = await this.occurrenceModel
      .findOne({ loanId: loan._id, status: { $in: ['confirmed', 'omitted'] } })
      .sort({ date: -1 });
    const projectionStart = nextPlanned
      ? new Date(nextPlanned.date)
      : lastSettled
        ? this.nextDateAfter(loan, lastSettled.date)
        : this.firstDate(loan);

    const history = await this.occurrenceModel
      .find({ loanId: loan._id, status: { $in: ['confirmed', 'omitted'] } })
      .sort({ date: 1, createdAt: 1 });

    // The payment that can be undone: the latest one settled, as long as no
    // adjustment was made after it.
    const lastConfirmed = [...history]
      .filter((item) => item.status === 'confirmed')
      .sort(
        (a, b) =>
          (updatedAtOf(a)?.getTime() ?? 0) - (updatedAtOf(b)?.getTime() ?? 0),
      )
      .pop();
    const rows = history.map((item, index) => ({
      sequence: index + 1,
      occurrenceId: item._id.toString(),
      date: item.date,
      status: item.status,
      paid: item.paidAmount ?? 0,
      interest: item.interestPaid,
      principal: item.principalPaid,
      capitalized: item.interestCapitalized,
      balanceBefore: item.balanceBefore,
      balanceAfter: item.balanceAfter,
      adhoc: Boolean(item.adhoc),
      payoff: Boolean(item.payoff),
      note: item.note,
      accountAmount: item.accountAmount,
      accountCurrency: item.accountCurrency,
      undoable:
        !!lastConfirmed &&
        lastConfirmed._id.equals(item._id) &&
        !paymentUndoBlockedByAdjustment(
          updatedAtOf(item),
          loan.balanceAdjustments,
        ),
      actual: true as const,
    }));
    const lastUndoableAdjustmentId = await this.undoableAdjustmentId(loan);

    const projection = this.project(loan, query, rows.length, projectionStart);

    return {
      loan: await this.decorateWithFx(loan),
      history: rows,
      lastUndoableAdjustmentId,
      projection: projection.rows,
      projectionBasis: projection.basis,
      projectionIsSimulation: loan.kind === 'interest_bearing',
      projectionNote:
        loan.kind === 'interest_bearing'
          ? 'A simulation, not a schedule: it assumes the same amount is paid every period. Paying more or less changes everything that follows.'
          : 'Fixed instalments with no interest, so the remaining schedule is exact.',
    };
  }

  private project(
    loan: LoanDocument,
    query: LoanProjectionQueryDto,
    offset: number,
    startDate: Date,
  ) {
    const maxPeriods = Math.min(query.maxPeriods ?? this.maxScheduledPeriods, 600);
    const rows: Array<Record<string, unknown>> = [];

    let balance = money(loan.currentBalance);
    if (balance <= 0 || loan.status !== 'active') {
      return { rows, basis: 0 };
    }

    const payment =
      loan.kind === 'fixed_installment'
        ? money(loan.installmentAmount)
        : money(query.paymentPerPeriod ?? this.defaultProjectionPayment(loan));

    if (payment <= 0) {
      return { rows, basis: payment };
    }

    let date = new Date(startDate);

    for (let index = 0; index < maxPeriods && balance > 0; index += 1) {
      const interest = this.interestFor(loan, balance);

      // A payment that does not even cover the interest never pays the loan
      // off; say so instead of looping to the cap.
      if (loan.kind === 'interest_bearing' && payment <= interest) {
        return {
          rows,
          basis: payment,
          neverSettles: true,
        } as { rows: Array<Record<string, unknown>>; basis: number; neverSettles: boolean };
      }

      const principal = Math.min(money(payment - interest), balance);
      const balanceAfter = money(balance - principal);

      rows.push({
        sequence: offset + index + 1,
        date: new Date(date),
        status: 'projected',
        paid: money(interest + principal),
        interest,
        principal,
        capitalized: 0,
        balanceAfter,
        actual: false,
      });

      balance = balanceAfter;
      date = this.nextDateAfter(loan, date);
    }

    return { rows, basis: payment };
  }

  private defaultProjectionPayment(loan: LoanDocument) {
    // Without a hypothesis, assume the interest plus a tenth of the balance,
    // which at least converges and shows the shape of the debt.
    return money(this.interestFor(loan, loan.currentBalance) + loan.currentBalance * 0.1);
  }

  // ---------------------------------------------------------- maintenance

  /**
   * Wipes loans and their occurrences and clears the shadow recurring
   * expenses the old loan code created. Confirmed transactions stay: those
   * are real money movements.
   */
  async resetAll(confirm: boolean) {
    const loans = await this.loanModel.find().select('name');
    const occurrences = await this.occurrenceModel.countDocuments();
    const legacy = await this.recurringExpensesService.purgeLegacyLoanPayments(confirm);

    const report = {
      loans: loans.map((loan) => ({ id: loan._id, name: loan.name })),
      loanOccurrences: occurrences,
      legacyRecurringExpenses: legacy,
      deleted: false,
      note: 'Transactions already confirmed are never deleted. Review those by hand if a loan payment was recorded twice.',
    };

    if (!confirm) {
      return { ...report, dryRun: true };
    }

    await this.occurrenceModel.deleteMany({});
    await this.loanModel.deleteMany({});

    return { ...report, deleted: true, dryRun: false };
  }

  // -------------------------------------------------------------- helpers

  private assertShape(loan: CreateLoanDto | LoanDocument) {
    if (loan.scheduleType === 'interval_days' && !loan.intervalDays) {
      throw new BadRequestException('An interval schedule needs the number of days between payments');
    }
    if (loan.scheduleType === 'monthly_days' && !(loan.daysOfMonth ?? []).length) {
      throw new BadRequestException('A monthly schedule needs at least one day of the month');
    }
    if (loan.kind === 'fixed_installment' && !loan.installmentAmount) {
      throw new BadRequestException('A fixed-instalment debt needs the amount due each period');
    }
    if (loan.kind === 'interest_bearing' && !loan.interestRatePercent) {
      throw new BadRequestException('An interest-bearing loan needs the rate charged per period');
    }
  }

  private interestFor(loan: LoanDocument, balance: number) {
    return interestForRules(loan, balance);
  }

  /** See splitPayment in loan-rules: interest first, then capital. */
  private splitPayment(loan: LoanDocument, balanceBefore: number, paidAmount: number) {
    return splitPaymentRules(loan, balanceBefore, paidAmount);
  }

  private transactionNote(
    loan: LoanDocument,
    split: { interestPaid: number; principalPaid: number; interestCapitalized: number },
    fx: {
      paidAmount: number;
      accountAmount: number;
      rate: number;
      debtCurrency: 'USD' | 'NIO';
      accountCurrency: 'USD' | 'NIO';
    },
  ) {
    const parts: string[] = [];

    if (loan.kind === 'interest_bearing') {
      parts.push(`interest ${split.interestPaid.toFixed(2)}`);
      parts.push(`principal ${split.principalPaid.toFixed(2)}`);
      if (split.interestCapitalized > 0) {
        parts.push(`capitalised ${split.interestCapitalized.toFixed(2)}`);
      }
    }

    if (fx.debtCurrency !== fx.accountCurrency) {
      parts.push(
        `${fx.debtCurrency} ${fx.paidAmount.toFixed(2)} settled as ${fx.accountCurrency} ${fx.accountAmount.toFixed(2)} at ${fx.rate}`,
      );
    }

    return [loan.notes, parts.join(' · ')].filter(Boolean).join(' — ');
  }

  /** Adds the paying account's currency view when the two differ. */
  private async decorateWithFx(
    loan: LoanDocument,
    duplicateRecurring: DuplicateRecurring[] = [],
  ) {
    const base = this.decorate(loan);
    const accountId =
      typeof loan.accountId === 'object' && loan.accountId !== null && '_id' in (loan.accountId as any)
        ? (loan.accountId as any)._id.toString()
        : loan.accountId.toString();

    let accountCurrency: 'USD' | 'NIO' = loan.currency;
    const populated = loan.accountId as unknown as { currency?: 'USD' | 'NIO' };
    if (populated && typeof populated === 'object' && populated.currency) {
      accountCurrency = populated.currency;
    } else {
      const account = await this.accountsService.findById(accountId);
      accountCurrency = account.currency;
    }

    const settledPayments = await this.occurrenceModel.countDocuments({
      loanId: loan._id,
      status: { $in: ['confirmed', 'omitted'] },
    });

    const rate = await this.fxRate();
    const nextDue =
      loan.kind === 'interest_bearing' ? base.nextInterestDue : money(loan.installmentAmount);

    return {
      ...base,
      duplicateRecurring,
      settledPayments,
      accountCurrency,
      exchangeRate: rate,
      crossCurrency: accountCurrency !== loan.currency,
      nextDueInAccountCurrency: this.convert(nextDue, loan.currency, accountCurrency, rate),
      balanceInAccountCurrency: this.convert(base.currentBalance, loan.currency, accountCurrency, rate),
    };
  }

  private decorate(loan: LoanDocument) {
    const plain = loan.toObject({ virtuals: true }) as Record<string, unknown>;
    const balance = money(loan.currentBalance);
    const remaining =
      loan.kind === 'fixed_installment' && loan.installmentAmount > 0
        ? Math.ceil(balance / loan.installmentAmount)
        : null;

    return {
      ...plain,
      debtType: debtTypeOf(loan.debtType),
      settledButOwed: isSettledButOwed(loan),
      currentBalance: balance,
      remainingInstallments: remaining,
      nextInterestDue: this.interestFor(loan, balance),
      progressPercent:
        loan.principal > 0 ? Math.min(100, Math.round(((loan.principal - balance) / loan.principal) * 100)) : 0,
    };
  }

  /** Writes the result of normalizeLoanState onto the document (not saved). */
  private applyState(
    loan: LoanDocument,
    state: ReturnType<typeof normalizeLoanState>,
    settledDate: Date = new Date(),
  ) {
    loan.status = state.status;
    loan.isActive = state.isActive;
    if (state.settledAt === 'set') loan.settledAt = settledDate;
    if (state.settledAt === 'clear') loan.settledAt = undefined;
    if (state.status === 'settled') loan.currentBalance = 0;
  }

  /** Settles the loan or makes sure the next payment exists. */
  private async afterBalanceChange(loan: LoanDocument) {
    if (loan.currentBalance <= 0 && loan.status === 'active') {
      this.applyState(loan, normalizeLoanState(loan));
      await loan.save();
      await this.occurrenceModel.deleteMany({ loanId: loan._id, status: 'planned' });
      return;
    }

    if (loan.status === 'active') {
      await this.ensurePlannedOccurrences(loan);
    }
  }

  private async rebuildSchedule(loan: LoanDocument, notBefore?: Date) {
    await this.occurrenceModel.deleteMany({ loanId: loan._id, status: 'planned' });
    await this.ensurePlannedOccurrences(loan, notBefore);
  }

  /**
   * A settled loan that owes money is active again. Instalments omitted from
   * today on were a side effect of it being "settled" (no money moved), so
   * they are cleared and the schedule starts at the next due date.
   */
  private async reopenSchedule(loan: LoanDocument) {
    const today = utcDay(new Date());
    await this.occurrenceModel.deleteMany({
      loanId: loan._id,
      status: 'omitted',
      date: { $gte: today },
      interestCapitalized: { $not: { $gt: 0 } },
    });
    await this.rebuildSchedule(loan, today);
  }

  /** Instalments that still have to exist for the balance, never counting ad-hoc payments. */
  private async settledInstallments(loan: LoanDocument) {
    return this.occurrenceModel.countDocuments({
      loanId: loan._id,
      status: { $in: ['confirmed', 'omitted'] },
      adhoc: { $ne: true },
    });
  }

  /**
   * A fixed-instalment debt gets its whole horizon generated, trimmed to what
   * the balance still needs (a big payment shortens the schedule). An
   * interest-bearing loan gets exactly one planned payment: the amount of
   * the next one depends on what is paid now. `notBefore` skips dates already
   * in the past (reopened debts do not start with overdue instalments).
   */
  private async ensurePlannedOccurrences(loan: LoanDocument, notBefore?: Date) {
    if (!loan.isActive || loan.status !== 'active') {
      return;
    }

    const settledCount = await this.settledInstallments(loan);
    const advance = (from: Date) => {
      let date = from;
      for (let guard = 0; notBefore && date < notBefore && guard < 2000; guard += 1) {
        date = this.nextDateAfter(loan, date);
      }
      return date;
    };
    const lastOccurrence = () =>
      this.occurrenceModel
        .findOne({ loanId: loan._id, adhoc: { $ne: true } })
        .sort({ date: -1 });

    if (loan.kind === 'interest_bearing') {
      const interest = this.interestFor(loan, loan.currentBalance);
      const planned = await this.occurrenceModel.countDocuments({
        loanId: loan._id,
        status: 'planned',
      });
      if (planned > 0) {
        // Sized on the balance of the moment: keep it in step with it.
        await this.occurrenceModel.updateMany(
          { loanId: loan._id, status: 'planned' },
          {
            $set: {
              amount: interest,
              interestDue: interest,
              balanceBefore: money(loan.currentBalance),
            },
          },
        );
        return;
      }
      const last = await lastOccurrence();
      const date = advance(last ? this.nextDateAfter(loan, last.date) : this.firstDate(loan));
      await this.occurrenceModel.create({
        loanId: loan._id,
        accountId: loan.accountId,
        categoryId: loan.categoryId,
        date,
        amount: interest,
        interestDue: interest,
        balanceBefore: money(loan.currentBalance),
        currency: loan.currency,
        status: 'planned',
        sequence: settledCount + 1,
      });
      return;
    }

    // fixed_installment — generate the horizon in one go.
    const remainingByBalance =
      loan.installmentAmount > 0 ? Math.ceil(loan.currentBalance / loan.installmentAmount) : 0;
    const cap = Math.min(
      loan.totalInstallments ? loan.totalInstallments - settledCount : remainingByBalance,
      remainingByBalance,
      this.maxScheduledPeriods,
    );

    let existing = await this.occurrenceModel
      .find({ loanId: loan._id, status: 'planned', adhoc: { $ne: true } })
      .sort({ date: 1 });
    if (existing.length > Math.max(cap, 0)) {
      // The balance needs fewer instalments than are scheduled: drop the last ones.
      const extra = existing.slice(Math.max(cap, 0));
      await this.occurrenceModel.deleteMany({ _id: { $in: extra.map((item) => item._id) } });
      existing = existing.slice(0, Math.max(cap, 0));
    }
    if (cap <= 0) {
      return;
    }

    const known = new Set(existing.map((item) => item.date.toISOString().slice(0, 10)));

    const last = await lastOccurrence();
    let date = advance(last ? this.nextDateAfter(loan, last.date) : this.firstDate(loan));
    const horizon = new Date();
    horizon.setMonth(horizon.getMonth() + this.monthsAhead);

    for (let index = existing.length; index < cap; index += 1) {
      if (date > horizon && index > 0) {
        break;
      }
      const key = date.toISOString().slice(0, 10);
      if (!known.has(key)) {
        await this.occurrenceModel.create({
          loanId: loan._id,
          accountId: loan.accountId,
          categoryId: loan.categoryId,
          date: new Date(date),
          amount: loan.installmentAmount,
          balanceBefore: 0,
          currency: loan.currency,
          status: 'planned',
          sequence: settledCount + index + 1,
        });
      }
      date = this.nextDateAfter(loan, date);
    }
  }

  private firstDate(loan: LoanDocument): Date {
    const start = loan.startDate ? new Date(loan.startDate) : new Date();
    if (loan.scheduleType === 'interval_days') {
      return start;
    }
    // monthly_days: the first configured day on or after the start date
    const days = [...(loan.daysOfMonth ?? [])].sort((a, b) => a - b);
    const candidate = days
      .map((day) => this.dayInMonth(start.getFullYear(), start.getMonth(), day))
      .find((date) => date >= this.atMidnight(start));
    return candidate ?? this.dayInMonth(start.getFullYear(), start.getMonth() + 1, days[0] ?? 1);
  }

  private nextDateAfter(loan: LoanDocument, reference: Date): Date {
    if (loan.scheduleType === 'interval_days') {
      const next = new Date(reference);
      next.setDate(next.getDate() + (loan.intervalDays ?? 30));
      return next;
    }

    const days = [...(loan.daysOfMonth ?? [1])].sort((a, b) => a - b);
    const ref = this.atMidnight(reference);

    for (const day of days) {
      const candidate = this.dayInMonth(ref.getFullYear(), ref.getMonth(), day);
      if (candidate > ref) {
        return candidate;
      }
    }
    return this.dayInMonth(ref.getFullYear(), ref.getMonth() + 1, days[0]);
  }

  /** Clamps to the end of short months: day 30 in February lands on the 28th/29th. */
  private dayInMonth(year: number, monthIndex: number, day: number): Date {
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    return new Date(year, monthIndex, Math.min(Math.max(day, 1), daysInMonth));
  }

  private atMidnight(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  private parseMonth(month?: string) {
    const now = new Date();
    let year = now.getFullYear();
    let monthIndex = now.getMonth();

    if (month) {
      const [yearStr, monthStr] = month.split('-');
      year = Number(yearStr);
      monthIndex = Math.max(0, Number(monthStr) - 1);
    }

    return {
      start: new Date(year, monthIndex, 1),
      end: new Date(year, monthIndex + 1, 0, 23, 59, 59, 999),
      year,
      monthIndex,
    };
  }
}
