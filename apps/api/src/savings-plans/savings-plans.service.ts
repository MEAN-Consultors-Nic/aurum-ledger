import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AccountsService } from '../accounts/accounts.service';
import { Category, CategoryDocument } from '../categories/schemas/category.schema';
import { parseDay } from '../fortnight-plans/fortnight-period';
import { SettingsService } from '../settings/settings.service';
import { Transaction, TransactionDocument } from '../transactions/schemas/transaction.schema';
import { TransactionsService } from '../transactions/transactions.service';
import {
  ConfirmContributionDto,
  CreateExtraContributionDto,
  CreateSavingsPlanDto,
  FilterSavingsPlanDto,
  PayoutSavingsPlanDto,
  SavingsOccurrenceQueryDto,
  UpdateSavingsPlanDto,
} from './dto/savings-plan.dto';
import {
  SavingsContribution,
  SavingsContributionDocument,
} from './schemas/savings-contribution.schema';
import { SavingsPlan, SavingsPlanDocument } from './schemas/savings-plan.schema';
import {
  contributionLegs,
  cycleProgress,
  round2,
  scheduleDates,
  splitPayout,
  startOfDay,
} from './savings-plans.logic';

/** A confirmation / payout older than this with no outcome is considered dead. */
const STALE_CLAIM_MS = 2 * 60 * 1000;
const DEFAULT_DAYS = [15, 30];

