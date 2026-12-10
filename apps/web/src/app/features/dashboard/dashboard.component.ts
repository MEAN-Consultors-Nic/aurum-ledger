import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import {
  ApexAxisChartSeries,
  ApexChart,
  ApexDataLabels,
  ApexGrid,
  ApexLegend,
  ApexPlotOptions,
  ApexTooltip,
  ApexXAxis,
  ApexYAxis,
  NgApexchartsModule,
} from 'ng-apexcharts';
import { AccountsApiService } from '../../core/services/accounts-api.service';
import { AuthService } from '../../core/services/auth.service';
import { ContractsApiService } from '../../core/services/contracts-api.service';
import { EstimatesApiService } from '../../core/services/estimates-api.service';
import { LoansApiService } from '../../core/services/loans-api.service';
import { NotificationsApiService } from '../../core/services/notifications-api.service';
import { PlannedIncomesApiService } from '../../core/services/planned-incomes-api.service';
import { RecurringExpensesApiService } from '../../core/services/recurring-expenses-api.service';
import { ReportsApiService } from '../../core/services/reports-api.service';
import { SubscriptionsApiService } from '../../core/services/subscriptions-api.service';
import { TransactionsApiService } from '../../core/services/transactions-api.service';
import { environment } from '../../../environments/environment';
import { AccountItem } from '../../core/models/account.model';
import { DashboardOverview } from '../../core/models/dashboard.model';
import { LoanItem, LoanPaymentOccurrence } from '../../core/models/loan.model';
import { PlannedIncomeOccurrence } from '../../core/models/planned-income.model';
import { BudgetAlertItem, RecurringExpenseOccurrence } from '../../core/models/recurring-expense.model';
import { SubscriptionOccurrence } from '../../core/models/subscription.model';
import { TransactionItem } from '../../core/models/transaction.model';

type Cur = 'USD' | 'NIO';
type Multi = { USD: number; NIO: number };
type Kind = 'income' | 'loan' | 'bill' | 'subscription';
const zero = (): Multi => ({ USD: 0, NIO: 0 });

/** One scheduled movement (planned income, loan payment, recurring expense or subscription). */
type Flow = {
  id: string;
  kind: Kind;
  name: string;
  date: string; // YYYY-MM-DD
  /** Amount in the currency of the account it moves (what the balance sees). */
  amount: number;
  currency: Cur;
  status: 'planned' | 'confirmed' | 'omitted';
  /** Id of the rule that generated it (recurring expense, loan…). */
  sourceId: string;
  /** Amount actually moved when confirmed. */
  done: number;
  link: string;
};

type Attention = { label: string; detail: string; link: string; tone: 'danger' | 'warning' | 'info' };

type ChartOptions = {
  series: ApexAxisChartSeries;
  chart: ApexChart;
  xaxis: ApexXAxis;
  yaxis: ApexYAxis;
  plotOptions: ApexPlotOptions;
  dataLabels: ApexDataLabels;
  legend: ApexLegend;
  tooltip: ApexTooltip;
  grid: ApexGrid;
  colors: string[];
};

