import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type LoanPaymentOccurrenceDocument = HydratedDocument<LoanPaymentOccurrence>;

/**
 * One scheduled payment. For an interest-bearing loan only the next one
 * exists at any time: what comes after depends on how much is actually paid.
 */
@Schema({ timestamps: true })
export class LoanPaymentOccurrence {
  @Prop({ type: Types.ObjectId, ref: 'Loan', required: true })
  loanId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Account', required: true })
  accountId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Category', required: true })
  categoryId: Types.ObjectId;

  @Prop({ required: true })
  date: Date;

  /** What is expected: the fixed instalment, or the interest due this period. */
  @Prop({ required: true, min: 0 })
  amount: number;

  @Prop({ required: true, enum: ['USD', 'NIO'] })
  currency: 'USD' | 'NIO';

  @Prop({ required: true, enum: ['planned', 'confirmed', 'omitted'], default: 'planned' })
  status: 'planned' | 'confirmed' | 'omitted';

  /** Sequence number within the loan, 1-based. */
  @Prop({ min: 1 })
  sequence?: number;

  // --- interest maths, filled on confirmation ---
  @Prop({ min: 0, default: 0 })
  balanceBefore: number;

  @Prop({ min: 0, default: 0 })
  balanceAfter: number;

  /** Interest accrued for this period (rate x balanceBefore). */
  @Prop({ min: 0, default: 0 })
  interestDue: number;

  /** What was actually paid. May differ from amount on an interest-bearing loan. */
  @Prop({ min: 0 })
  paidAmount?: number;

  @Prop({ min: 0, default: 0 })
  interestPaid: number;

  @Prop({ min: 0, default: 0 })
  principalPaid: number;

  /** Interest left unpaid and added to the balance. */
  @Prop({ min: 0, default: 0 })
  interestCapitalized: number;

  // --- settlement in the paying account's currency ---
  /** Currency of the account the money came out of. */
  @Prop({ enum: ['USD', 'NIO'] })
  accountCurrency?: 'USD' | 'NIO';

  /** Amount actually debited, in the account's currency. */
  @Prop({ min: 0 })
  accountAmount?: number;

  /** Córdobas per dollar used for the conversion. 1 when no conversion. */
  @Prop({ min: 0 })
  exchangeRate?: number;

  @Prop()
  note?: string;

  // --- payoff ---
  /** This payment paid the loan off in full ("cancelado"). */
  @Prop({ default: false })
  payoff?: boolean;

  /** The payoff had no scheduled payment to use, so this one was created for it. */
  @Prop({ default: false })
  payoffCreated?: boolean;

  /** The payoff reused an omitted payment on the same day; undo omits it again. */
  @Prop({ default: false })
  payoffReopenedOmitted?: boolean;

  /** Balance (and period interest) forgiven because less than the total was paid. */
  @Prop({ min: 0, default: 0 })
  writtenOff?: number;

  /** Set while a confirmation is in flight (claim), so two clicks cannot pay one instalment twice. */
  @Prop()
  confirmingAt?: Date;

  // --- ad-hoc payment ("abono") ---
  /** Paid off-schedule: it did not replace a planned instalment. */
  @Prop({ default: false })
  adhoc?: boolean;

  /** Client idempotency key of the request that recorded it (double submit guard). */
  @Prop()
  paymentKey?: string;

  @Prop({ type: Types.ObjectId, ref: 'Transaction' })
  confirmedTransactionId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  updatedBy?: Types.ObjectId;
}

export const LoanPaymentOccurrenceSchema = SchemaFactory.createForClass(LoanPaymentOccurrence);
LoanPaymentOccurrenceSchema.index({ loanId: 1, date: 1 });
LoanPaymentOccurrenceSchema.index({ loanId: 1, paymentKey: 1 }, { sparse: true });
