import { Component, EventEmitter, Input, OnChanges, Output } from '@angular/core';
import { duplicateLoanLine, namesMatch, normalizeName } from '../../core/utils/duplicate-names';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { AccountItem } from '../../core/models/account.model';
import { CategoryItem } from '../../core/models/category.model';
import { Currency, FortnightDetail, Money, PlanLine } from '../../core/models/fortnight-plan.model';
import { FortnightPlansApiService } from '../../core/services/fortnight-plans-api.service';
import { CurrencyView } from './fortnight-trend.component';

type Step = 1 | 2 | 3;

/** How the summary groups the plan. Derived from where each line comes from. */
type GroupKey = 'income' | 'debts' | 'fixed' | 'subscriptions' | 'other' | 'savings';

type Totals = { usd: number; nio: number };

type SummaryFilter = 'all' | 'income' | 'payments' | 'savings';
type SummarySort = 'date' | 'amount' | 'name';

type ReviewAlert = { tone: 'rose' | 'amber'; title: string; detail: string };

/** Review hints computed once per plan version; `flags` maps a line id to its row tags. */
type Review = { alerts: ReviewAlert[]; flags: Map<string, string[]> };

/** Categories that say nothing about where the money goes. */
const CATCH_ALL_CATEGORIES = new Set(['otros', 'otro', 'other', 'others', 'misc', 'miscelaneos', 'varios', 'general', 'uncategorized']);

/** Words that describe how a debt is paid, not who it is paid to ("Abono Donald" = "Loan payment: Donal"). */
const PAYMENT_WORDS = /\b(loan payment|payment|pago|abono|cuota|loan|prestamo|credito|credit)\b[:\s-]*/g;

type NewLine = {
  kind: 'income' | 'expense' | 'savings';
  name: string;
  amount: number | null;
  currency: Currency;
  dueDate: string;
  categoryId: string;
  accountId: string;
  toAccountId: string;
  repeat: boolean;
};

const GROUPS: Array<{ key: GroupKey; title: string; hint: string }> = [
  { key: 'income', title: 'Income', hint: 'Planned income for this fortnight' },
  { key: 'debts', title: 'Debts', hint: 'Loan instalments (Loans)' },
  { key: 'fixed', title: 'Fixed expenses', hint: 'Recurring expenses' },
  { key: 'subscriptions', title: 'Subscriptions', hint: 'Subscriptions' },
  { key: 'other', title: 'Other payments', hint: 'Added by hand for this fortnight' },
  { key: 'savings', title: 'Savings & provisions', hint: 'Money set aside' },
];

/**
 * The planning wizard: 1) confirm the income you expect, 2) decide what you
 * will pay, 3) review the whole plan, grouped, and confirm it. Every change is
 * saved as it is made, so leaving half-way loses nothing; confirming only
 * marks the plan as ready to track.
 */