const KIND_META: Record<Kind, { label: string; dot: string; link: string }> = {
  income: { label: 'Income', dot: 'bg-emerald-500', link: '/planned-income' },
  loan: { label: 'Loan payment', dot: 'bg-indigo-500', link: '/loans' },
  bill: { label: 'Bill', dot: 'bg-amber-500', link: '/recurring-expenses' },
  subscription: { label: 'Subscription', dot: 'bg-violet-500', link: '/subscriptions' },
};
const CAT_COLORS = ['bg-rose-400', 'bg-amber-400', 'bg-violet-400', 'bg-sky-400', 'bg-lime-500', 'bg-slate-400'];

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink, NgApexchartsModule],
  template: `
    <div class="space-y-6">
      <!-- HEADER -->
      <header class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div class="text-2xl font-semibold tracking-tight text-slate-900">{{ greeting() }}{{ firstName() ? ', ' + firstName() : '' }}</div>
          <div class="mt-1 text-sm text-slate-600">{{ todayLabel() }} · where your money stands and what's coming next.</div>
        </div>
        <div class="flex flex-wrap gap-2">
          <a routerLink="/planner" class="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50">Plan fortnight</a>
          <a routerLink="/transactions" class="rounded-lg bg-slate-900 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-slate-800">+ Transaction</a>
        </div>
      </header>

      <!-- COMMAND CENTER -->
      <section class="relative overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-6">
        <div class="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute -bottom-28 left-1/4 h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:28px_28px]"></div>

        <div class="relative grid gap-5 lg:grid-cols-2">
          <div>
            <div class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-emerald-100">
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
              Cash available now
            </div>
            <div class="mt-2 text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl">≈ {{ money(usd(cash()), 'USD') }}</div>
            <div class="mt-1 text-sm text-slate-300">
              {{ multi(cash()) }} · in {{ cashAccounts().length }} cash account{{ cashAccounts().length === 1 ? '' : 's' }}
              <span *ngIf="hasAny(savings())" class="text-slate-400">· savings {{ multi(savings()) }} set apart</span>
            </div>
            <div class="mt-1 text-xs text-slate-400">US$1 = C$ {{ fxRate | number: '1.2-4' }}</div>
          </div>

          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-4">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Forecast at end of {{ monthName() }}</div>
                <div class="mt-1 text-2xl font-semibold tabular-nums" [ngClass]="usd(forecast().end) < 0 ? 'text-rose-300' : 'text-white'">≈ {{ money(usd(forecast().end), 'USD') }}</div>
              </div>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                [ngClass]="usd(forecast().end) < 0 ? 'bg-rose-500/20 text-rose-200' : usd(forecast().end) < usd(cash()) ? 'bg-amber-400/15 text-amber-200' : 'bg-emerald-400/15 text-emerald-200'"
              >
                {{ usd(forecast().end) < 0 ? 'Short' : usd(forecast().end) < usd(cash()) ? 'Spending more than earning' : 'On track' }}
              </span>
            </div>
            <dl class="mt-3 space-y-1.5 text-sm">
              <div class="flex justify-between gap-3"><dt class="text-slate-300">Cash now</dt><dd class="tabular-nums">{{ money(usd(cash()), 'USD') }}</dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-300">Income still to come</dt><dd class="tabular-nums text-emerald-300">+{{ money(usd(forecast().inflow), 'USD') }}</dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-300">Loan payments to make</dt><dd class="tabular-nums text-rose-200">−{{ money(usd(forecast().loans), 'USD') }}</dd></div>
              <div class="flex justify-between gap-3"><dt class="text-slate-300">Bills & subscriptions to pay</dt><dd class="tabular-nums text-rose-200">−{{ money(usd(forecast().bills), 'USD') }}</dd></div>
            </dl>
            <div class="mt-2 text-xs text-slate-400">Only what's scheduled in Helm; day-to-day spending isn't included.</div>
          </div>
        </div>

        <div class="relative mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <a routerLink="/planned-income" class="rounded-xl border border-white/10 bg-white/[0.04] p-3 hover:bg-white/[0.08]">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Planned income · {{ monthShort() }}</div>
            <div class="mt-1 text-lg font-semibold tabular-nums text-emerald-300">{{ money(usd(month().income.done), 'USD') }}</div>
            <div class="text-xs text-slate-300">received of ≈ {{ money(usd(month().income.total), 'USD', 0) }}</div>
            <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15"><div class="h-full rounded-full bg-emerald-400" [style.width.%]="pct(month().income)"></div></div>
          </a>
          <a routerLink="/loans" class="rounded-xl border border-white/10 bg-white/[0.04] p-3 hover:bg-white/[0.08]">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Loans & bills · {{ monthShort() }}</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ money(usd(month().out.done), 'USD') }}</div>
            <div class="text-xs text-slate-300">paid of ≈ {{ money(usd(month().out.total), 'USD', 0) }}</div>
            <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15"><div class="h-full rounded-full bg-sky-300" [style.width.%]="pct(month().out)"></div></div>
          </a>
          <a routerLink="/loans" class="rounded-xl border border-white/10 bg-white/[0.04] p-3 hover:bg-white/[0.08]">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Total debt</div>
            <div class="mt-1 text-lg font-semibold tabular-nums text-rose-200">≈ {{ money(usd(debt()), 'USD') }}</div>
            <div class="text-xs text-slate-300">{{ multi(debt()) }}</div>
          </a>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Cash covers</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ runway() === null ? '—' : (runway()! | number: '1.1-1') + ' months' }}</div>
            <div class="text-xs text-slate-300">{{ avgSpend() > 0 ? 'at ≈ ' + money(avgSpend(), 'USD', 0) + '/mo spent' : 'not enough history' }}</div>
          </div>
        </div>
      </section>

      <div class="grid gap-6 lg:grid-cols-3">
        <!-- NEXT 14 DAYS -->
        <section class="rounded-2xl border border-slate-200 bg-white shadow-sm lg:col-span-2">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
            <div>
              <div class="text-sm font-semibold text-slate-900">Next 14 days</div>
              <div class="text-xs text-slate-600">What's scheduled and the cash you'd have after each one.</div>
            </div>
            <div *ngIf="timeline().low as low" class="rounded-lg px-2.5 py-1.5 text-xs font-semibold" [ngClass]="low.value < 0 ? 'bg-rose-50 text-rose-700' : 'bg-slate-50 text-slate-700'">
              Lowest point ≈ {{ money(low.value, 'USD') }} on {{ shortDate(low.date) }}
            </div>
          </div>
          <ul class="divide-y divide-slate-50">
            <li *ngFor="let t of timeline().items; let i = index; trackBy: trackFlow" class="flex items-center gap-3 px-4 py-2.5 sm:px-5" [ngClass]="{ 'bg-rose-50/60': t.late, 'border-t-0': !t.first }">
              <div class="w-12 shrink-0 text-center leading-tight">
                <ng-container *ngIf="t.first">
                  <div class="text-[10px] font-semibold uppercase" [ngClass]="t.late ? 'text-rose-600' : 'text-slate-500'">{{ t.late ? 'late' : weekday(t.flow.date) }}</div>
                  <div class="text-sm font-bold" [ngClass]="t.late ? 'text-rose-700' : 'text-slate-900'">{{ shortDate(t.flow.date) }}</div>
                </ng-container>
              </div>
              <span class="h-2 w-2 shrink-0 rounded-full" [ngClass]="meta(t.flow.kind).dot"></span>
              <a [routerLink]="t.flow.link" class="min-w-0 flex-1 hover:underline">
                <div class="break-words text-sm font-medium text-slate-900">{{ t.flow.name }}</div>
                <div class="text-xs text-slate-500">{{ meta(t.flow.kind).label }}{{ t.late ? ' · ' + t.daysLate + ' day' + (t.daysLate === 1 ? '' : 's') + ' late' : '' }}</div>
              </a>
              <div class="shrink-0 text-right">
                <div class="whitespace-nowrap text-sm font-semibold tabular-nums" [ngClass]="t.flow.kind === 'income' ? 'text-emerald-700' : 'text-slate-900'">
                  {{ t.flow.kind === 'income' ? '+' : '−' }}{{ money(t.flow.amount, t.flow.currency) }}
                </div>
                <div class="whitespace-nowrap text-xs tabular-nums" [ngClass]="t.after < 0 ? 'font-semibold text-rose-600' : 'text-slate-600'" title="Cash after this one">cash ≈ {{ money(t.after, 'USD', 0) }}</div>
              </div>
            </li>
          </ul>
          <div *ngIf="timeline().items.length === 0" class="px-5 py-10 text-center text-sm text-slate-500">Nothing scheduled in the next 14 days.</div>
        </section>

        <div class="space-y-6">
          <!-- NEEDS ATTENTION -->
          <section class="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div class="border-b border-slate-100 px-5 py-4">
              <div class="text-sm font-semibold text-slate-900">Needs attention</div>
            </div>
            <ul class="divide-y divide-slate-100">
              <li *ngFor="let a of attention()">
                <a [routerLink]="a.link" class="flex items-start gap-3 px-5 py-3 hover:bg-slate-50">
                  <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full" [ngClass]="a.tone === 'danger' ? 'bg-rose-500' : a.tone === 'warning' ? 'bg-amber-500' : 'bg-sky-500'"></span>
                  <span class="min-w-0 flex-1">
                    <span class="block text-sm font-medium text-slate-900">{{ a.label }}</span>
                    <span class="block text-xs text-slate-600">{{ a.detail }}</span>
                  </span>
                  <span class="text-slate-400">›</span>
                </a>
              </li>
            </ul>
            <div *ngIf="attention().length === 0" class="px-5 py-6 text-sm text-emerald-700">✓ All clear. Nothing late or flagged.</div>
          </section>

          <!-- ACCOUNTS -->
          <section class="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div class="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div class="text-sm font-semibold text-slate-900">Accounts</div>
              <a routerLink="/accounts" class="text-xs font-semibold text-slate-600 hover:text-slate-900">All ›</a>
            </div>
            <ul class="divide-y divide-slate-100">
              <li *ngFor="let a of fundedAccounts()" class="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <span class="min-w-0 break-words text-slate-700">{{ a.name }}<span *ngIf="a.type === 'savings'" class="ml-1 text-xs text-slate-500">(savings)</span></span>
                <span class="shrink-0 font-semibold tabular-nums text-slate-900">{{ money(a.currentBalance ?? 0, a.currency) }}</span>
              </li>
            </ul>
            <div *ngIf="emptyAccounts() > 0" class="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500">
              + {{ emptyAccounts() }} account{{ emptyAccounts() === 1 ? '' : 's' }} at zero
            </div>
          </section>
        </div>
      </div>

      <div class="grid items-start gap-6 lg:grid-cols-3">
        <!-- INCOME VS SPENDING -->
        <section class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="text-sm font-semibold text-slate-900">Income vs spending · last 6 months</div>
              <div class="text-xs text-slate-600">Recorded transactions, ≈ US$. Transfers and corrections left out.</div>
            </div>
            <div class="text-right text-xs text-slate-600">
              6-month net
              <div class="text-base font-semibold tabular-nums" [ngClass]="history().net < 0 ? 'text-rose-700' : 'text-emerald-700'">{{ history().net < 0 ? '−' : '+' }}{{ money(Math.abs(history().net), 'USD') }}</div>
            </div>
          </div>
          <apx-chart
            *ngIf="chart"
            [series]="chart.series"
            [chart]="chart.chart"
            [xaxis]="chart.xaxis"
            [yaxis]="chart.yaxis"
            [plotOptions]="chart.plotOptions"
            [dataLabels]="chart.dataLabels"
            [legend]="chart.legend"
            [tooltip]="chart.tooltip"
            [grid]="chart.grid"
            [colors]="chart.colors"
          ></apx-chart>
        </section>

        <!-- SPENDING BY CATEGORY -->
        <section class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div class="flex items-center justify-between">
            <div>
              <div class="text-sm font-semibold text-slate-900">Spending in {{ monthShort() }}</div>
              <div class="text-xs text-slate-600">By category, ≈ US$</div>
            </div>
            <a routerLink="/budgets" class="text-xs font-semibold text-slate-600 hover:text-slate-900">Budgets ›</a>
          </div>
          <div class="mt-3 text-2xl font-semibold tabular-nums text-slate-900">{{ money(categories().total, 'USD') }}</div>
          <ul class="mt-3 space-y-3">
            <li *ngFor="let c of categories().items">
              <div class="flex items-center justify-between gap-2 text-sm">
                <span class="flex min-w-0 items-center gap-2 text-slate-700"><span class="h-2 w-2 shrink-0 rounded-full" [ngClass]="c.color"></span><span class="break-words">{{ c.name }}</span></span>
                <span class="shrink-0 tabular-nums text-slate-900">{{ money(c.usd, 'USD') }} <span class="text-xs text-slate-500">{{ c.pct | number: '1.0-0' }}%</span></span>
              </div>
              <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div class="h-full rounded-full" [ngClass]="c.color" [style.width.%]="c.pct"></div></div>
              <div *ngIf="c.budget" class="mt-0.5 text-xs" [ngClass]="c.budget.usage >= 100 ? 'font-semibold text-rose-700' : 'text-slate-500'">
                {{ c.budget.usage | number: '1.0-0' }}% of the {{ money(c.budget.amount, c.budget.currency) }} budget
              </div>
            </li>
          </ul>
          <div *ngIf="categories().items.length === 0" class="mt-3 text-sm text-slate-500">No spending recorded yet this month.</div>
        </section>
      </div>

      <!-- BUSINESS -->
      <section *ngIf="showBusiness()" class="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div class="w-full text-sm font-semibold text-slate-900 sm:w-auto">Business</div>
        <a routerLink="/contracts" class="text-sm text-slate-600 hover:text-slate-900"><span class="font-semibold text-slate-900">{{ activeContracts }}</span> active contract{{ activeContracts === 1 ? '' : 's' }}</a>
        <a routerLink="/payments" class="text-sm text-slate-600 hover:text-slate-900">
          <span class="font-semibold text-slate-900">{{ money(receivableUsd(), 'USD') }}</span> to collect
          <span *ngIf="(overview?.overdueCount ?? 0) > 0" class="font-semibold text-rose-700">· {{ overview?.overdueCount }} overdue</span>
        </a>
        <a routerLink="/estimates" class="text-sm text-slate-600 hover:text-slate-900"><span class="font-semibold text-slate-900">{{ openEstimates }}</span> open estimate{{ openEstimates === 1 ? '' : 's' }}</a>
      </section>
    </div>
  `,
})
export class DashboardComponent implements OnInit {
  readonly Math = Math;
  overview: DashboardOverview | null = null;
  accounts: AccountItem[] = [];
  loans: LoanItem[] = [];
  flows: Flow[] = [];
  /** Loan instalments from the 3 previous months still not marked paid (kept out of the forecast). */
  earlierLoans: Flow[] = [];
  transactions: TransactionItem[] = [];
  budgetAlerts: BudgetAlertItem[] = [];
  activeContracts = 0;
  openEstimates = 0;
  chart: ChartOptions | null = null;

