import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RequestUser } from '../common/types/request-user.type';
import {
  ConfirmContributionDto,
  CreateExtraContributionDto,
  CreateSavingsPlanDto,
  FilterSavingsPlanDto,
  PayoutSavingsPlanDto,
  SavingsOccurrenceQueryDto,
  UpdateSavingsPlanDto,
} from './dto/savings-plan.dto';
import { SavingsPlansService } from './savings-plans.service';

@ApiTags('savings-plans')
@ApiBearerAuth()
@Controller('savings-plans')
@UseGuards(JwtAuthGuard)
export class SavingsPlansController {
  constructor(private readonly savingsPlansService: SavingsPlansService) {}

  @Get()
  findAll(@Query() filter: FilterSavingsPlanDto) {
    return this.savingsPlansService.findAll(filter);
  }

  @Post()
  create(@Body() dto: CreateSavingsPlanDto, @CurrentUser() user: RequestUser) {
    return this.savingsPlansService.create(dto, user?._id);
  }

  @Get('occurrences')
  listOccurrences(@Query() query: SavingsOccurrenceQueryDto) {
    return this.savingsPlansService.listOccurrences(query);
  }

  @Post('occurrences/:id/confirm')
  confirmOccurrence(
    @Param('id') id: string,
    @Body() dto: ConfirmContributionDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.savingsPlansService.confirmOccurrence(id, user?._id, dto);
  }

  /** Undoes a confirmed contribution: voids the transfer, back to planned. */
  @Post('occurrences/:id/unconfirm')
  unconfirmOccurrence(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.savingsPlansService.unconfirmOccurrence(id, user?._id);
  }

  @Post('occurrences/:id/omit')
  omitOccurrence(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.savingsPlansService.omitOccurrence(id, user?._id);
  }

  @Post('occurrences/:id/reactivate')
  reactivateOccurrence(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.savingsPlansService.reactivateOccurrence(id, user?._id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.savingsPlansService.findOne(id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSavingsPlanDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.savingsPlansService.update(id, dto, user?._id);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.savingsPlansService.remove(id);
  }

  @Get(':id/contributions')
  listContributions(@Param('id') id: string) {
    return this.savingsPlansService.listContributions(id);
  }

  /** An extra contribution that is not on the schedule. */
  @Post(':id/contributions')
  createExtra(
    @Param('id') id: string,
    @Body() dto: CreateExtraContributionDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.savingsPlansService.createExtraContribution(id, dto, user?._id);
  }

  @Post(':id/payout')
  payout(
    @Param('id') id: string,
    @Body() dto: PayoutSavingsPlanDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.savingsPlansService.payout(id, dto, user?._id);
  }
}