@Component({
  selector: 'app-fortnight-wizard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="rounded-xl border border-slate-200 bg-white shadow-sm">
      <!-- STEPPER -->
      <div class="border-b border-slate-100 px-5 py-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-sm font-semibold text-slate-900">Plan {{ detail.period.label }}</div>
            <div class="text-xs text-slate-500">Everything is saved as you go. Confirm at the end to start tracking.</div>
          </div>
          <button *ngIf="canCancel" (click)="cancelled.emit()" class="text-xs font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-900">
            Back to tracking
          </button>
        </div>
        <ol class="mt-4 grid grid-cols-3 gap-2 text-xs" aria-label="Planning steps">
          <li *ngFor="let s of steps">
            <button type="button" (click)="goTo(s.n)" [disabled]="!detail.plan || busy"
              class="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left transition disabled:cursor-not-allowed"
              [ngClass]="step === s.n ? 'border-slate-900 bg-slate-900 text-white' : step > s.n ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-500'"
              [attr.aria-current]="step === s.n ? 'step' : null">
              <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold"
                [ngClass]="step === s.n ? 'border-white' : step > s.n ? 'border-emerald-400' : 'border-slate-300'">
                {{ step > s.n ? '✓' : s.n }}
              </span>
              <span class="truncate font-semibold">{{ s.label }}</span>
            </button>
          </li>
        </ol>
      </div>

      <div *ngIf="error" class="mx-5 mt-4 flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" role="alert">
        <span>{{ error }}</span>
        <button class="text-rose-500 hover:text-rose-700" (click)="error = ''" aria-label="Dismiss">✕</button>
      </div>

      <!-- START -->
      <div *ngIf="!detail.plan" class="px-6 py-12 text-center">
        <div class="text-lg font-semibold text-slate-900">{{ detail.period.label }} is not planned yet</div>
        <p class="mx-auto mt-2 max-w-xl text-sm text-slate-500">
          Three steps: confirm the income you expect, choose what you will pay (loans, fixed expenses and subscriptions
          due in these days are suggested), then review the whole plan before confirming it.
        </p>
        <button (click)="start()" [disabled]="busy"
          class="mt-6 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-slate-800 disabled:opacity-50">
          {{ busy ? 'Starting…' : 'Start planning' }}
        </button>
      </div>

      <ng-container *ngIf="detail.plan">
        <!-- STEP 1 · INCOME -->
        <div *ngIf="step === 1" class="px-5 py-5">
          <div class="text-base font-semibold text-slate-900">1 · What do you expect to receive?</div>
          <p class="mt-1 text-sm text-slate-500">
            Planned income due between {{ dayLabel(detail.period.start) }} and {{ dayLabel(detail.period.end) }}. Adjust the
            amount you expect, leave out what will not come, or add another income. You mark it as received later, when it arrives.
          </p>

          <ul class="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
            <ng-container *ngFor="let l of incomeLines(true); trackBy: trackLine">
              <ng-container *ngTemplateOutlet="row; context: { $implicit: l }"></ng-container>
            </ng-container>
            <li *ngIf="incomeLines(true).length === 0" class="px-4 py-6 text-center text-sm text-slate-400">
              No planned income falls in this fortnight. Add what you expect below.
            </li>
          </ul>

          <ng-container *ngTemplateOutlet="addForm; context: { $implicit: 'income' }"></ng-container>

          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3">
            <div class="text-sm text-emerald-900">Expected income <span class="font-semibold">{{ primary(s.income.planned) }}</span>
              <span *ngIf="alt(s.income.planned) as a" class="text-emerald-700/70"> · {{ a }}</span></div>
            <button (click)="goTo(2)" [disabled]="busy" class="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white hover:bg-slate-800 disabled:opacity-50">
              Next: payments →
            </button>
          </div>
        </div>

        <!-- STEP 2 · PAYMENTS -->
        <div *ngIf="step === 2" class="px-5 py-5">
          <div class="text-base font-semibold text-slate-900">2 · What will you pay?</div>
          <p class="mt-1 text-sm text-slate-500">
            Suggested from Loans, Recurring expenses, Subscriptions and Savings plans due in these days. Untick what you will not pay this
            fortnight, adjust amounts, and add everything else you owe or want to set aside.
          </p>

          <div *ngFor="let g of paymentGroups()" class="mt-4">
            <div class="mb-1.5 flex items-end justify-between">
              <div class="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">{{ g.title }}</div>
              <div class="text-xs text-slate-500">{{ totalsLabel(groupTotals(g.key, true)) }}</div>
            </div>
            <ul class="divide-y divide-slate-100 rounded-lg border border-slate-200">
              <ng-container *ngFor="let l of linesOfGroup(g.key, true, true); trackBy: trackLine">
                <ng-container *ngTemplateOutlet="row; context: { $implicit: l }"></ng-container>
              </ng-container>
            </ul>
          </div>
          <div *ngIf="paymentGroups().length === 0" class="mt-4 rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-400">
            Nothing is scheduled for these days. Add your payments below.
          </div>

          <ng-container *ngTemplateOutlet="addForm; context: { $implicit: 'expense' }"></ng-container>

          <div class="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3"
            [ngClass]="s.available.totalUsd >= 0 ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'">
            <div class="text-sm">
              Income {{ primary(s.income.planned) }} − payments {{ primary(s.expense.planned) }} − savings {{ primary(s.savings.planned) }}
              = <span class="font-semibold">{{ primary(s.available) }}</span> available
            </div>
            <div class="flex gap-2">
              <button (click)="goTo(1)" [disabled]="busy" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 disabled:opacity-50">← Income</button>
              <button (click)="goTo(3)" [disabled]="busy" class="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white hover:bg-slate-800 disabled:opacity-50">Next: summary →</button>
            </div>
          </div>
        </div>

        <!-- STEP 3 · SUMMARY (read-only review; changes happen in steps 1–2) -->
        <div *ngIf="step === 3" class="px-5 pt-5">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div class="text-base font-semibold text-slate-900">3 · Review your plan</div>
            <div class="text-xs text-slate-500">{{ detail.period.label }} · read-only, go back a step to change anything</div>
          </div>

          <!-- the equation: income − payments − savings = available -->
          <div class="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] lg:items-stretch">
            <div class="rounded-xl border border-slate-200 p-4">
              <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Income</div>
              <div class="mt-1 text-xl font-semibold text-slate-900">{{ primary(s.income.planned) }}</div>
              <div *ngIf="alt(s.income.planned) as a" class="text-xs text-slate-500">{{ a }}</div>
              <div class="mt-1 text-[11px] text-slate-500">{{ linesOfGroup('income', false).length }} item(s)</div>
            </div>
            <div class="hidden items-center text-2xl font-light text-slate-400 lg:flex" aria-hidden="true">−</div>
            <div class="rounded-xl border border-slate-200 p-4">
              <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Payments</div>
              <div class="mt-1 text-xl font-semibold text-slate-900">{{ primary(s.expense.planned) }}</div>
              <div *ngIf="alt(s.expense.planned) as a" class="text-xs text-slate-500">{{ a }}</div>
              <div class="mt-1 text-[11px] text-slate-500">{{ paymentCount() }} item(s) · {{ shareOfIncome(s.expense.planned.totalUsd) }}</div>
            </div>
            <div class="hidden items-center text-2xl font-light text-slate-400 lg:flex" aria-hidden="true">−</div>
            <div class="rounded-xl border border-slate-200 p-4">
              <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Savings</div>
              <div class="mt-1 text-xl font-semibold text-slate-900">{{ primary(s.savings.planned) }}</div>
              <div *ngIf="alt(s.savings.planned) as a" class="text-xs text-slate-500">{{ a }}</div>
              <div class="mt-1 text-[11px] text-slate-500">{{ s.savings.planned.totalUsd > 0 ? shareOfIncome(s.savings.planned.totalUsd) : 'Nothing set aside' }}</div>
            </div>
            <div class="hidden items-center text-2xl font-light text-slate-400 lg:flex" aria-hidden="true">=</div>
            <div class="rounded-xl border p-4" [ngClass]="s.available.totalUsd >= 0 ? 'border-emerald-200 bg-emerald-50/60' : 'border-rose-200 bg-rose-50/70'">
              <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Available</div>
              <div class="mt-1 text-2xl font-bold" [ngClass]="s.available.totalUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'">{{ primary(s.available) }}</div>
              <div *ngIf="alt(s.available) as a" class="text-xs text-slate-500">{{ a }}</div>
              <div class="mt-1 text-[11px] text-slate-500">{{ s.available.totalUsd >= 0 ? shareOfIncome(s.available.totalUsd) + ' left over' : 'Short' }}</div>
            </div>
          </div>

          <!-- where the income goes, at a glance -->
          <div *ngIf="allocation() as al" class="mt-4">
            <div class="flex h-3 w-full overflow-hidden rounded-full bg-slate-100" role="img" [attr.aria-label]="'Income split: ' + al.aria">
              <div *ngFor="let seg of al.segments" class="h-full" [ngClass]="seg.bar" [style.width.%]="seg.width" [title]="seg.label + ' ' + seg.pct + '%'"></div>
            </div>
            <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span *ngFor="let seg of al.segments" class="inline-flex items-center gap-1.5">
                <span class="h-2 w-2 rounded-full" [ngClass]="seg.bar"></span>{{ seg.label }} <span class="font-semibold text-slate-900">{{ seg.pct }}%</span>
              </span>
            </div>
          </div>

          <!-- review before confirming -->
          <div *ngIf="reviewAlerts() as alerts" class="mt-5">
            <div *ngIf="alerts.length === 0" class="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
              <span aria-hidden="true">✓</span> Nothing to review: dates, categories and names look right.
            </div>
            <div *ngIf="alerts.length > 0" class="rounded-lg border border-amber-200 bg-amber-50/70">
              <div class="flex items-center justify-between gap-2 border-b border-amber-200/70 px-4 py-2">
                <div class="text-xs font-semibold uppercase tracking-[0.14em] text-amber-900">Review before confirming · {{ alerts.length }}</div>
                <button (click)="goTo(2)" [disabled]="busy" class="text-xs font-semibold text-amber-900 underline-offset-2 hover:underline disabled:opacity-50">Fix in Payments →</button>
              </div>
              <ul class="divide-y divide-amber-200/60">
                <li *ngFor="let a of alerts" class="flex gap-3 px-4 py-2.5 text-sm">
                  <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full" [ngClass]="a.tone === 'rose' ? 'bg-rose-500' : 'bg-amber-500'" aria-hidden="true"></span>
                  <div class="min-w-0">
                    <div class="font-medium" [ngClass]="a.tone === 'rose' ? 'text-rose-800' : 'text-amber-900'">{{ a.title }}</div>
                    <div class="text-xs text-slate-600">{{ a.detail }}</div>
                  </div>
                </li>
              </ul>
            </div>
          </div>

          <!-- toolbar: search, filter, sort -->
          <div class="mt-6 flex flex-wrap items-center gap-2">
            <div class="relative min-w-[12rem] flex-1">
              <input type="search" [(ngModel)]="sumSearch" name="sum-search" placeholder="Search item, category or account…" aria-label="Search the plan"
                class="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm placeholder:text-slate-400 focus:border-slate-400 focus:outline-none" />
            </div>
            <div class="flex flex-wrap gap-1" role="group" aria-label="Show">
              <button *ngFor="let f of availableFilters()" (click)="sumFilter = f.key" type="button"
                class="rounded-full border px-3 py-1 text-xs font-semibold"
                [ngClass]="sumFilter === f.key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'"
                [attr.aria-pressed]="sumFilter === f.key">
                {{ f.label }} <span class="font-normal opacity-70">{{ filterCount(f.key) }}</span>
              </button>
            </div>
            <label class="flex items-center gap-1.5 text-xs text-slate-500">
              Sort
              <select [(ngModel)]="sumSort" name="sum-sort" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700" aria-label="Sort items">
                <option value="date">Due date</option>
                <option value="amount">Amount (largest)</option>
                <option value="name">Name</option>
              </select>
            </label>
            <button type="button" (click)="toggleAllGroups()" class="text-xs font-semibold text-slate-500 hover:text-slate-900">
              {{ collapsedGroups.size ? 'Expand all' : 'Collapse all' }}
            </button>
          </div>
          <div *ngIf="sumSearch.trim() || sumFilter !== 'all'" class="mt-2 flex items-center gap-2 text-xs text-slate-500">
            Showing {{ visibleCount() }} of {{ includedCount() }} items
            <button type="button" (click)="clearSummaryFilters()" class="font-semibold text-slate-700 hover:underline">Clear</button>
          </div>

          <!-- the plan, grouped by type -->
          <div class="mt-3 overflow-hidden rounded-lg border border-slate-200">
            <table class="w-full table-fixed text-sm">
              <thead class="bg-white text-left text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                <tr class="border-b border-slate-200">
                  <th class="px-4 py-2 font-semibold">Item</th>
                  <th class="hidden w-28 px-2 py-2 font-semibold md:table-cell">Source</th>
                  <th class="hidden w-36 px-2 py-2 font-semibold lg:table-cell">Category</th>
                  <th class="hidden w-36 px-2 py-2 font-semibold xl:table-cell">Account</th>
                  <th class="hidden w-20 px-2 py-2 font-semibold md:table-cell">Due</th>
                  <th class="w-28 px-2 py-2 text-right font-semibold">Amount</th>
                  <th class="hidden w-32 px-4 py-2 text-right font-semibold sm:table-cell">{{ convertedHeader() }}</th>
                </tr>
              </thead>
              <ng-container *ngFor="let g of visibleGroups()">
                <tbody>
                  <!-- same cells as the item rows, so subtotals sit in the Amount column at every width -->
                  <tr class="cursor-pointer border-b border-slate-200 bg-slate-50 hover:bg-slate-100" (click)="toggleGroup(g.key)">
                    <td class="px-4 py-2">
                      <div class="flex min-w-0 items-center gap-2">
                        <span class="w-3 shrink-0 text-xs text-slate-500" aria-hidden="true">{{ collapsedGroups.has(g.key) ? '▸' : '▾' }}</span>
                        <button type="button" class="truncate text-sm font-semibold text-slate-900" [attr.aria-expanded]="!collapsedGroups.has(g.key)">{{ g.title }}</button>
                        <span class="shrink-0 text-xs text-slate-500">{{ g.rows.length }}<span class="hidden sm:inline"> item(s){{ g.key !== 'income' ? ' · ' + shareOfIncome(g.totals.usd) : '' }}</span></span>
                      </div>
                    </td>
                    <td class="hidden md:table-cell"></td>
                    <td class="hidden lg:table-cell"></td>
                    <td class="hidden xl:table-cell"></td>
                    <td class="hidden md:table-cell"></td>
                    <td class="whitespace-nowrap px-2 py-2 text-right text-sm font-semibold tabular-nums" [ngClass]="g.key === 'income' ? 'text-emerald-700' : 'text-slate-900'">{{ totalsPrimary(g.totals) }}</td>
                    <td class="hidden whitespace-nowrap px-4 py-2 text-right text-xs tabular-nums text-slate-500 sm:table-cell">{{ totalsAlt(g.totals) || '' }}</td>
                  </tr>
                </tbody>
                <tbody *ngIf="!collapsedGroups.has(g.key)" class="divide-y divide-slate-100">
                  <tr *ngFor="let l of g.rows; trackBy: trackLine" class="align-top hover:bg-slate-50/70">
                    <td class="px-4 py-2">
                      <div class="truncate font-medium text-slate-800" [title]="l.name">{{ l.name }}</div>
                      <div class="mt-0.5 flex flex-wrap items-center gap-1">
                        <span *ngIf="l.status === 'applied'" class="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-700">{{ l.kind === 'income' ? 'Received' : 'Paid' }}</span>
                        <span *ngIf="l.carriedFromPeriod" class="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-700">Carried over</span>
                        <span *ngFor="let f of flagsOf(l)" class="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800">{{ f }}</span>
                      </div>
                      <!-- phone: the columns that do not fit -->
                      <div class="mt-0.5 truncate text-xs text-slate-500 md:hidden">
                        {{ l.source === 'manual' ? 'Added by hand' : badge(l).label }} · {{ categoryLabel(l) }}{{ l.dueDay ? ' · ' + dayLabel(l.dueDay) : '' }}
                      </div>
                      <div class="mt-0.5 hidden truncate text-xs text-slate-500 md:block lg:hidden">{{ categoryLabel(l) }}</div>
                    </td>
                    <td class="hidden px-2 py-2 md:table-cell">
                      <span *ngIf="l.source !== 'manual'; else manualSrc" class="inline-block max-w-full truncate rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase" [ngClass]="badge(l).cls">{{ badge(l).label }}</span>
                      <ng-template #manualSrc><span class="text-xs text-slate-500">Added by hand</span></ng-template>
                    </td>
                    <td class="hidden truncate px-2 py-2 text-xs lg:table-cell" [ngClass]="isCatchAll(l) || !l.categoryName ? 'text-amber-700' : 'text-slate-600'" [title]="categoryLabel(l)">{{ categoryLabel(l) }}</td>
                    <td class="hidden truncate px-2 py-2 text-xs text-slate-600 xl:table-cell" [title]="accountLabel(l)">{{ accountLabel(l) }}</td>
                    <td class="hidden px-2 py-2 text-xs md:table-cell" [ngClass]="isOutOfWindow(l) ? 'font-semibold text-amber-700' : 'text-slate-600'">{{ l.dueDay ? dayLabel(l.dueDay) : '—' }}</td>
                    <td class="whitespace-nowrap px-2 py-2 text-right">
                      <div class="font-semibold tabular-nums text-slate-900">{{ fmt(l.plannedAmount, l.currency) }}</div>
                      <div *ngIf="secondary(l.plannedAmount, l.currency) as c" class="text-xs tabular-nums text-slate-500 sm:hidden">{{ c }}</div>
                    </td>
                    <td class="hidden px-4 py-2 text-right text-xs tabular-nums text-slate-500 sm:table-cell">{{ secondary(l.plannedAmount, l.currency) || '—' }}</td>
                  </tr>
                </tbody>
              </ng-container>
            </table>
            <div *ngIf="visibleGroups().length === 0" class="px-4 py-6 text-center text-sm text-slate-500">
              Nothing matches.
              <button type="button" (click)="clearSummaryFilters()" class="font-semibold text-slate-700 hover:underline">Clear filters</button>
            </div>
          </div>

          <!-- by category -->
          <div class="mt-6 flex items-baseline justify-between gap-2">
            <div class="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Where the money goes, by category <span class="normal-case tracking-normal text-slate-400">· % of payments & savings</span></div>
            <div class="text-[11px] text-slate-500">Click one to filter the list</div>
          </div>
          <div class="mt-2 overflow-hidden rounded-lg border border-slate-200">
            <button *ngFor="let c of categoryRows()" type="button" (click)="filterByCategory(c.name)"
              class="grid w-full grid-cols-[minmax(0,9rem)_1fr_2.5rem] items-center gap-3 border-b border-slate-100 px-4 py-2 text-left text-sm last:border-b-0 hover:bg-slate-50 sm:grid-cols-[minmax(0,11rem)_1fr_2.5rem_9rem]">
              <span class="truncate" [ngClass]="c.catchAll ? 'text-amber-800' : 'text-slate-800'">{{ c.name }} <span class="text-xs text-slate-400">· {{ c.count }}</span></span>
              <span class="h-2 overflow-hidden rounded-full bg-slate-100">
                <span class="block h-full" [ngClass]="c.catchAll ? 'bg-amber-500' : 'bg-slate-700'" [style.width.%]="c.share"></span>
              </span>
              <span class="text-right text-xs font-semibold text-slate-700">{{ c.share }}%</span>
              <span class="col-span-3 text-right sm:col-span-1">
                <span class="block font-medium tabular-nums text-slate-900">{{ totalsPrimary(c.totals) }}</span>
                <span *ngIf="totalsAlt(c.totals) as a" class="block text-xs tabular-nums text-slate-500">{{ a }}</span>
              </span>
            </button>
            <div *ngIf="categoryRows().length === 0" class="px-4 py-4 text-center text-sm text-slate-400">No payments planned.</div>
          </div>

          <!-- left out (read-only) -->
          <div *ngIf="leftOutLines().length > 0" class="mt-4 rounded-lg border border-dashed border-slate-300">
            <button type="button" (click)="showLeftOut = !showLeftOut" class="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm" [attr.aria-expanded]="showLeftOut">
              <span class="w-3 text-xs text-slate-500" aria-hidden="true">{{ showLeftOut ? '▾' : '▸' }}</span>
              <span class="font-semibold text-slate-800">Left out of this fortnight · {{ leftOutLines().length }}</span>
              <span class="ml-auto text-xs text-slate-500">{{ totalsPrimary(sumOf(leftOutLines())) }} not counted</span>
            </button>
            <div *ngIf="showLeftOut" class="border-t border-dashed border-slate-300">
              <ul class="divide-y divide-slate-100">
                <li *ngFor="let l of leftOutLines(); trackBy: trackLine" class="flex items-center gap-3 px-4 py-2 text-sm text-slate-500">
                  <span class="min-w-0 flex-1 truncate line-through decoration-slate-300">{{ l.name }}</span>
                  <span class="hidden rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase sm:inline" [ngClass]="badge(l).cls">{{ badge(l).label }}</span>
                  <span class="hidden w-16 text-right text-xs sm:inline">{{ l.dueDay ? dayLabel(l.dueDay) : '—' }}</span>
                  <span class="w-28 text-right tabular-nums">{{ fmt(l.plannedAmount, l.currency) }}</span>
                </li>
              </ul>
              <div class="border-t border-slate-100 px-4 py-2 text-right">
                <button (click)="goTo(2)" [disabled]="busy" class="text-xs font-semibold text-slate-700 hover:underline disabled:opacity-50">Include one in Payments →</button>
              </div>
            </div>
          </div>

          <!-- sticky confirm bar -->
          <div class="sticky bottom-0 z-10 -mx-5 mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur">
            <button (click)="goTo(2)" [disabled]="busy" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50 disabled:opacity-50">← Payments</button>
            <div class="flex flex-wrap items-center gap-3">
              <div class="hidden text-right text-xs text-slate-500 sm:block">
                Available
                <span class="ml-1 text-sm font-semibold" [ngClass]="s.available.totalUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'">{{ primary(s.available) }}</span>
                <span *ngIf="reviewAlerts().length" class="ml-2 text-amber-700">· {{ reviewAlerts().length }} to review</span>
              </div>
              <button (click)="confirm()" [disabled]="busy" class="rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-emerald-700 disabled:opacity-50">
                {{ busy ? 'Saving…' : detail.plan.plannedAt ? 'Save plan' : 'Confirm plan' }}
              </button>
            </div>
          </div>
        </div>
      </ng-container>
    </section>

    <!-- one line, editable while it has not happened yet -->
    <ng-template #row let-l>
      <li class="flex flex-wrap items-center gap-3 px-4 py-3" [ngClass]="{ 'bg-slate-50/70': l.status === 'skipped' }">
        <button type="button" *ngIf="editable(l); else lockedDot" (click)="toggle(l)" [disabled]="busy"
          class="flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition disabled:opacity-50"
          [ngClass]="l.status === 'planned' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-transparent'"
          [attr.aria-label]="(l.status === 'planned' ? 'Leave out ' : 'Include ') + l.name" [attr.aria-pressed]="l.status === 'planned'">✓</button>
        <ng-template #lockedDot>
          <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[11px] text-emerald-700" title="Already done">✓</span>
        </ng-template>

        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-medium" [ngClass]="l.status === 'skipped' ? 'text-slate-400 line-through' : 'text-slate-900'">{{ l.name }}</span>
            <span class="rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase" [ngClass]="badge(l).cls">{{ badge(l).label }}</span>
            <span *ngIf="l.carriedFromPeriod" class="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Carried over</span>
            <span *ngIf="!editable(l)" class="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">{{ l.kind === 'income' ? 'Received' : 'Paid' }}{{ l.source !== 'manual' ? ' in ' + badge(l).label : '' }}</span>
            <span *ngIf="l.status === 'planned' && l.note === 'Omitted at the source'" class="text-[10px] font-semibold uppercase text-amber-700">Still omitted in {{ badge(l).label }} · put back when paid</span>
            <span *ngIf="duplicateOf(l) as dup" class="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800" data-testid="duplicate-hint">Duplicate of loan {{ dup.name }}?</span>
            <span *ngIf="l.status === 'skipped'" class="text-[10px] font-semibold uppercase text-slate-400">{{ l.note === 'Omitted at the source' ? 'Omitted in ' + badge(l).label + ' · tick to put it back' : 'Left out' }}</span>
          </div>
          <div class="mt-0.5 text-xs text-slate-500">
            <span *ngIf="l.dueDay">Due {{ dayLabel(l.dueDay) }}</span>
            <span *ngIf="l.accountName"> · {{ l.kind === 'income' ? 'into' : 'from' }} {{ l.accountName }}</span>
            <span *ngIf="l.toAccountName"> → {{ l.toAccountName }}</span>
            <span *ngIf="l.categoryName"> · {{ l.categoryName }}</span>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <ng-container *ngIf="editable(l) && l.status === 'planned'; else staticAmount">
            <span class="text-xs text-slate-400">{{ l.currency === 'NIO' ? 'C$' : '$' }}</span>
            <input type="number" min="0" step="0.01" class="w-28 rounded-lg border border-slate-200 px-2 py-1 text-right text-sm"
              [ngModel]="l.plannedAmount" (change)="setAmount(l, $any($event.target).value)" [disabled]="busy"
              [attr.aria-label]="'Amount for ' + l.name" />
          </ng-container>
          <ng-template #staticAmount>
            <span class="w-32 text-right text-sm font-semibold" [ngClass]="l.status === 'skipped' ? 'text-slate-400' : 'text-slate-900'">
              {{ fmt(l.appliedAmount ?? l.plannedAmount, l.currency) }}
            </span>
          </ng-template>
          <span class="hidden w-24 text-right text-[11px] text-slate-400 sm:inline">{{ secondary(l.appliedAmount ?? l.plannedAmount, l.currency) }}</span>
          <button *ngIf="l.source === 'manual' && editable(l)" type="button" (click)="remove(l)" [disabled]="busy"
            class="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50" [attr.aria-label]="'Remove ' + l.name">✕</button>
        </div>
      </li>
    </ng-template>

    <!-- add an income or a payment -->
    <ng-template #addForm let-mode>
      <form (ngSubmit)="add()" class="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-4"
        *ngIf="form.kind === mode || (mode === 'expense' && form.kind === 'savings')">
        <div class="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
          {{ mode === 'income' ? 'Add another income' : 'Add a payment' }}
        </div>
        <div class="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <div *ngIf="mode !== 'income'" class="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold lg:col-span-2" role="group" aria-label="Type">
            <button type="button" (click)="setKind('expense')" class="flex-1 rounded-md px-2 py-1.5"
              [ngClass]="form.kind === 'expense' ? 'bg-slate-900 text-white' : 'text-slate-500'">Payment / debt</button>
            <button type="button" (click)="setKind('savings')" class="flex-1 rounded-md px-2 py-1.5"
              [ngClass]="form.kind === 'savings' ? 'bg-slate-900 text-white' : 'text-slate-500'">Savings</button>
          </div>
          <input [(ngModel)]="form.name" name="wiz-name" placeholder="{{ mode === 'income' ? 'e.g. Freelance project' : form.kind === 'savings' ? 'e.g. Provision' : 'e.g. Karen, Colegio, Internet' }}"
            class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm" [ngClass]="mode === 'income' ? 'lg:col-span-2' : 'lg:col-span-2'" aria-label="Name" />
          <div class="flex gap-2 lg:col-span-2">
            <input [(ngModel)]="form.amount" name="wiz-amount" type="number" min="0" step="0.01" placeholder="Amount"
              class="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm" aria-label="Amount" />
            <select [(ngModel)]="form.currency" name="wiz-currency" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm" aria-label="Currency">
              <option value="USD">USD</option>
              <option value="NIO">C$</option>
            </select>
          </div>
          <input [(ngModel)]="form.dueDate" name="wiz-date" type="date" [min]="detail.period.start" [max]="detail.period.end"
            class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm" aria-label="Due date" />
          <select [(ngModel)]="form.categoryId" name="wiz-category" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm" aria-label="Category">
            <option value="">Category…</option>
            <option *ngFor="let c of categoriesFor(form.kind)" [value]="c._id">{{ c.name }}</option>
          </select>
          <select [(ngModel)]="form.accountId" name="wiz-account" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm" aria-label="Account">
            <option value="">{{ form.kind === 'income' ? 'Into account…' : 'From account…' }}</option>
            <option *ngFor="let a of accounts" [value]="a._id">{{ a.name }} ({{ a.currency }})</option>
          </select>
          <select *ngIf="form.kind === 'savings'" [(ngModel)]="form.toAccountId" name="wiz-to" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm" aria-label="Savings account">
            <option value="">To account…</option>
            <option *ngFor="let a of accounts" [value]="a._id">{{ a.name }} ({{ a.currency }})</option>
          </select>
          <label *ngIf="form.kind !== 'income'" class="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" [(ngModel)]="form.repeat" name="wiz-repeat" /> Every fortnight
          </label>
          <button type="submit" [disabled]="busy || !form.name.trim() || !form.amount"
            class="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-slate-800 disabled:opacity-40">
            Add
          </button>
        </div>
      </form>
    </ng-template>
  `,
})
export class FortnightWizardComponent implements OnChanges {
  @Input({ required: true }) detail!: FortnightDetail;
  @Input() accounts: AccountItem[] = [];
  @Input() categories: CategoryItem[] = [];
  @Input() view: CurrencyView = 'both';
  /** Editing a plan that was already confirmed: offer a way back to tracking. */
  @Input() canCancel = false;
  @Output() detailChange = new EventEmitter<FortnightDetail>();
  @Output() finished = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  readonly steps: Array<{ n: Step; label: string }> = [
    { n: 1, label: 'Income' },
    { n: 2, label: 'Payments' },
    { n: 3, label: 'Summary' },
  ];

  step: Step = 1;
  busy = false;
  error = '';
  form: NewLine = this.blank('income');

  // summary (step 3) view state — read-only filters, nothing here changes the plan
  sumSearch = '';
  sumFilter: SummaryFilter = 'all';
  sumSort: SummarySort = 'date';
  collapsedGroups = new Set<GroupKey>();
  showLeftOut = false;
  readonly sumFilters: Array<{ key: SummaryFilter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'income', label: 'Income' },
    { key: 'payments', label: 'Payments' },
    { key: 'savings', label: 'Savings' },
  ];
  private reviewCache: { detail: FortnightDetail; review: Review } | null = null;

  constructor(private readonly api: FortnightPlansApiService) {}

  ngOnChanges() {
    if (!this.detail.plan) this.step = 1;
  }

  get s() {
    return this.detail.summary!;
  }

  // ------------------------------------------------------------ navigation

  goTo(step: Step) {
    if (!this.detail.plan) return;
    this.step = step;
    this.error = '';
    this.form = this.blank(step === 1 ? 'income' : 'expense');
  }

  start() {
    this.run(this.api.open(this.detail.period.key), () => (this.step = 1), 'Could not start the fortnight.');
  }

  confirm() {
    this.run(this.api.confirm(this.detail.period.key), () => this.finished.emit(), 'Could not confirm the plan.');
  }

  // --------------------------------------------------------------- editing

  editable(l: PlanLine) {
    return l.status === 'planned' || l.status === 'skipped';
  }

  toggle(l: PlanLine) {
    const key = this.detail.period.key;
    this.run(l.status === 'planned' ? this.api.skip(key, l._id) : this.api.restore(key, l._id));
  }

  setAmount(l: PlanLine, raw: string) {
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0) {
      this.error = 'Enter an amount of zero or more.';
      return;
    }
    if (Math.round(amount * 100) === Math.round(l.plannedAmount * 100)) return;
    this.run(this.api.updateLine(this.detail.period.key, l._id, { plannedAmount: amount }));
  }

  remove(l: PlanLine) {
    this.run(this.api.removeLine(this.detail.period.key, l._id));
  }

  setKind(kind: 'expense' | 'savings') {
    this.form.kind = kind;
    this.form.categoryId = '';
    if (kind !== 'savings') this.form.toAccountId = '';
  }

  add() {
    const f = this.form;
    if (!f.name.trim() || !f.amount || f.amount <= 0) {
      this.error = 'Give it a name and an amount greater than zero.';
      return;
    }
    const kind = f.kind;
    this.run(
      this.api.addLine(this.detail.period.key, {
        kind,
        name: f.name.trim(),
        plannedAmount: f.amount,
        currency: f.currency,
        dueDate: f.dueDate || undefined,
        categoryId: f.categoryId || undefined,
        accountId: f.accountId || undefined,
        toAccountId: kind === 'savings' && f.toAccountId ? f.toAccountId : undefined,
        repeat: kind !== 'income' ? f.repeat : undefined,
      }),
      () => (this.form = this.blank(kind)),
      'Could not add it.',
    );
  }

  // ---------------------------------------------------------------- reading

  private lines() {
    return this.detail.plan?.lines ?? [];
  }

  /** Lines that belong in this fortnight (moved-out and unplanned spending are not part of the plan). */
  private planLines() {
    return this.lines().filter((l) => !l.unplanned && l.status !== 'carried');
  }

  /** toPlan: hide what already happened (paid/received in its module) — nothing left to decide. */
  incomeLines(toPlan = false) {
    return this.planLines().filter((l) => l.kind === 'income' && (!toPlan || l.status !== 'applied'));
  }

  groupOf(l: PlanLine): GroupKey {
    if (l.kind === 'income') return 'income';
    if (l.kind === 'savings') return 'savings';
    if (l.source === 'loan') return 'debts';
    if (l.source === 'recurring_expense') return 'fixed';
    if (l.source === 'subscription') return 'subscriptions';
    return 'other';
  }

  /** includeLeftOut: the payments step shows unticked suggestions; the summary does not. */
  linesOfGroup(key: GroupKey, includeLeftOut: boolean, toPlan = false) {
    return this.planLines().filter(
      (l) =>
        this.groupOf(l) === key &&
        (includeLeftOut || l.status !== 'skipped') &&
        (!toPlan || l.status !== 'applied'),
    );
  }

  paymentGroups() {
    return GROUPS.filter((g) => g.key !== 'income' && this.linesOfGroup(g.key, true, true).length > 0);
  }

  groupTotals(key: GroupKey, toPlan = false): Totals {
    return this.sum(this.linesOfGroup(key, false, toPlan));
  }

  categoryRows() {
    const outflows = this.planLines().filter((l) => l.kind !== 'income' && l.status !== 'skipped');
    const byName = new Map<string, PlanLine[]>();
    for (const l of outflows) {
      const name = this.categoryLabel(l);
      byName.set(name, [...(byName.get(name) ?? []), l]);
    }
    const total = this.sum(outflows).usd;
    return Array.from(byName.entries())
      .map(([name, items]) => {
        const totals = this.sum(items);
        return {
          name,
          totals,
          count: items.length,
          catchAll: name === 'No category' || CATCH_ALL_CATEGORIES.has(normalizeName(name)),
          share: total > 0 ? Math.round((totals.usd / total) * 100) : 0,
        };
      })
      .sort((a, b) => b.totals.usd - a.totals.usd);
  }

  // ------------------------------------------------------- summary (step 3)

  /** Lines that count in the plan (not left out). */
  private includedLines() {
    return this.planLines().filter((l) => l.status !== 'skipped');
  }

  includedCount() {
    return this.includedLines().length;
  }

  paymentCount() {
    return this.includedLines().filter((l) => l.kind === 'expense').length;
  }

  leftOutLines() {
    return this.planLines().filter((l) => l.status === 'skipped');
  }

  sumOf(lines: PlanLine[]): Totals {
    return this.sum(lines);
  }

  private matchesFilter(l: PlanLine, filter: SummaryFilter) {
    if (filter === 'income') return l.kind === 'income';
    if (filter === 'payments') return l.kind === 'expense';
    if (filter === 'savings') return l.kind === 'savings';
    return true;
  }

  private matchesSearch(l: PlanLine) {
    const q = normalizeName(this.sumSearch);
    if (!q) return true;
    const hay = normalizeName([l.name, this.categoryLabel(l), l.accountName, l.toAccountName, this.badge(l).label].join(' '));
    return hay.includes(q);
  }

  /** Kinds with nothing planned get no chip (an empty Savings filter is a dead end). */
  availableFilters() {
    const lines = this.includedLines();
    return this.sumFilters.filter((f) => f.key === 'all' || f.key === this.sumFilter || lines.some((l) => this.matchesFilter(l, f.key)));
  }

  filterCount(filter: SummaryFilter) {
    return this.includedLines().filter((l) => this.matchesFilter(l, filter) && this.matchesSearch(l)).length;
  }

  private sortRows(rows: PlanLine[]) {
    const byName = (a: PlanLine, b: PlanLine) => a.name.localeCompare(b.name);
    if (this.sumSort === 'name') return rows.sort(byName);
    if (this.sumSort === 'amount') return rows.sort((a, b) => this.toUsd(b) - this.toUsd(a) || byName(a, b));
    return rows.sort((a, b) => (a.dueDay ?? '9999').localeCompare(b.dueDay ?? '9999') || byName(a, b));
  }

  /** Type groups after search/filter; subtotals follow what is shown. */
  visibleGroups() {
    const rows = this.includedLines().filter((l) => this.matchesFilter(l, this.sumFilter) && this.matchesSearch(l));
    return GROUPS.map((g) => {
      const groupRows = this.sortRows(rows.filter((l) => this.groupOf(l) === g.key));
      return { key: g.key, title: g.title, rows: groupRows, totals: this.sum(groupRows) };
    }).filter((g) => g.rows.length > 0);
  }

  visibleCount() {
    return this.visibleGroups().reduce((n, g) => n + g.rows.length, 0);
  }

  toggleGroup(key: GroupKey) {
    if (this.collapsedGroups.has(key)) this.collapsedGroups.delete(key);
    else this.collapsedGroups.add(key);
  }

  toggleAllGroups() {
    if (this.collapsedGroups.size) this.collapsedGroups.clear();
    else this.collapsedGroups = new Set(GROUPS.map((g) => g.key));
  }

  clearSummaryFilters() {
    this.sumSearch = '';
    this.sumFilter = 'all';
  }

  filterByCategory(name: string) {
    this.sumFilter = 'all';
    this.sumSearch = name;
    this.collapsedGroups.clear();
  }

  /** "38%" of the planned income, or '' when there is no income to compare with. */
  shareOfIncome(usd: number) {
    const income = this.s.income.planned.totalUsd;
    if (income <= 0) return '';
    return `${Math.round((usd / income) * 100)}% of income`;
  }

  /** Income split into each payment type, savings and what is left (or the shortfall). */
  allocation() {
    const income = this.s.income.planned.totalUsd;
    const parts = GROUPS.filter((g) => g.key !== 'income').map((g) => ({ g, usd: this.groupTotals(g.key).usd }));
    const out = parts.reduce((n, p) => n + p.usd, 0);
    const base = Math.max(income, out);
    if (base <= 0) return null;
    const bars: Record<string, string> = {
      debts: 'bg-violet-500',
      fixed: 'bg-sky-500',
      subscriptions: 'bg-cyan-500',
      other: 'bg-slate-500',
      savings: 'bg-amber-500',
    };
    const segments = parts
      .filter((p) => p.usd > 0)
      .map((p) => ({ label: p.g.title, bar: bars[p.g.key], width: (p.usd / base) * 100, pct: Math.round((p.usd / base) * 100) }));
    const rest = income - out;
    if (Math.abs(rest) >= 0.005) {
      segments.push(
        rest > 0
          ? { label: 'Available', bar: 'bg-emerald-500', width: (rest / base) * 100, pct: Math.round((rest / base) * 100) }
          : { label: 'Short (not covered)', bar: 'bg-rose-500', width: 0, pct: Math.round((-rest / base) * 100) },
      );
    }
    return { segments, aria: segments.map((x) => `${x.label} ${x.pct}%`).join(', ') };
  }

  convertedHeader() {
    if (this.view === 'USD') return '≈ USD';
    if (this.view === 'NIO') return '≈ C$';
    return '≈ Converted';
  }

  categoryLabel(l: PlanLine) {
    return l.categoryName || (l.kind === 'savings' ? 'Savings' : l.kind === 'income' ? 'Income' : 'No category');
  }

  accountLabel(l: PlanLine) {
    if (l.kind === 'savings' && l.toAccountName) return `${l.accountName ?? '—'} → ${l.toAccountName}`;
    return l.accountName ?? '—';
  }

  isCatchAll(l: PlanLine) {
    return l.kind === 'expense' && !!l.categoryName && CATCH_ALL_CATEGORIES.has(normalizeName(l.categoryName));
  }

  /** Due outside this fortnight and not explicitly carried in from an earlier one. */
  isOutOfWindow(l: PlanLine) {
    if (!l.dueDay || l.carriedFromPeriod) return false;
    return l.dueDay < this.detail.period.start || l.dueDay > this.detail.period.end;
  }

  flagsOf(l: PlanLine) {
    return this.review().flags.get(l._id) ?? [];
  }

  reviewAlerts() {
    return this.review().alerts;
  }

  private review(): Review {
    if (this.reviewCache?.detail === this.detail) return this.reviewCache.review;
    const alerts: ReviewAlert[] = [];
    const flags = new Map<string, string[]>();
    const flag = (l: PlanLine, f: string) => flags.set(l._id, [...(flags.get(l._id) ?? []), f]);
    const lines = this.includedLines();
    const names = (ls: PlanLine[], max = 4) =>
      ls.slice(0, max).map((l) => l.name).join(', ') + (ls.length > max ? ` and ${ls.length - max} more` : '');

    if (this.s.available.totalUsd < 0) {
      alerts.push({
        tone: 'rose',
        title: `Payments and savings exceed the income by ${this.primary(this.negate(this.s.available))}`,
        detail: 'Go back and leave something out, or confirm knowing the gap.',
      });
    }

    const outside = lines.filter((l) => this.isOutOfWindow(l));
    outside.forEach((l) => flag(l, 'Outside dates'));
    if (outside.length) {
      alerts.push({
        tone: 'amber',
        title: `${outside.length} item(s) dated outside ${this.detail.period.label}`,
        detail: outside.map((l) => `${l.name} (${this.dayLabel(l.dueDay)})`).join(', '),
      });
    }

    const outflows = lines.filter((l) => l.kind === 'expense');
    const pairs: Array<[PlanLine, PlanLine]> = [];
    for (let i = 0; i < outflows.length; i++) {
      for (let j = i + 1; j < outflows.length; j++) {
        const a = outflows[i];
        const b = outflows[j];
        if (a.sourceId && a.sourceId === b.sourceId) continue; // two instalments of the same thing
        if (this.sameObligation(a, b)) pairs.push([a, b]);
      }
    }
    pairs.forEach(([a, b]) => {
      flag(a, 'Possible duplicate');
      flag(b, 'Possible duplicate');
    });
    if (pairs.length) {
      alerts.push({
        tone: 'amber',
        title: `${pairs.length} possible duplicate(s)`,
        detail: pairs.map(([a, b]) => `"${a.name}" (${this.fmt(a.plannedAmount, a.currency)}) and "${b.name}" (${this.fmt(b.plannedAmount, b.currency)})`).join(' · ') + '. If they are the same debt, leave one out.',
      });
    }

    const noCategory = outflows.filter((l) => !l.categoryName);
    noCategory.forEach((l) => flag(l, 'No category'));
    if (noCategory.length) {
      alerts.push({
        tone: 'amber',
        title: `${noCategory.length} payment(s) without a category`,
        detail: `${names(noCategory)}. They show as "No category" in the breakdown.`,
      });
    }

    const catchAll = outflows.filter((l) => this.isCatchAll(l));
    if (catchAll.length) {
      const share = this.sum(outflows).usd > 0 ? Math.round((this.sum(catchAll).usd / this.sum(outflows).usd) * 100) : 0;
      alerts.push({
        tone: 'amber',
        title: `${share}% of payments sit in "${catchAll[0].categoryName}"`,
        detail: `${catchAll.length} item(s): ${names(catchAll)}. A specific category makes the breakdown useful.`,
      });
    }

    const review = { alerts, flags };
    this.reviewCache = { detail: this.detail, review };
    return review;
  }

  /** Same debt under two names: compare who is paid, ignoring "loan / abono / cuota…". */
  private sameObligation(a: PlanLine, b: PlanLine) {
    if (duplicateLoanLine(a, [b]) || duplicateLoanLine(b, [a])) return true;
    const strip = (n: string) => normalizeName(normalizeName(n).replace(PAYMENT_WORDS, ' '));
    const x = strip(a.name);
    const y = strip(b.name);
    if (x.length < 4 || y.length < 4) return false;
    return namesMatch(x, y) || this.nearlyEqual(x, y);
  }

  /** "donal" vs "donald": same word with one letter added/missing. */
  private nearlyEqual(x: string, y: string) {
    if (Math.abs(x.length - y.length) > 1 || Math.min(x.length, y.length) < 4) return false;
    const [s, l] = x.length <= y.length ? [x, y] : [y, x];
    let i = 0;
    let j = 0;
    let edits = 0;
    while (i < s.length && j < l.length) {
      if (s[i] === l[j]) {
        i++;
        j++;
        continue;
      }
      if (++edits > 1) return false;
      if (s.length === l.length) i++;
      j++;
    }
    return edits + (l.length - j) + (s.length - i) <= 1;
  }

  private toUsd(l: PlanLine) {
    return l.currency === 'USD' ? l.plannedAmount : l.plannedAmount / this.detail.fxRate;
  }

  totalsPrimary(t: Totals) {
    return this.view === 'NIO' ? this.fmt(t.nio, 'NIO') : this.fmt(t.usd, 'USD');
  }

  totalsAlt(t: Totals): string | null {
    return this.view === 'both' ? `≈ ${this.fmt(t.nio, 'NIO')}` : null;
  }

  categoriesFor(kind: NewLine['kind']) {
    const type = kind === 'income' ? 'income' : 'expense';
    return this.categories.filter((c) => c.type === type);
  }

  trackLine(_: number, l: PlanLine) {
    return l._id;
  }

  // ------------------------------------------------------------- formatting

  private sum(lines: PlanLine[]): Totals {
    const fx = this.detail.fxRate;
    let usd = 0;
    for (const l of lines) {
      usd += l.currency === 'USD' ? l.plannedAmount : l.plannedAmount / fx;
    }
    return { usd: Math.round(usd * 100) / 100, nio: Math.round(usd * fx * 100) / 100 };
  }

  totalsLabel(t: Totals) {
    if (this.view === 'USD') return this.fmt(t.usd, 'USD');
    if (this.view === 'NIO') return this.fmt(t.nio, 'NIO');
    return `${this.fmt(t.usd, 'USD')} · ${this.fmt(t.nio, 'NIO')}`;
  }

  primary(m: Money) {
    return this.view === 'NIO' ? this.fmt(m.totalNio, 'NIO') : this.fmt(m.totalUsd, 'USD');
  }

  alt(m: Money): string | null {
    return this.view === 'both' ? `≈ ${this.fmt(m.totalNio, 'NIO')}` : null;
  }

  negate(m: Money): Money {
    return { USD: -m.USD, NIO: -m.NIO, totalUsd: -m.totalUsd, totalNio: -m.totalNio };
  }

  secondary(amount: number, currency: Currency): string {
    const fx = this.detail.fxRate;
    const target: Currency | null =
      this.view === 'both' ? (currency === 'USD' ? 'NIO' : 'USD') : this.view === currency ? null : this.view;
    if (!target) return '';
    return `≈ ${this.fmt(target === 'USD' ? amount / fx : amount * fx, target)}`;
  }

  fmt(amount: number, currency: Currency) {
    const symbol = currency === 'NIO' ? 'C$' : '$';
    const sign = amount < 0 ? '-' : '';
    return `${sign}${symbol}${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  dayLabel(day: string | null | undefined) {
    if (!day) return '';
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  /** Hint when this recurring line looks like a loan line of the same plan. */
  duplicateOf(l: PlanLine) {
    return duplicateLoanLine(l, this.lines());
  }

  badge(l: PlanLine) {
    switch (l.source) {
      case 'loan':
        return { label: 'Loans', cls: 'bg-violet-50 text-violet-700' };
      case 'recurring_expense':
        return { label: 'Recurring', cls: 'bg-sky-50 text-sky-700' };
      case 'subscription':
        return { label: 'Subscription', cls: 'bg-cyan-50 text-cyan-700' };
      case 'planned_income':
        return { label: 'Planned income', cls: 'bg-emerald-50 text-emerald-700' };
      case 'savings_plan':
        return { label: 'Savings plan', cls: 'bg-amber-50 text-amber-700' };
      default:
        return { label: l.kind === 'savings' ? 'Savings' : 'Added', cls: 'bg-slate-100 text-slate-600' };
    }
  }

  // ---------------------------------------------------------------- plumbing

  private blank(kind: NewLine['kind']): NewLine {
    return { kind, name: '', amount: null, currency: 'USD', dueDate: '', categoryId: '', accountId: '', toAccountId: '', repeat: false };
  }

  private run(request: Observable<FortnightDetail>, onDone?: () => void, fallback = 'That did not work.') {
    this.busy = true;
    this.error = '';
    request.subscribe({
      next: (detail) => {
        this.busy = false;
        this.detailChange.emit(detail);
        onDone?.();
      },
      error: (err) => {
        this.busy = false;
        const message = (err as { error?: { message?: string | string[] } })?.error?.message;
        this.error = Array.isArray(message) ? message.join('. ') : typeof message === 'string' && message.trim() ? message : fallback;
      },
    });
  }
}