  private viewCache = new Map<string, { deps: unknown[]; value: unknown }>();

  constructor(
    private readonly authService: AuthService,
    private readonly reportsApi: ReportsApiService,
    private readonly accountsApi: AccountsApiService,
    private readonly loansApi: LoansApiService,
    private readonly plannedIncomesApi: PlannedIncomesApiService,
    private readonly recurringExpensesApi: RecurringExpensesApiService,
    private readonly subscriptionsApi: SubscriptionsApiService,
    private readonly transactionsApi: TransactionsApiService,
    private readonly notificationsApi: NotificationsApiService,
    private readonly contractsApi: ContractsApiService,
    private readonly estimatesApi: EstimatesApiService,
  ) {}

  get fxRate(): number {
    return this.overview?.fxRate || environment.fxRateUsdToNio || 36;
  }

  ngOnInit() {
    const month = this.today().slice(0, 7);
    const next = this.addMonths(month, 1);
    this.reportsApi.dashboardOverview().subscribe({
      next: (d) => {
        this.overview = d;
        this.buildChart();
      },
    });
    this.accountsApi.list({ isActive: true, includeBalance: true }).subscribe({ next: (items) => (this.accounts = items) });
    this.loansApi.list().subscribe({ next: (items) => (this.loans = items) });
    this.notificationsApi.getNotifications(month).subscribe({ next: (d) => (this.budgetAlerts = d.budget?.items ?? []) });

    const safe = <T>(o: import('rxjs').Observable<T[]>) => o.pipe(catchError(() => of([] as T[])));
    forkJoin({
      income: forkJoin([safe(this.plannedIncomesApi.occurrences(month)), safe(this.plannedIncomesApi.occurrences(next))]),
      loans: forkJoin([safe(this.loansApi.occurrences(month)), safe(this.loansApi.occurrences(next))]),
      earlier: forkJoin([1, 2, 3].map((d) => safe(this.loansApi.occurrences(this.addMonths(month, -d))))),
      bills: forkJoin([safe(this.recurringExpensesApi.occurrences(month)), safe(this.recurringExpensesApi.occurrences(next))]),
      subs: forkJoin([safe(this.subscriptionsApi.occurrences(month)), safe(this.subscriptionsApi.occurrences(next))]),
    }).subscribe(({ income, loans, bills, subs, earlier }) => {
      this.earlierLoans = earlier.flat().filter((o) => o.status === 'planned').map((o) => this.fromLoan(o));
      this.flows = [
        ...income.flat().map((o) => this.fromIncome(o)),
        ...loans.flat().map((o) => this.fromLoan(o)),
        ...bills.flat().map((o) => this.fromBill(o, 'bill')),
        ...subs.flat().map((o) => this.fromBill(o, 'subscription')),
      ];
    });

    const from = `${this.addMonths(month, -5)}-01`;
    this.transactionsApi.list({ from }).subscribe({
      next: (items) => {
        this.transactions = items;
        this.buildChart();
      },
    });
    this.contractsApi.list({ status: 'active', limit: 200 }).subscribe({ next: (r) => (this.activeContracts = r.total) });
    this.estimatesApi.list({ limit: 200 }).subscribe({
      next: (r) => (this.openEstimates = r.items.filter((e) => e.status === 'draft' || e.status === 'sent').length),
    });
  }

