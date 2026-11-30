import { Type } from 'class-transformer';
import { IsDateString, IsMongoId, IsNumber, IsOptional, IsString, Min } from 'class-validator';

/**
 * Pays a loan off in one go ("cancelar el préstamo"). The amount is what was
 * really handed over, in the debt's currency: it may be less than the balance
 * (a negotiated discount, written off) or more (extra charges, counted as
 * interest).
 */
export class PayoffLoanDto {
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  paidAmount: number;

  /** Account the money came out of — how it was paid (cash, bank, PayPal). */
  @IsMongoId()
  accountId: string;

  /** Defaults to today. */
  @IsOptional()
  @IsDateString()
  paidDate?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
