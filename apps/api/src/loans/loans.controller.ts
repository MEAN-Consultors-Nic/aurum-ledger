import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { RequestUser } from '../common/types/request-user.type';
import { AdjustLoanBalanceDto } from './dto/adjust-balance.dto';
import { ConfirmLoanPaymentDto } from './dto/confirm-occurrence.dto';
import { CreateLoanDto } from './dto/create-loan.dto';
import { FilterLoanDto } from './dto/filter-loan.dto';
import { LoanMaintenanceDto } from './dto/maintenance.dto';
import { LoanOccurrenceQueryDto } from './dto/occurrence-query.dto';
import { PayoffLoanDto } from './dto/payoff-loan.dto';
import { RecordLoanPaymentDto } from './dto/record-payment.dto';
import { LoanProjectionQueryDto } from './dto/projection-query.dto';
import { UpdateLoanDto } from './dto/update-loan.dto';
import { LoansService } from './loans.service';

@ApiTags('loans')
@ApiBearerAuth()
@Controller('loans')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LoansController {
  constructor(private readonly loansService: LoansService) {}

  @Get()
  findAll(@Query() filter: FilterLoanDto) {
    return this.loansService.findAll(filter);
  }

  @Post()
  create(@Body() dto: CreateLoanDto, @CurrentUser() user: RequestUser) {
    return this.loansService.create(dto, user?._id);
  }

  @Get('occurrences')
  listOccurrences(@Query() query: LoanOccurrenceQueryDto) {
    return this.loansService.listOccurrences(query.month);
  }

  @Post('occurrences/:id/confirm')
  confirmOccurrence(
    @Param('id') id: string,
    @Body() dto: ConfirmLoanPaymentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.loansService.confirmOccurrence(id, dto, user?._id);
  }

  @Post('occurrences/:id/omit')
  omitOccurrence(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.loansService.omitOccurrence(id, user?._id);
  }

  @Post('occurrences/:id/reactivate')
  reactivateOccurrence(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.loansService.reactivateOccurrence(id, user?._id);
  }

  /** Undoes a confirmed payment and restores the balance it changed. */
  @Post('occurrences/:id/unconfirm')
  unconfirmOccurrence(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.loansService.unconfirmOccurrence(id, user?._id);
  }

  @Get('alerts')
  getAlerts(@Query() query: LoanOccurrenceQueryDto) {
    return this.loansService.getAlerts(query.month);
  }

  /** Dry run by default; pass confirm to actually delete. Admin only. */
  @Post('maintenance/reset')
  @Roles('admin')
  reset(@Body() dto: LoanMaintenanceDto) {
    return this.loansService.resetAll(dto.confirm === true);
  }

  /** Debts that look like an active recurring expense (same obligation set up twice). */
  @Get('duplicates')
  findDuplicates() {
    return this.loansService.findDuplicates();
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.loansService.findById(id);
  }

  /** Pays the loan off in full: records the payment and settles it. */
  @Post(':id/payoff')
  payoff(@Param('id') id: string, @Body() dto: PayoffLoanDto, @CurrentUser() user: RequestUser) {
    return this.loansService.payoff(id, dto, user?._id);
  }

  /** Undoes a payoff: voids its movement and puts the balance back. */
  @Post(':id/payoff/undo')
  undoPayoff(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.loansService.undoPayoff(id, user?._id);
  }

  /** Corrects the balance to the lender's figure. No transaction; principal untouched. */
  @Post(':id/adjust')
  adjustBalance(
    @Param('id') id: string,
    @Body() dto: AdjustLoanBalanceDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.loansService.adjustBalance(id, dto, user?._id);
  }

  /** Undoes the last balance adjustment. */
  @Post(':id/adjust/:adjustmentId/undo')
  undoAdjustment(
    @Param('id') id: string,
    @Param('adjustmentId') adjustmentId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.loansService.undoAdjustment(id, adjustmentId, user?._id);
  }

  /** An off-schedule payment (abono) of any amount from a chosen account. */
  @Post(':id/payments')
  recordPayment(
    @Param('id') id: string,
    @Body() dto: RecordLoanPaymentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.loansService.recordPayment(id, dto, user?._id);
  }

  @Get(':id/schedule')
  getSchedule(@Param('id') id: string, @Query() query: LoanProjectionQueryDto) {
    return this.loansService.getSchedule(id, query);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateLoanDto, @CurrentUser() user: RequestUser) {
    return this.loansService.update(id, dto, user?._id);
  }

  @Delete(':id')
  softDelete(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.loansService.softDelete(id, user?._id);
  }
}