  // ------------------------------------------------------------ scheduled flows

  private nameOf(ref: unknown, fallback: string) {
    return ref && typeof ref === 'object' ? ((ref as { name?: string }).name ?? fallback) : fallback;
  }

  private accountCurrency(ref: unknown): Cur | undefined {
    return ref && typeof ref === 'object' ? (ref as { currency?: Cur }).currency : undefined;
  }

  private fromIncome(o: PlannedIncomeOccurrence): Flow {
    return {
      id: 'pi' + o._id,
      kind: 'income',
      name: this.nameOf(o.plannedIncomeId, 'Planned income'),
      date: this.dayKey(o.date),
      amount: o.amount,
      currency: o.currency,
      status: o.status,
      sourceId: this.idOf(o.plannedIncomeId),
      done: o.receivedAmount ?? o.amount,
      link: '/planned-income',
    };
  }

  private fromLoan(o: LoanPaymentOccurrence): Flow {
    // what leaves the account (a C$ loan can be paid from a US$ account)
    const accCur = o.accountCurrency ?? this.accountCurrency(o.accountId) ?? o.currency;
    const rate = o.exchangeRate || this.fxRate;
    const convert = (v: number) => (accCur === o.currency ? v : accCur === 'USD' ? v / rate : v * rate);
    return {
      id: 'ln' + o._id,
      kind: 'loan',
      name: this.nameOf(o.loanId, 'Loan payment'),
      date: this.dayKey(o.date),
      amount: convert(o.amount),
      currency: accCur,
      status: o.status,
      sourceId: this.idOf(o.loanId),
      done: o.accountAmount ?? convert(o.paidAmount ?? o.amount),
      link: '/loans',
    };
  }

