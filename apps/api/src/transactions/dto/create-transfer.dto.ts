import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsMongoId, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateTransferDto {
  @IsMongoId()
  fromAccountId: string;

  @IsMongoId()
  toAccountId: string;

  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  amount: number;

  @IsIn(['USD', 'NIO'])
  currency: 'USD' | 'NIO';

  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  @Type(() => Number)
  exchangeRate?: number;

  /**
   * Cross-currency only: the exact amount that arrived in the destination
   * account (what the bank shows). When given, it wins over amount × rate.
   */
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Type(() => Number)
  toAmount?: number;

  @IsDateString()
  date: string;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