function dayString(date?: Date | null): string | null {
  if (!date) return null;
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function oid(value: string | Types.ObjectId): Types.ObjectId {
  return typeof value === 'string' ? new Types.ObjectId(value) : value;
}

@Injectable()
export class SavingsPlansService {
  private readonly logger = new Logger(SavingsPlansService.name);
  /** Contributions are generated this many months ahead, and again whenever plans are read. */
  private readonly monthsAhead = 6;

  constructor(
    @InjectModel(SavingsPlan.name)
    private readonly planModel: Model<SavingsPlanDocument>,
    @InjectModel(SavingsContribution.name)
    private readonly occurrenceModel: Model<SavingsContributionDocument>,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(Category.name)
    private readonly categoryModel: Model<CategoryDocument>,
    private readonly accountsService: AccountsService,
    private readonly transactionsService: TransactionsService,
    private readonly settingsService: SettingsService,
    private readonly config: ConfigService,
  ) {}

  /** One global rate (córdobas per dollar): Settings, then FX_USD_TO_NIO, then 36. */
  private async fxRate(): Promise<number> {
    const fromSettings = await this.settingsService.getNumber('fxUsdToNio');
    if (fromSettings && fromSettings > 0) return fromSettings;
    const raw = Number(this.config.get<string>('FX_USD_TO_NIO') ?? '36');
    return Number.isFinite(raw) && raw > 0 ? raw : 36;
  }

  // ================================================================ plans

  async create(dto: CreateSavingsPlanDto, userId?: Types.ObjectId) {
    const account = await this.accountsService.findById(dto.toAccountId);
    if (dto.defaultFromAccountId) {
      await this.assertSourceAccount(dto.defaultFromAccountId, dto.toAccountId);
    }
    const startDate = dto.startDate ? parseDay(dto.startDate) : startOfDay(new Date());
    const payoutDate = dto.payoutDate ? parseDay(dto.payoutDate) : undefined;
    if (payoutDate && payoutDate < startDate) {
      throw new BadRequestException('The payout date must be after the start date.');
    }

    const plan = await this.planModel.create({
      name: dto.name.trim(),
      toAccountId: oid(dto.toAccountId),
      currency: account.currency,
      amountPerPeriod: round2(dto.amountPerPeriod),
      defaultFromAccountId: dto.defaultFromAccountId ? oid(dto.defaultFromAccountId) : undefined,
      daysOfMonth: dto.daysOfMonth?.length ? dto.daysOfMonth : DEFAULT_DAYS,
      startDate,
      payoutDate,
      cycleStartDate: startDate,
      isActive: true,
      notes: dto.notes,
      createdBy: userId,
      updatedBy: userId,
    });
    await this.ensureOccurrences(plan);
    return this.viewOne(plan);
  }

  async findAll(filter: FilterSavingsPlanDto) {
    const query: Record<string, unknown> = {};
    if (filter.isActive !== undefined) query.isActive = filter.isActive === 'true';
    const plans = await this.planModel.find(query).sort({ isActive: -1, name: 1 });
    await this.reconcileVoided();
    for (const plan of plans) {
      if (plan.isActive) await this.ensureOccurrences(plan);
    }
    return this.views(plans);
  }

  async findOne(id: string) {
    const plan = await this.requirePlan(id);
    await this.reconcileVoided(plan._id);
    if (plan.isActive) await this.ensureOccurrences(plan);
    return this.viewOne(plan);
  }

  async update(id: string, dto: UpdateSavingsPlanDto, userId?: Types.ObjectId) {
    const plan = await this.requirePlan(id);
    const today = startOfDay(new Date());
    let scheduleChanged = false;

    if (dto.name !== undefined) plan.name = dto.name.trim();
    if (dto.notes !== undefined) plan.notes = dto.notes;

    if (dto.toAccountId && dto.toAccountId !== plan.toAccountId.toString()) {
      const confirmed = await this.occurrenceModel.countDocuments({
        planId: plan._id,
        status: 'confirmed',
      });
      if (confirmed > 0 || plan.payouts.length > 0) {
        throw new BadRequestException(
          'This plan already has recorded contributions, so its savings account cannot change. Create a new plan instead.',
        );
      }
      const account = await this.accountsService.findById(dto.toAccountId);
      plan.toAccountId = oid(dto.toAccountId);
      plan.currency = account.currency;
      await this.occurrenceModel.updateMany(
        { planId: plan._id, status: 'planned', extra: false },
        { $set: { currency: account.currency } },
      );
    }

    if (dto.defaultFromAccountId !== undefined) {
      if (dto.defaultFromAccountId) {
        await this.assertSourceAccount(dto.defaultFromAccountId, plan.toAccountId.toString());
        plan.defaultFromAccountId = oid(dto.defaultFromAccountId);
      } else {
        plan.defaultFromAccountId = undefined;
      }
      // The paying account of upcoming contributions follows the plan's default.
      await this.occurrenceModel.updateMany(
        { planId: plan._id, status: 'planned', extra: false, date: { $gte: today } },
        plan.defaultFromAccountId
          ? { $set: { fromAccountId: plan.defaultFromAccountId } }
          : { $unset: { fromAccountId: '' } },
      );
    }

    if (dto.daysOfMonth) {
      plan.daysOfMonth = dto.daysOfMonth;
      scheduleChanged = true;
    }
    if (dto.startDate) {
      plan.startDate = parseDay(dto.startDate);
      scheduleChanged = true;
    }
    if (dto.payoutDate !== undefined) {
      plan.payoutDate = dto.payoutDate ? parseDay(dto.payoutDate) : undefined;
      scheduleChanged = true;
    }
    if (plan.payoutDate && plan.payoutDate < plan.startDate) {
      throw new BadRequestException('The payout date must be after the start date.');
    }

    if (dto.amountPerPeriod !== undefined) {
      plan.amountPerPeriod = round2(dto.amountPerPeriod);
    }
    if (dto.isActive !== undefined) plan.isActive = dto.isActive;
    plan.updatedBy = userId;
    await plan.save();

    if (dto.amountPerPeriod !== undefined) {
      // "Applies to upcoming contributions": planned ones from today on. Confirmed
      // (history), omitted, past and extra contributions never move.
      await this.occurrenceModel.updateMany(
        {
          planId: plan._id,
          status: 'planned',
          extra: false,
          date: { $gte: today },
        },
        { $set: { amount: plan.amountPerPeriod } },
      );
    }

    if (!plan.isActive) {
      await this.removeUpcoming(plan._id);
    } else {
      if (scheduleChanged || dto.isActive === true) await this.dropOffScheduleUpcoming(plan);
      await this.ensureOccurrences(plan);
    }
    return this.viewOne(plan);
  }

  /**
   * Deletes a plan that never recorded money. With history the plan is kept
   * (switch it off instead) so contributions stay traceable.
   */
  async remove(id: string) {
    const plan = await this.requirePlan(id);
    const confirmed = await this.occurrenceModel.countDocuments({
      planId: plan._id,
      status: 'confirmed',
    });
    if (confirmed > 0 || plan.payouts.length > 0) {
      throw new BadRequestException(
        'This plan has recorded contributions. Disable it instead: upcoming contributions are removed and the history stays.',
      );
    }
    await this.occurrenceModel.deleteMany({ planId: plan._id });
    await this.planModel.deleteOne({ _id: plan._id });
    return { deleted: true, id };
  }

  // ========================================================= contributions

  async listContributions(planId: string) {
    const plan = await this.requirePlan(planId);
    await this.reconcileVoided(plan._id);
    if (plan.isActive) await this.ensureOccurrences(plan);
    const items = await this.occurrenceModel
      .find({ planId: plan._id })
      .sort({ date: 1 })
      .lean();
    return this.decorate(items, new Map([[plan._id.toString(), plan.name]]));
  }

  /** Occurrences of every plan in a month (the planner and alerts read this). */
  async listOccurrences(query: SavingsOccurrenceQueryDto) {
    const now = new Date();
    let year = now.getFullYear();
    let monthIndex = now.getMonth();
    if (query.month) {
      const [y, m] = query.month.split('-');
      year = Number(y);
      monthIndex = Math.max(0, Number(m) - 1);
    }
    await this.generateForMonth(query.month ?? `${year}-${String(monthIndex + 1).padStart(2, '0')}`);
    const filter: Record<string, unknown> = {
      date: {
        $gte: new Date(year, monthIndex, 1),
        $lte: new Date(year, monthIndex + 1, 0, 23, 59, 59, 999),
      },
    };
    if (query.planId) filter.planId = oid(query.planId);
    const items = await this.occurrenceModel.find(filter).sort({ date: 1 }).lean();
    const plans = await this.planModel.find({ _id: { $in: items.map((i) => i.planId) } });
    return this.decorate(items, new Map(plans.map((p) => [p._id.toString(), p.name])));
  }

  /**
   * Makes sure every active plan has its contributions for a month (the
   * planner reads fortnights, whose month may have never been listed), and
   * puts back to planned those whose transfer was voided in Transactions.
   */
  async generateForMonth(month: string) {
    await this.reconcileVoided();
    const [year, m] = month.split('-').map(Number);
    const plans = await this.planModel.find({ isActive: true });
    for (const plan of plans) {
      const dates = scheduleDates({
        daysOfMonth: plan.daysOfMonth,
        startDate: plan.startDate,
        payoutDate: plan.payoutDate,
        from: new Date(year, m - 1, 1),
        monthsAhead: 0,
      });
      await this.createMissing(plan, dates);
    }
  }

  /**
   * Confirming a contribution is a TRANSFER from the paying account to the
   * savings account — never an expense. A córdoba plan paid from a dollar
   * account debits dollars at the global rate and credits the exact plan
   * amount. The occurrence is claimed atomically first, so a double click or a
   * second tab cannot move the money twice.
   */
  async confirmOccurrence(
    id: string,
    userId?: Types.ObjectId,
    options: ConfirmContributionDto = {},
  ) {
    const occurrence = await this.requireOccurrence(id);
    if (occurrence.status !== 'planned') {
      throw new BadRequestException('Only planned contributions can be confirmed');
    }
    const plan = await this.requirePlan(occurrence.planId.toString());

    const fromId =
      options.fromAccountId ??
      occurrence.fromAccountId?.toString() ??
      plan.defaultFromAccountId?.toString();
    if (!fromId) {
      throw new BadRequestException('Choose the account the money came from.');
    }
    if (fromId === plan.toAccountId.toString()) {
      throw new BadRequestException('A contribution must come from a different account than the savings account.');
    }
    const from = await this.accountsService.findById(fromId);
    const to = await this.accountsService.findById(plan.toAccountId.toString());
    const amount = round2(options.amount ?? occurrence.amount);
    if (!(amount > 0)) {
      throw new BadRequestException('The amount saved must be greater than zero');
    }
    const fx = await this.fxRate();
    const legs = contributionLegs({
      amount,
      planCurrency: to.currency,
      fromCurrency: from.currency,
      fxRate: fx,
    });
    if (!(legs.fromAmount >= 0.01)) {
      throw new BadRequestException('The amount is too small to record.');
    }
    const paidDate = options.paidDate ? new Date(options.paidDate) : occurrence.date;

    await this.claimConfirmation(occurrence._id);

    let transactionId: Types.ObjectId;
    try {
      // A previous attempt that died after moving the money but before saving
      // the occurrence left its transfer behind: adopt it instead of repeating it.
      const orphan = await this.transactionModel
        .findOne({
          planLineId: occurrence._id,
          type: 'transfer',
          flow: 'out',
          voidedAt: { $exists: false },
        })
        .lean();
      if (orphan) {
        transactionId = orphan._id;
      } else {
        const result = await this.transactionsService.createTransfer(
          {
            fromAccountId: fromId,
            toAccountId: plan.toAccountId.toString(),
            amount: legs.fromAmount,
            currency: from.currency,
            exchangeRate: legs.exchangeRate,
            date: paidDate.toISOString(),
            reference: `Savings: ${plan.name}`,
            notes: options.note,
          },
          userId,
          // `planLineId` doubles as the link back to this occurrence (crash recovery).
          { planLineId: occurrence._id, toAmount: legs.toAmount },
        );
        transactionId = result.out._id;
      }
    } catch (err) {
      await this.occurrenceModel.updateOne(
        { _id: occurrence._id, status: 'planned' },
        { $unset: { confirmingAt: '' } },
      );
      throw err;
    }

    await this.occurrenceModel.updateOne(
      { _id: occurrence._id, status: 'planned' },
      {
        $set: {
          status: 'confirmed',
          fromAccountId: oid(fromId),
          paidAmount: amount,
          paidDate,
          accountAmount: legs.fromAmount,
          accountCurrency: from.currency,
          exchangeRate: legs.exchangeRate,
          confirmedTransactionId: transactionId,
          note: options.note,
          updatedBy: userId,
        },
        $unset: { confirmingAt: '' },
      },
    );
    return this.occurrenceModel.findById(occurrence._id);
  }

  /** A contribution that is not on the schedule (an extra deposit). */
  async createExtraContribution(
    planId: string,
    dto: CreateExtraContributionDto,
    userId?: Types.ObjectId,
  ) {
    const plan = await this.requirePlan(planId);
    const date = dto.date ? new Date(dto.date) : startOfDay(new Date());
    const created = await this.occurrenceModel.create({
      planId: plan._id,
      date,
      amount: round2(dto.amount),
      currency: plan.currency,
      status: 'planned',
      fromAccountId: oid(dto.fromAccountId),
      extra: true,
      updatedBy: userId,
    });
    try {
      return await this.confirmOccurrence(
        created._id.toString(),
        userId,
        { amount: dto.amount, fromAccountId: dto.fromAccountId, paidDate: date.toISOString(), note: dto.note },
      );
    } catch (err) {
      await this.occurrenceModel.deleteOne({ _id: created._id, status: 'planned' });
      throw err;
    }
  }

  /**
   * Undo: voids the transfer (both legs) and returns the contribution to
   * planned. An extra contribution only existed as a record, so it is deleted.
   * The status flips atomically first; if voiding fails it is put back.
   */
  async unconfirmOccurrence(id: string, userId?: Types.ObjectId) {
    const before = await this.occurrenceModel.findOneAndUpdate(
      { _id: id, status: 'confirmed' },
      {
        $set: { status: 'planned', updatedBy: userId },
        $unset: {
          paidAmount: '',
          paidDate: '',
          accountAmount: '',
          accountCurrency: '',
          exchangeRate: '',
          confirmedTransactionId: '',
          note: '',
          confirmingAt: '',
        },
      },
      { new: false },
    );
    if (!before) {
      const exists = await this.occurrenceModel.exists({ _id: id });
      if (!exists) throw new NotFoundException('Contribution not found');
      throw new BadRequestException('Only confirmed contributions can be undone');
    }

    try {
      if (before.confirmedTransactionId) {
        const tx = await this.transactionModel.findById(before.confirmedTransactionId).lean();
        if (tx && !tx.voidedAt) {
          await this.transactionsService.void(before.confirmedTransactionId.toString(), userId);
        }
      }
    } catch (err) {
      await this.occurrenceModel.updateOne(
        { _id: before._id, status: 'planned' },
        {
          $set: {
            status: 'confirmed',
            paidAmount: before.paidAmount,
            paidDate: before.paidDate,
            accountAmount: before.accountAmount,
            accountCurrency: before.accountCurrency,
            exchangeRate: before.exchangeRate,
            confirmedTransactionId: before.confirmedTransactionId,
            note: before.note,
          },
        },
      );
      throw err;
    }

    if (before.extra) {
      await this.occurrenceModel.deleteOne({ _id: before._id, status: 'planned' });
      return { ...before.toObject(), status: 'deleted' };
    }
    return this.occurrenceModel.findById(before._id);
  }

  async omitOccurrence(id: string, userId?: Types.ObjectId) {
    const updated = await this.occurrenceModel.findOneAndUpdate(
      { _id: id, status: 'planned', confirmingAt: { $exists: false } },
      { $set: { status: 'omitted', updatedBy: userId } },
      { new: true },
    );
    if (!updated) {
      await this.requireOccurrence(id);
      throw new BadRequestException('Only planned contributions can be omitted');
    }
    return updated;
  }

  async reactivateOccurrence(id: string, userId?: Types.ObjectId) {
    const updated = await this.occurrenceModel.findOneAndUpdate(
      { _id: id, status: 'omitted' },
      { $set: { status: 'planned', updatedBy: userId } },
      { new: true },
    );
    if (!updated) {
      await this.requireOccurrence(id);
      throw new BadRequestException('Only omitted contributions can be reactivated');
    }
    return updated;
  }

  // ================================================================ payout

  /**
   * The scheme gives the money back. `amount` is everything received, in the
   * savings account's currency:
   *  - more than the savings balance → the excess is booked first as INCOME in
   *    the savings account (interest / bonus, `categoryId` required), so the
   *    balance equals what was received;
   *  - less → only that amount moves; the rest stays in the savings account.
   * Then `amount` is TRANSFERRED to the chosen account. `closePlan` ends the
   * plan; otherwise a new cycle starts (`nextPayoutDate` optional).
   */
  async payout(id: string, dto: PayoutSavingsPlanDto, userId?: Types.ObjectId) {
    const plan = await this.requirePlan(id);
    if (dto.toAccountId === plan.toAccountId.toString()) {
      throw new BadRequestException('Choose a different account to receive the money.');
    }
    const savings = await this.accountsService.findById(plan.toAccountId.toString());
    const destination = await this.accountsService.findById(dto.toAccountId);
    const balance = await this.accountsService.getCurrentBalance(savings);
    const split = splitPayout(dto.amount, balance);

    if (split.interest > 0) {
      if (!dto.categoryId) {
        throw new BadRequestException(
          `You received ${split.amount.toFixed(2)} but the savings account holds ${balance.toFixed(2)}. Pick an income category for the extra ${split.interest.toFixed(2)} (interest / bonus).`,
        );
      }
      const category = await this.categoryModel.findOne({
        _id: dto.categoryId,
        deletedAt: { $exists: false },
      });
      if (!category) throw new NotFoundException('Category not found');
      if (category.type !== 'income') {
        throw new BadRequestException('The interest must be booked in an income category.');
      }
    }

    const date = dto.date ? new Date(dto.date) : startOfDay(new Date());
    const nextPayout = dto.nextPayoutDate ? parseDay(dto.nextPayoutDate) : undefined;

    const claimed = await this.planModel.findOneAndUpdate(
      {
        _id: plan._id,
        $or: [
          { payoutStartedAt: { $exists: false } },
          { payoutStartedAt: { $lt: new Date(Date.now() - STALE_CLAIM_MS) } },
        ],
      },
      { $set: { payoutStartedAt: new Date() } },
      { new: true, projection: { _id: 1 } },
    );
    if (!claimed) {
      throw new ConflictException('A payout of this plan is already being recorded.');
    }

    let incomeTx: { _id: Types.ObjectId } | undefined;
    let transfer: { out: { _id: Types.ObjectId } };
    try {
      if (split.interest > 0) {
        incomeTx = await this.transactionsService.create(
          {
            type: 'income',
            accountId: savings._id.toString(),
            categoryId: dto.categoryId,
            amount: split.interest,
            currency: savings.currency,
            date: date.toISOString(),
            reference: `Savings payout, interest: ${plan.name}`,
            notes: dto.note,
          },
          userId,
        );
      }
      const fx = await this.fxRate();
      try {
        transfer = await this.transactionsService.createTransfer(
          {
            fromAccountId: savings._id.toString(),
            toAccountId: destination._id.toString(),
            amount: split.amount,
            currency: savings.currency,
            exchangeRate: savings.currency !== destination.currency ? fx : undefined,
            date: date.toISOString(),
            reference: `Savings payout: ${plan.name}`,
            notes: dto.note,
          },
          userId,
        );
      } catch (err) {
        if (incomeTx) await this.transactionsService.void(incomeTx._id.toString(), userId);
        throw err;
      }
    } catch (err) {
      await this.planModel.updateOne({ _id: plan._id }, { $unset: { payoutStartedAt: '' } });
      throw err;
    }

    const set: Record<string, unknown> = {
      updatedBy: userId,
      cycleStartDate: new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1),
    };
    const unset: Record<string, ''> = { payoutStartedAt: '' };
    if (dto.closePlan) {
      set.isActive = false;
    } else if (nextPayout) {
      set.payoutDate = nextPayout;
    } else if (plan.payoutDate && plan.payoutDate <= date) {
      unset.payoutDate = '';
    }
    await this.planModel.updateOne(
      { _id: plan._id },
      {
        $set: set,
        $unset: unset,
        $push: {
          payouts: {
            date,
            amount: split.amount,
            interest: split.interest,
            toAccountId: destination._id,
            transactionId: transfer.out._id,
            incomeTransactionId: incomeTx?._id,
            note: dto.note,
          },
        },
      },
    );

    const updated = await this.requirePlan(id);
    if (dto.closePlan) {
      await this.occurrenceModel.deleteMany({
        planId: plan._id,
        status: { $in: ['planned', 'omitted'] },
        extra: false,
        date: { $gt: date },
      });
    } else {
      await this.dropOffScheduleUpcoming(updated);
      await this.ensureOccurrences(updated);
    }

    return {
      plan: await this.viewOne(updated),
      payout: {
        received: split.amount,
        interest: split.interest,
        remainingInSavings: split.remaining,
        balanceBefore: round2(balance),
        currency: savings.currency,
        transactionId: transfer.out._id,
        incomeTransactionId: incomeTx?._id,
      },
    };
  }

  // ============================================================== internals

  private async requirePlan(id: string): Promise<SavingsPlanDocument> {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid plan id');
    const plan = await this.planModel.findById(id);
    if (!plan) throw new NotFoundException('Savings plan not found');
    return plan;
  }

  private async requireOccurrence(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new BadRequestException('Invalid contribution id');
    const occurrence = await this.occurrenceModel.findById(id);
    if (!occurrence) throw new NotFoundException('Contribution not found');
    return occurrence;
  }

  private async assertSourceAccount(fromId: string, toId: string) {
    await this.accountsService.findById(fromId);
    if (fromId === toId) {
      throw new BadRequestException('The paying account must differ from the savings account.');
    }
  }

  private async claimConfirmation(occurrenceId: Types.ObjectId) {
    const claimed = await this.occurrenceModel.findOneAndUpdate(
      {
        _id: occurrenceId,
        status: 'planned',
        $or: [
          { confirmingAt: { $exists: false } },
          { confirmingAt: { $lt: new Date(Date.now() - STALE_CLAIM_MS) } },
        ],
      },
      { $set: { confirmingAt: new Date() } },
      { new: true, projection: { _id: 1 } },
    );
    if (!claimed) {
      throw new ConflictException(
        'This contribution was just changed (maybe in another tab). Refresh and try again.',
      );
    }
  }

  /** Creates the contributions of the next months that do not exist yet. */
  private async ensureOccurrences(plan: SavingsPlanDocument) {
    if (!plan.isActive) return;
    const now = new Date();
    const dates = scheduleDates({
      daysOfMonth: plan.daysOfMonth,
      startDate: plan.startDate,
      payoutDate: plan.payoutDate,
      from: new Date(now.getFullYear(), now.getMonth(), 1),
      monthsAhead: this.monthsAhead,
    });
    await this.createMissing(plan, dates);
  }

  private async createMissing(plan: SavingsPlanDocument, dates: Date[]) {
    if (dates.length === 0) return;
    const existing = await this.occurrenceModel
      .find({
        planId: plan._id,
        extra: false,
        date: { $in: dates },
      })
      .select('date')
      .lean();
    const have = new Set(existing.map((item) => item.date.getTime()));
    for (const date of dates) {
      if (have.has(date.getTime())) continue;
      try {
        await this.occurrenceModel.create({
          planId: plan._id,
          date,
          amount: plan.amountPerPeriod,
          currency: plan.currency,
          status: 'planned',
          fromAccountId: plan.defaultFromAccountId,
          extra: false,
        });
      } catch (err) {
        // Two readers generating the same month at once: the unique index decides.
        if ((err as { code?: number }).code !== 11000) throw err;
      }
    }
  }

  /** Upcoming planned / omitted contributions that no longer match the schedule. */
  private async dropOffScheduleUpcoming(plan: SavingsPlanDocument) {
    const today = startOfDay(new Date());
    const wanted = new Set(
      scheduleDates({
        daysOfMonth: plan.daysOfMonth,
        startDate: plan.startDate,
        payoutDate: plan.payoutDate,
        from: new Date(today.getFullYear(), today.getMonth(), 1),
        monthsAhead: this.monthsAhead + 12,
      }).map((d) => d.getTime()),
    );
    const upcoming = await this.occurrenceModel
      .find({
        planId: plan._id,
        extra: false,
        status: { $in: ['planned', 'omitted'] },
        date: { $gte: today },
      })
      .select('date status')
      .lean();
    const stale = upcoming.filter((o) => !wanted.has(o.date.getTime())).map((o) => o._id);
    if (stale.length > 0) {
      await this.occurrenceModel.deleteMany({ _id: { $in: stale }, status: { $in: ['planned', 'omitted'] } });
    }
  }

  /** Switching a plan off drops what has not happened; confirmed history stays. */
  private async removeUpcoming(planId: Types.ObjectId) {
    await this.occurrenceModel.deleteMany({
      planId,
      extra: false,
      status: { $in: ['planned', 'omitted'] },
      date: { $gte: startOfDay(new Date()) },
    });
  }

  /**
   * A transfer voided from Transactions does not roll the contribution back by
   * itself: put those contributions back to planned (extra ones are deleted),
   * so the savings page and the planner stop showing money that is not there.
   */
  private async reconcileVoided(planId?: Types.ObjectId) {
    const confirmed = await this.occurrenceModel
      .find({
        status: 'confirmed',
        confirmedTransactionId: { $exists: true },
        ...(planId ? { planId } : {}),
      })
      .select('confirmedTransactionId extra')
      .lean();
    if (confirmed.length === 0) return;
    const voided = new Set(
      (
        await this.transactionModel
          .find({
            _id: { $in: confirmed.map((c) => c.confirmedTransactionId) },
            voidedAt: { $exists: true },
          })
          .select('_id')
          .lean()
      ).map((t) => t._id.toString()),
    );
    for (const occ of confirmed) {
      if (!occ.confirmedTransactionId || !voided.has(occ.confirmedTransactionId.toString())) {
        continue;
      }
      if (occ.extra) {
        await this.occurrenceModel.deleteOne({ _id: occ._id, status: 'confirmed' });
        continue;
      }
      await this.occurrenceModel.updateOne(
        { _id: occ._id, status: 'confirmed', confirmedTransactionId: occ.confirmedTransactionId },
        {
          $set: { status: 'planned' },
          $unset: {
            paidAmount: '',
            paidDate: '',
            accountAmount: '',
            accountCurrency: '',
            exchangeRate: '',
            confirmedTransactionId: '',
          },
        },
      );
      this.logger.log(`Contribution ${occ._id.toString()} back to planned: its transfer was voided.`);
    }
  }

  private decorate(
    items: Array<Record<string, any>>, // eslint-disable-line @typescript-eslint/no-explicit-any
    planNames: Map<string, string>,
  ) {
    return items.map((item) => ({
      ...item,
      planName: planNames.get(String(item.planId)) ?? null,
      day: dayString(item.date as Date),
      paidDay: dayString(item.paidDate as Date | undefined),
      overdue: item.status === 'planned' && startOfDay(item.date as Date) < startOfDay(new Date()),
    }));
  }

  private async viewOne(plan: SavingsPlanDocument) {
    const [view] = await this.views([plan]);
    return view;
  }

  /** Plans with their account, progress and next contribution, ready to show. */
  private async views(plans: SavingsPlanDocument[]) {
    if (plans.length === 0) return [];
    const accounts = (await this.accountsService.findAll({
      includeBalance: 'true',
    })) as unknown as Array<{
      _id: Types.ObjectId;
      name: string;
      type: string;
      currency: string;
      isActive: boolean;
      currentBalance?: number;
    }>;
    const byId = new Map(accounts.map((a) => [a._id.toString(), a]));
    const brief = (id?: Types.ObjectId) => {
      const a = id ? byId.get(id.toString()) : undefined;
      return a
        ? {
            _id: a._id,
            name: a.name,
            type: a.type,
            currency: a.currency,
            balance: round2(a.currentBalance ?? 0),
          }
        : null;
    };

    const now = new Date();
    const today = startOfDay(now);
    const result = [];
    for (const plan of plans) {
      const cycleStart = plan.cycleStartDate ?? plan.startDate;
      const [saved] = await this.occurrenceModel.aggregate<{ total: number; count: number }>([
        {
          $match: {
            planId: plan._id,
            status: 'confirmed',
            date: { $gte: cycleStart },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: { $ifNull: ['$paidAmount', '$amount'] } },
            count: { $sum: 1 },
          },
        },
      ]);
      const next = await this.occurrenceModel
        .findOne({ planId: plan._id, status: 'planned', extra: false, date: { $gte: today } })
        .sort({ date: 1 })
        .lean();
      const overdueCount = await this.occurrenceModel.countDocuments({
        planId: plan._id,
        status: 'planned',
        extra: false,
        date: { $lt: today },
      });

      // What the cycle should hold at the payout if everything left is saved.
      let projectedTotal: number | null = null;
      if (plan.payoutDate && plan.isActive) {
        const months =
          (plan.payoutDate.getFullYear() - today.getFullYear()) * 12 +
          (plan.payoutDate.getMonth() - today.getMonth());
        const remaining = scheduleDates({
          daysOfMonth: plan.daysOfMonth,
          startDate: plan.startDate,
          payoutDate: plan.payoutDate,
          from: new Date(today.getFullYear(), today.getMonth(), 1),
          monthsAhead: Math.max(0, months),
        }).filter((d) => d >= today);
        const settled = await this.occurrenceModel
          .find({
            planId: plan._id,
            extra: false,
            status: { $in: ['confirmed', 'omitted'] },
            date: { $gte: today },
          })
          .select('date')
          .lean();
        const settledDays = new Set(settled.map((s) => s.date.getTime()));
        const upcoming = remaining.filter((d) => !settledDays.has(d.getTime())).length;
        projectedTotal = round2((saved?.total ?? 0) + upcoming * plan.amountPerPeriod);
      }

      const to = brief(plan.toAccountId);
      const object = plan.toObject();
      result.push({
        ...object,
        startDay: dayString(plan.startDate),
        payoutDay: dayString(plan.payoutDate),
        cycleStartDay: dayString(cycleStart),
        toAccount: to,
        defaultFromAccount: brief(plan.defaultFromAccountId),
        accountBalance: to?.balance ?? 0,
        savedThisCycle: round2(saved?.total ?? 0),
        contributionsThisCycle: saved?.count ?? 0,
        projectedTotal,
        nextContribution: next
          ? { _id: next._id, day: dayString(next.date), amount: next.amount }
          : null,
        overdueCount,
        daysToPayout: plan.payoutDate
          ? Math.ceil((startOfDay(plan.payoutDate).getTime() - today.getTime()) / 86_400_000)
          : null,
        cycleProgress: cycleProgress(cycleStart, plan.payoutDate, now),
        payouts: (object.payouts ?? []).map((p) => ({ ...p, day: dayString(p.date) })),
      });
    }
    return result;
  }
}