  private fromBill(o: RecurringExpenseOccurrence | SubscriptionOccurrence, kind: 'bill' | 'subscription'): Flow {
    const ref = 'recurringExpenseId' in o ? o.recurringExpenseId : o.subscriptionId;
    return {
      id: (kind === 'bill' ? 're' : 'sb') + o._id,
      kind,
      name: this.nameOf(ref, kind === 'bill' ? 'Recurring expense' : 'Subscription'),
      date: this.dayKey(o.date),
      amount: o.amount,
      currency: o.currency,
      status: o.status,
      sourceId: this.idOf(ref),
      done: o.paidAmount ?? o.amount,
      link: kind === 'bill' ? '/recurring-expenses' : '/subscriptions',
    };
  }

  /** Recurring expenses that duplicate a loan's own payments (flagged on the Loans page). */
  private duplicateIds() {
    return this.view('dups', [this.loans], () => {
      const ids = new Set<string>();
      for (const l of this.loans) for (const d of l.duplicateRecurring ?? []) ids.add(d._id);
      return ids;
    });
  }

  /** Flows that count: no duplicates of loan payments. */
  private activeFlows() {
    return this.view('flows', [this.flows, this.loans], () => {
      const dups = this.duplicateIds();
      return this.flows.filter((f) => !(f.kind === 'bill' && dups.has(f.sourceId)));
    });
  }

