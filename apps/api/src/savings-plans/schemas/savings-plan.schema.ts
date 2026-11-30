import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type SavingsPlanDocument = HydratedDocument<SavingsPlan>;

/** What a payout (the savings scheme giving the money back) recorded. */
@Schema({ _id: true, timestamps: false })
export class SavingsPayoutEntry {
  @Prop({ type: Date, required: true })
  date: Date;

  /** Everything received, in the savings account's currency. */
  @Prop({ type: Number, required: true })
  amount: number;

  /** The part above the savings account balance: interest / bonus, booked as income. */
  @Prop({ type: Number, default: 0 })
  interest: number;

  @Prop({ type: Types.ObjectId, ref: 'Account', required: true })
  toAccountId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Transaction' })
  transactionId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Transaction' })
  incomeTransactionId?: Types.ObjectId;

  @Prop()
  note?: string;
}

export const SavingsPayoutEntrySchema = SchemaFactory.createForClass(SavingsPayoutEntry);

/**
 * Money set aside on a schedule — a factory savings scheme, a "cuota" circle —
 * that is NOT spent: every contribution is a transfer from an account Joseph
 * pays from to a savings account he owns.
 */
@Schema({ timestamps: true })
export class SavingsPlan {
  @Prop({ required: true, trim: true })
  name: string;

  /** The savings account the contributions land in. */
  @Prop({ type: Types.ObjectId, ref: 'Account', required: true })
  toAccountId: Types.ObjectId;

  /** Always the currency of the savings account. */
  @Prop({ required: true, enum: ['USD', 'NIO'] })
  currency: 'USD' | 'NIO';

  /** Per contribution (one per fortnight by default). Editable at any time. */
  @Prop({ required: true, min: 0.01 })
  amountPerPeriod: number;

  /** Account the contribution usually leaves; can be changed per contribution. */
  @Prop({ type: Types.ObjectId, ref: 'Account' })
  defaultFromAccountId?: Types.ObjectId;

  @Prop({ type: [Number], default: [15, 30] })
  daysOfMonth: number[];

  @Prop({ required: true })
  startDate: Date;

  /** When the scheme gives the money back. */
  @Prop()
  payoutDate?: Date;

  /** Start of the current saving cycle (moves forward after a payout). */
  @Prop()
  cycleStartDate?: Date;

  @Prop({ default: true })
  isActive: boolean;

  @Prop()
  notes?: string;

  @Prop({ type: [SavingsPayoutEntrySchema], default: [] })
  payouts: SavingsPayoutEntry[];

  /** Claim of a payout in flight (stale after two minutes). */
  @Prop()
  payoutStartedAt?: Date;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  createdBy?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  updatedBy?: Types.ObjectId;
}

export const SavingsPlanSchema = SchemaFactory.createForClass(SavingsPlan);
SavingsPlanSchema.index({ isActive: 1 });
SavingsPlanSchema.index({ toAccountId: 1 });
