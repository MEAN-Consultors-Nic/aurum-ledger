import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

/** Corrects what is owed to the figure the lender shows. Never touches the principal. */
export class AdjustLoanBalanceDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  newBalance: number;

  /** Statement date. Defaults to now. */
  @IsOptional()
  @IsDateString()
  date?: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Say why the balance changes (e.g. "Store statement")' })
  @MaxLength(200)
  reason: string;
}