  month() {
    return this.view('month', [this.activeFlows()], () => {
      const m = this.today().slice(0, 7);
      const r = { income: { done: zero(), total: zero() }, out: { done: zero(), total: zero() } };
      for (const f of this.activeFlows()) {
        if (!f.date.startsWith(m) || f.status === 'omitted') continue;
        const bucket = f.kind === 'income' ? r.income : r.out;
        if (f.status === 'confirmed') {
          bucket.done[f.currency] += f.done;
          bucket.total[f.currency] += f.done;
        } else bucket.total[f.currency] += f.amount;
      }
      return r;
    });
  }

  forecast() {
    return this.view('forecast', [this.activeFlows(), this.accounts, this.fxRate], () => {
      const m = this.today().slice(0, 7);
      const r = { inflow: zero(), loans: zero(), bills: zero(), end: zero() };
      for (const f of this.activeFlows()) {
        if (f.status !== 'planned' || f.date.slice(0, 7) > m) continue;
        const target = f.kind === 'income' ? r.inflow : f.kind === 'loan' ? r.loans : r.bills;
        target[f.currency] += f.amount;
      }
      const cash = this.cash();
      for (const c of ['USD', 'NIO'] as Cur[]) r.end[c] = cash[c] + r.inflow[c] - r.loans[c] - r.bills[c];
      return r;
    });
  }

  timeline() {
    return this.view('timeline', [this.activeFlows(), this.accounts, this.fxRate], () => {
      const today = this.today();
      const horizon = this.addDays(today, 13);
      const month = today.slice(0, 7);
      const picked = this.activeFlows()
        .filter((f) => f.status === 'planned' && f.date <= horizon && (f.date >= today || f.date.startsWith(month)))
        .sort((a, b) => a.date.localeCompare(b.date) || Number(a.kind !== 'income') - Number(b.kind !== 'income'));
      let running = this.usd(this.cash());
      let low = null as { value: number; date: string } | null;
      let prev = '';
      const items = picked.map((flow) => {
        const v = flow.currency === 'NIO' ? flow.amount / this.fxRate : flow.amount;
        running += flow.kind === 'income' ? v : -v;
        if (!low || running < low.value) low = { value: running, date: flow.date < today ? today : flow.date };
        const daysLate = this.daysBetween(flow.date, today);
        const late = flow.date < today;
        const key = late ? 'late' : flow.date;
        const first = key !== prev;
        prev = key;
        return { flow, after: running, late, daysLate, first };
      });
      return { items, low };
    });
  }

  attention(): Attention[] {
    return this.view('attention', [this.activeFlows(), this.loans, this.budgetAlerts, this.transactions, this.earlierLoans], () => {
      const out: Attention[] = [];
      const today = this.today();
      const late = this.activeFlows().filter((f) => f.status === 'planned' && f.date < today && f.date.startsWith(today.slice(0, 7)));
      const lateIn = late.filter((f) => f.kind === 'income');
      const lateOut = late.filter((f) => f.kind !== 'income');
      if (lateIn.length) {
        out.push({ label: `${lateIn.length} income${lateIn.length === 1 ? '' : 's'} not marked received`, detail: lateIn.map((f) => f.name).join(', '), link: '/planned-income', tone: 'warning' });
      }
      for (const kind of ['loan', 'bill', 'subscription'] as Kind[]) {
        const list = lateOut.filter((f) => f.kind === kind);
        if (!list.length) continue;
        const total = list.reduce((s, f) => s + (f.currency === 'NIO' ? f.amount / this.fxRate : f.amount), 0);
        out.push({
          label: `${list.length} ${kind === 'loan' ? 'loan payment' : kind === 'bill' ? 'bill' : 'subscription'}${list.length === 1 ? '' : 's'} past due`,
          detail: `≈ ${this.money(total, 'USD')} · ${[...new Set(list.map((f) => f.name))].slice(0, 3).join(', ')}`,
          link: KIND_META[kind].link,
          tone: 'danger',
        });
      }
      if (this.earlierLoans.length) {
        const t = this.earlierLoans.reduce((s, f) => s + (f.currency === 'NIO' ? f.amount / this.fxRate : f.amount), 0);
        out.push({
          label: `${this.earlierLoans.length} loan payment${this.earlierLoans.length === 1 ? '' : 's'} from earlier months not marked`,
          detail: `≈ ${this.money(t, 'USD')} · mark paid or skip them on Loans`,
          link: '/loans',
          tone: 'warning',
        });
      }
      const dupLoans = this.loans.filter((l) => (l.duplicateRecurring ?? []).length > 0);
      if (dupLoans.length) {
        out.push({
          label: 'Loan payment also set up as a recurring expense',
          detail: `${dupLoans.map((l) => l.name).join(', ')}: it may be paid twice. Left out of the forecast.`,
          link: '/loans',
          tone: 'warning',
        });
      }
      const odd = this.loans.filter((l) => l.status === 'active' && l.principal > 0 && l.currentBalance > l.principal * 1.5);
      if (odd.length) {
        out.push({ label: 'Debt balance higher than the original loan', detail: odd.map((l) => `${l.name} (${this.money(l.currentBalance, l.currency)} vs ${this.money(l.principal, l.currency)})`).join(', '), link: '/loans', tone: 'info' });
      }
      const over = this.budgetAlerts.filter((b) => b.usage >= 100);
      if (over.length) {
        out.push({ label: `${over.length} budget${over.length === 1 ? '' : 's'} used up`, detail: over.map((b) => b.categoryName).join(', '), link: '/budgets', tone: 'warning' });
      }
      const dups = this.duplicateTransactions();
      if (dups) {
        out.push({ label: `${dups} possible duplicate transaction${dups === 1 ? '' : 's'} this month`, detail: 'Same day, account, amount and category', link: '/transactions', tone: 'info' });
      }
      return out;
    });
  }

