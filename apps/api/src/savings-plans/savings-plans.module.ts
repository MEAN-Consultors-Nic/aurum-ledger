import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AccountsModule } from '../accounts/accounts.module';
import { Category, CategorySchema } from '../categories/schemas/category.schema';
import { SettingsModule } from '../settings/settings.module';
import { Transaction, TransactionSchema } from '../transactions/schemas/transaction.schema';
import { TransactionsModule } from '../transactions/transactions.module';
import { SavingsContribution, SavingsContributionSchema } from './schemas/savings-contribution.schema';
import { SavingsPlan, SavingsPlanSchema } from './schemas/savings-plan.schema';
import { SavingsPlansController } from './savings-plans.controller';
import { SavingsPlansService } from './savings-plans.service';

@Module({
  imports: [
    AccountsModule,
    SettingsModule,
    TransactionsModule,
    MongooseModule.forFeature([
      { name: SavingsPlan.name, schema: SavingsPlanSchema },
      { name: SavingsContribution.name, schema: SavingsContributionSchema },
      { name: Transaction.name, schema: TransactionSchema },
      { name: Category.name, schema: CategorySchema },
    ]),
  ],
  controllers: [SavingsPlansController],
  providers: [SavingsPlansService],
  exports: [SavingsPlansService],
})
export class SavingsPlansModule {}
