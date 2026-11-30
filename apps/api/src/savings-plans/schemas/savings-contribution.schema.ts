import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type SavingsContributionDocument = HydratedDocument<SavingsContribution>;

/** One scheduled (or extra) contribution of a savings plan. */
@Schema({ timestamps: true })
export class SavingsContribution {
  @Prop({ type: Types.ObjectId, ref: 'SavingsPlan', required: true })
  planId: Types.ObjectId;

  @Prop({ required: true })
  date: Date;

  /** Expected amount, in the plan's currency. */
  @Prop({ required: true, min: 0 })
  amount: number;

  @Prop({ required: true, enum: ['USD', 'NIO'] })
  currency: 'USD' | 'NIO';

  @Prop({ required: true, enum: ['planned', 'confirmed', 'omitted'], default: 'planned' })
  status: 'planned' | 'confirmed' | 'omitted';

  /** Account the money leaves: the plan default until it is confirmed. */
  @Prop({ type: Types.ObjectId, ref: 'Account' })
  fromAccountId?: Types.ObjectId;

  /** What was really contributed, in the plan's currency. */
  @Prop({ min: 0 })
  paidAmount?: number;

  @Prop()
  paidDate?: Date;

  /** What left the source account (its own currency) when it differs from the plan's. */
  @Prop({ min: 0 })
  accountAmount?: number;

  @Prop({ enum: ['USD', 'NIO'] })
  accountCurrency?: 'USD' | 'NIO';

  @Prop({ min: 0 })
  exchangeRate?: number;

  /** The outgoing leg of the transfer (voiding it voids both legs). */
  @Prop({ type: Types.ObjectId, ref: 'Transaction' })
  confirmedTransactionId?: Types.ObjectId;

  @Prop()
  note?: string;

  /** Not on the schedule: recorded by hand. Undoing it deletes it. */
  @Prop({ default: false })
  extra: boolean;

  /** Claim of a confirmation in flight (stale after two minutes). */
  @Prop()
  confirmingAt?: Date;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  updatedBy?: Types.ObjectId;
}

export const SavingsContributionSchema = SchemaFactory.createForClass(SavingsContribution);
// One scheduled occurrence per plan and day; extra contributions may share a day.
SavingsContributionSchema.index(
  { planId: 1, date: 1 },
  { unique: true, partialFilterExpression: { extra: false } },
);
SavingsContributionSchema.index({ status: 1, date: 1 });
SavingsContributionSchema.index({ date: 1 });