  private duplicateTransactions() {
    const m = this.today().slice(0, 7);
    const seen = new Map<string, number>();
    for (const t of this.transactions) {
      if (t.type === 'transfer' || !this.dayKey(t.date).startsWith(m)) continue;
      const k = [this.dayKey(t.date), this.idOf(t.accountId), t.type, t.flow, t.amount, this.idOf(t.categoryId), t.notes ?? ''].join('|');
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    return [...seen.values()].filter((n) => n > 1).reduce((s, n) => s + n, 0);
  }

  // ------------------------------------------------------------ balances

  cashAccounts() {
    return this.accounts.filter((a) => a.type !== 'savings');
  }

  cash(): Multi {
    return this.view('cash', [this.accounts], () => {
      const t = zero();
      for (const a of this.cashAccounts()) t[a.currency] += a.currentBalance ?? 0;
      return t;
    });
  }

  savings(): Multi {
    return this.view('savings', [this.accounts], () => {
      const t = zero();
      for (const a of this.accounts) if (a.type === 'savings') t[a.currency] += a.currentBalance ?? 0;
      return t;
    });
  }

  debt(): Multi {
    return this.view('debt', [this.loans], () => {
      const t = zero();
      for (const l of this.loans) if (l.status !== 'cancelled' && (l.currentBalance ?? 0) > 0) t[l.currency] += l.currentBalance;
      return t;
    });
  }

  fundedAccounts() {
    return this.view('funded', [this.accounts, this.fxRate], () =>
      this.accounts
        .filter((a) => Math.abs(a.currentBalance ?? 0) > 0.004)
        .sort((a, b) => this.toUsd(b.currentBalance ?? 0, b.currency) - this.toUsd(a.currentBalance ?? 0, a.currency)),
    );
  }

  emptyAccounts() {
    return this.accounts.length - this.fundedAccounts().length;
  }

  receivableUsd() {
    return (this.overview?.totalReceivableUsd ?? 0) + (this.overview?.totalReceivableNio ?? 0) / this.fxRate;
  }

  showBusiness() {
    return this.activeContracts > 0 || this.openEstimates > 0 || this.receivableUsd() > 0.5;
  }

  // ------------------------------------------------------------ history

  history() {
    return this.view('history', [this.transactions, this.fxRate], () => {
      const month = this.today().slice(0, 7);
      const months = [-5, -4, -3, -2, -1, 0].map((d) => this.addMonths(month, d));
      const income = new Map(months.map((m) => [m, 0]));
      const spend = new Map(months.map((m) => [m, 0]));
      for (const t of this.transactions) {
        const m = this.dayKey(t.date).slice(0, 7);
        if (!income.has(m)) continue;
        const v = this.toUsd(t.amount, t.currency);
        if (t.type === 'income') income.set(m, income.get(m)! + v);
        if (t.type === 'expense') spend.set(m, spend.get(m)! + v);
      }
      const inc = months.map((m) => income.get(m)!);
      const sp = months.map((m) => spend.get(m)!);
      const net = inc.reduce((a, b) => a + b, 0) - sp.reduce((a, b) => a + b, 0);
      return { months, income: inc, spend: sp, net };
    });
  }

  /** Average monthly spending over the last 3 complete months that have any. */
  avgSpend() {
    const h = this.history();
    const done = h.spend.slice(2, 5).filter((v) => v > 0);
    return done.length ? done.reduce((a, b) => a + b, 0) / done.length : 0;
  }

  runway(): number | null {
    const avg = this.avgSpend();
    return avg > 0 ? Math.max(0, this.usd(this.cash()) / avg) : null;
  }

  categories() {
    return this.view('cats', [this.transactions, this.fxRate, this.budgetAlerts], () => {
      const m = this.today().slice(0, 7);
      const by = new Map<string, number>();
      for (const t of this.transactions) {
        if (t.type !== 'expense' || !this.dayKey(t.date).startsWith(m)) continue;
        const name = t.categoryId && typeof t.categoryId === 'object' ? t.categoryId.name : 'No category';
        by.set(name, (by.get(name) ?? 0) + this.toUsd(t.amount, t.currency));
      }
      const total = [...by.values()].reduce((a, b) => a + b, 0);
      const ranked = [...by.entries()].sort((a, b) => b[1] - a[1]);
      const top = ranked.slice(0, 5).map(([name, usd]) => ({ name, usd }));
      const rest = ranked.slice(5).reduce((s, [, v]) => s + v, 0);
      if (rest > 0) top.push({ name: 'Others', usd: rest });
      const items = top.map((c, i) => ({
        ...c,
        pct: total > 0 ? (c.usd / total) * 100 : 0,
        color: CAT_COLORS[i % CAT_COLORS.length],
        budget: this.budgetAlerts.find((b) => b.categoryName === c.name) ?? null,
      }));
      return { total, items };
    });
  }

  private buildChart() {
    if (!this.transactions.length) return;
    const h = this.history();
    const label = (m: string, i: number) => {
      const [y, mo] = m.split('-').map(Number);
      const name = new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'short' });
      return i === h.months.length - 1 ? `${name} (so far)` : name;
    };
    const fmt = (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(0)}`);
    this.chart = {
      series: [
        { name: 'Income', data: h.income.map((v) => Math.round(v * 100) / 100) },
        { name: 'Spending', data: h.spend.map((v) => Math.round(v * 100) / 100) },
      ],
      chart: { type: 'bar', height: 250, toolbar: { show: false }, fontFamily: 'inherit', animations: { enabled: false } },
      plotOptions: { bar: { columnWidth: '55%', borderRadius: 4 } },
      dataLabels: { enabled: false },
      colors: ['#10b981', '#f43f5e'],
      xaxis: { categories: h.months.map(label), labels: { style: { colors: '#475569' } } },
      yaxis: { labels: { formatter: fmt, style: { colors: '#64748b' } } },
      legend: { position: 'top', horizontalAlign: 'left' },
      tooltip: { y: { formatter: (v: number) => this.money(v, 'USD') } },
      grid: { borderColor: '#e2e8f0', strokeDashArray: 3 },
    };
  }

  // ------------------------------------------------------------ helpers

  private view<T>(key: string, deps: unknown[], build: () => T): T {
    const hit = this.viewCache.get(key);
    if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) return hit.value as T;
    const value = build();
    this.viewCache.set(key, { deps, value });
    return value;
  }

  meta(kind: Kind) {
    return KIND_META[kind];
  }

  trackFlow(_: number, t: { flow: Flow }) {
    return t.flow.id;
  }

  pct(b: { done: Multi; total: Multi }) {
    const total = this.usd(b.total);
    return total > 0 ? Math.min(100, (this.usd(b.done) / total) * 100) : 0;
  }

  private idOf(ref: unknown): string {
    if (!ref) return '';
    return typeof ref === 'string' ? ref : String((ref as { _id?: string })._id ?? '');
  }

  private toUsd(amount: number, currency: Cur) {
    return currency === 'NIO' ? amount / (this.fxRate || 1) : amount;
  }

  usd(v: Multi) {
    return v.USD + v.NIO / (this.fxRate || 1);
  }

  hasAny(v: Multi) {
    return Math.abs(v.USD) > 0.004 || Math.abs(v.NIO) > 0.004;
  }

  money(amount: number, currency: Cur, decimals = 2) {
    const value = Math.abs(Number(amount ?? 0)).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return `${amount < -0.004 ? '−' : ''}${currency === 'NIO' ? 'C$' : '$'}${value}`;
  }

  multi(v: Multi) {
    const parts: string[] = [];
    if (Math.abs(v.USD) > 0.004 || Math.abs(v.NIO) <= 0.004) parts.push(this.money(v.USD, 'USD'));
    if (Math.abs(v.NIO) > 0.004) parts.push(this.money(v.NIO, 'NIO'));
    return parts.join(' + ');
  }

  firstName() {
    const name = this.authService.user()?.name || '';
    return name.split(' ')[0] || '';
  }

  greeting() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  }

  todayLabel() {
    return new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }

  monthName() {
    return new Date().toLocaleDateString('en-US', { month: 'long' });
  }

  monthShort() {
    return new Date().toLocaleDateString('en-US', { month: 'short' });
  }

  private today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private addMonths(month: string, delta: number) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  private addDays(day: string, delta: number) {
    const [y, m, d] = day.split('-').map(Number);
    const x = new Date(y, m - 1, d + delta);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  }

  private daysBetween(a: string, b: string) {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / 86_400_000);
  }

  /** Calendar days are saved at UTC midnight (read the date part); real timestamps in local time. */
  private dayKey(value?: string) {
    const s = String(value ?? '');
    if (s.length === 10 || /T00:00:00(\.000)?Z$/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s.slice(0, 10);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  weekday(day: string) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' });
  }

  shortDate(day: string) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
}
