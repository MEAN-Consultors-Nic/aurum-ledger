import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const toNumberArray = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((item) => Number(item)) : value;

/** `''` / null clear an optional id or date. */
const emptyToNull = ({ value }: { value: unknown }) =>
  value === '' ? null : value;

export class CreateSavingsPlanDto {
  @IsString()
  @MaxLength(120)
  name: string;

  /** The savings account the contributions go to (its currency is the plan's). */
  @IsMongoId()
  toAccountId: string;

  /** Per contribution (per fortnight by default). */
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amountPerPeriod: number;

  @IsOptional()
  @IsMongoId()
  defaultFromAccountId?: string;

  /** Contribution days of the month. Defaults to 15 and 30. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @Transform(toNumberArray)
  @IsNumber({}, { each: true })
  @Min(1, { each: true })
  @Max(31, { each: true })
  daysOfMonth?: number[];

  /** YYYY-MM-DD. Defaults to today. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate?: string;

  /** YYYY-MM-DD: when the money comes back. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  payoutDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateSavingsPlanDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsMongoId()
  toAccountId?: string;

  /** Applies to upcoming planned contributions only; confirmed ones never change. */
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amountPerPeriod?: number;

  @Transform(emptyToNull)
  @IsOptional()
  @IsMongoId()
  defaultFromAccountId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @Transform(toNumberArray)
  @IsNumber({}, { each: true })
  @Min(1, { each: true })
  @Max(31, { each: true })
  daysOfMonth?: number[];

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate?: string;

  @Transform(emptyToNull)
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  payoutDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class FilterSavingsPlanDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  isActive?: string;
}

export class SavingsOccurrenceQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/)
  month?: string;

  @IsOptional()
  @IsMongoId()
  planId?: string;
}

/** Everything is optional: an empty body confirms exactly what was scheduled. */
export class ConfirmContributionDto {
  /** What was really contributed, in the plan's currency. */
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount?: number;

  /** The account the money left. Defaults to the one on the contribution / plan. */
  @IsOptional()
  @IsMongoId()
  fromAccountId?: string;

  @IsOptional()
  @IsDateString()
  paidDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** A contribution that is not on the schedule. */
export class CreateExtraContributionDto {
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount: number;

  @IsMongoId()
  fromAccountId: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class PayoutSavingsPlanDto {
  /** Everything received from the scheme, in the savings account's currency. */
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount: number;

  /** Where the money goes (cash, a bank account…). */
  @IsMongoId()
  toAccountId: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  /** Income category for the part above the savings balance (interest / bonus). */
  @IsOptional()
  @IsMongoId()
  categoryId?: string;

  /** Ends the plan: switches it off and drops its upcoming contributions. */
  @IsOptional()
  @IsBoolean()
  closePlan?: boolean;

  /** Keeping the plan: when the next cycle pays out (YYYY-MM-DD). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  nextPayoutDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
