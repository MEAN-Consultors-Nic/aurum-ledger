import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { AccountsApiService } from '../../core/services/accounts-api.service';
import { CategoriesApiService } from '../../core/services/categories-api.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { SettingsApiService } from '../../core/services/settings-api.service';
import { LoansApiService } from '../../core/services/loans-api.service';
import { RecurringExpensesApiService } from '../../core/services/recurring-expenses-api.service';
import {
  DEBT_TYPE_LABELS,
  DebtType,
  LoanItem,
  LoanKind,
  LoanPayload,
  LoanPaymentOccurrence,
  LoanSchedule,
  LoanScheduleRow,
  LoanScheduleType,
} from '../../core/models/loan.model';
import { AccountItem } from '../../core/models/account.model';
import { CategoryItem } from '../../core/models/category.model';
import { ActionMenuComponent, ActionMenuItem } from '../../shared/action-menu/action-menu.component';

type Multi = { USD: number; NIO: number };
type PayFilter = 'all' | 'pending' | 'paid' | 'skipped';
const zero = (): Multi => ({ USD: 0, NIO: 0 });
const SHARE_COLORS = ['bg-rose-300', 'bg-amber-300', 'bg-violet-300', 'bg-sky-300', 'bg-lime-300', 'bg-slate-400'];

@Component({
  selector: 'app-loans',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, ActionMenuComponent],
  template: `
    <div class="space-y-6">
      <!-- HEADER -->
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-2xl font-semibold tracking-tight text-slate-900">Loans</div>
          <div class="mt-1 text-sm text-slate-600">What you owe, what's due this month and when each debt ends.</div>
        </div>
        <div class="flex items-center gap-2">
          <div class="inline-flex items-center rounded-lg border border-slate-200 bg-white">
            <button type="button" (click)="shiftMonth(-1)" class="px-3.5 py-2 text-lg leading-none text-slate-600 hover:text-slate-900" aria-label="Previous month">‹</button>
            <div class="min-w-[8.5rem] px-1 text-center text-sm font-semibold text-slate-900">{{ monthLabel() }}</div>
            <button type="button" (click)="shiftMonth(1)" class="px-3.5 py-2 text-lg leading-none text-slate-600 hover:text-slate-900" aria-label="Next month">›</button>
          </div>
          <button
            *ngIf="selectedMonth !== currentMonth"
            type="button"
            (click)="goToMonth(currentMonth)"
            class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            This month
          </button>
        </div>
      </header>

      <div
        *ngIf="actionError"
        class="flex items-start justify-between gap-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
      >
        <span>{{ actionError }}</span>
        <button type="button" class="text-red-400 hover:text-red-600" (click)="actionError = ''">X</button>
      </div>

      <!-- COMMAND CENTER -->
      <section class="relative overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-6">
        <div class="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-rose-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute -bottom-28 left-1/4 h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:28px_28px]"></div>

        <div class="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-rose-100">
              <span class="h-1.5 w-1.5 rounded-full bg-rose-400"></span>
              Total debt
            </div>
            <div class="mt-2 text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl">≈ {{ money(usd(debt().total), 'USD') }}</div>
            <div class="mt-1 text-sm text-slate-300">
              {{ multi(debt().total) }} · {{ debt().count }} open debt{{ debt().count === 1 ? '' : 's' }}
              <span *ngIf="debt().paused" class="text-slate-400">({{ debt().paused }} paused)</span>
            </div>
          </div>
          <button
            type="button"
            (click)="openCreate()"
            class="rounded-lg bg-white px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-900 hover:bg-rose-50"
          >
            + Add loan
          </button>
        </div>

        <div class="relative mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Due in {{ monthShort() }}</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ multi(month().due) }}</div>
            <div class="text-xs text-slate-300">{{ month().count }} payment{{ month().count === 1 ? '' : 's' }} · ≈ {{ money(usd(month().due), 'USD') }}</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Paid</div>
            <div class="mt-1 text-lg font-semibold tabular-nums text-emerald-300">{{ multi(month().paid) }}</div>
            <div class="text-xs text-slate-300">{{ month().paidCount }} of {{ month().count }} payments</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Still to pay</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ multi(month().pending) }}</div>
            <div class="text-xs text-slate-300">
              {{ month().pendingCount }} payment{{ month().pendingCount === 1 ? '' : 's' }}{{ month().next ? ' · next ' + formatShortDate(month().next!) : '' }}
            </div>
          </div>
          <div
            class="rounded-xl border p-3"
            [ngClass]="month().lateCount ? 'border-rose-400/40 bg-rose-500/10' : 'border-white/10 bg-white/[0.04]'"
          >
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em]" [ngClass]="month().lateCount ? 'text-rose-200' : 'text-slate-300'">Late</div>
            <div class="mt-1 text-lg font-semibold tabular-nums" [ngClass]="month().lateCount ? 'text-rose-200' : 'text-white'">
              {{ month().lateCount ? multi(month().late) : 'Nothing late' }}
            </div>
            <div class="text-xs" [ngClass]="month().lateCount ? 'text-rose-200/80' : 'text-slate-300'">
              {{ !month().lateCount ? 'All on schedule' : carried.length === month().lateCount ? 'from earlier months' : month().lateCount + ' past the due date' }}
            </div>
          </div>
        </div>

        <!-- month progress (by amount) -->
        <div class="relative mt-5">
          <div class="flex items-center justify-between text-xs text-slate-300">
            <span>{{ monthLabel() }} payments</span>
            <span class="font-semibold text-white">{{ month().pct }}% paid</span>
          </div>
          <div class="mt-1.5 flex h-2.5 w-full overflow-hidden rounded-full bg-white/15 ring-1 ring-inset ring-white/10" role="img" [attr.aria-label]="month().pct + '% of this month paid'">
            <div class="h-full bg-emerald-400" [style.width.%]="month().bar.paid"></div>
            <div class="h-full bg-rose-400" [style.width.%]="month().bar.late"></div>
          </div>
        </div>

        <!-- who you owe -->
        <div *ngIf="debt().share.length > 0" class="relative mt-5 border-t border-white/10 pt-4">
          <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Who you owe</div>
          <div class="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-white/10">
            <div *ngFor="let s of debt().share" class="h-full" [ngClass]="s.color" [style.width.%]="s.pct" [title]="s.name + ' ' + s.pct.toFixed(0) + '%'"></div>
          </div>
          <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
            <span *ngFor="let s of debt().share" class="inline-flex items-center gap-1.5">
              <span class="h-2 w-2 rounded-full" [ngClass]="s.color"></span>{{ s.name }} <span class="font-semibold text-white">{{ s.pct | number: '1.0-0' }}%</span>
            </span>
          </div>
        </div>
      </section>

      <!-- SCHEDULE -->
      <section class="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <div class="text-sm font-semibold text-slate-900">Payments this month</div>
            <div class="text-xs text-slate-600">Mark each one as paid when you pay it, or skip it if it won't happen this month.</div>
          </div>
          <div class="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold" role="group" aria-label="Filter payments">
            <button
              *ngFor="let f of payFilters"
              type="button"
              (click)="payFilter = f.key"
              [attr.aria-pressed]="payFilter === f.key"
              class="rounded-md px-2.5 py-2"
              [ngClass]="payFilter === f.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
            >
              {{ f.label }} <span class="opacity-75">{{ payFilterCount(f.key) }}</span>
            </button>
          </div>
        </div>

        <ng-container *ngFor="let half of halves()">
          <div *ngIf="half.earlier" class="border-b border-rose-100 bg-rose-50 px-5 py-3 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-semibold text-rose-900">
                {{ half.count }} unpaid payment{{ half.count === 1 ? '' : 's' }} from earlier months · {{ multi(half.total) }}
              </span>
              <button
                type="button"
                (click)="showCarried = !showCarried"
                [attr.aria-expanded]="showCarried"
                class="rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-semibold text-rose-800 hover:bg-rose-100"
              >
                {{ showCarried ? 'Hide' : 'Review' }}
              </button>
            </div>
            <div class="mt-1 text-rose-800">
              Mark paid only what isn't recorded yet. Already lowered the balance another way? Skip it so it isn't counted twice.
            </div>
          </div>
          <div *ngIf="!half.earlier" class="flex items-center justify-between gap-3 bg-slate-50 px-5 py-2 text-xs">
            <span class="font-semibold uppercase tracking-wide text-slate-600">{{ half.label }}</span>
            <span class="tabular-nums text-slate-600">
              <span class="font-semibold" [ngClass]="hasAny(half.paid) ? 'text-emerald-700' : 'text-slate-500'">{{ multi(half.paid) }} paid</span>
              · {{ multi(half.total) }} total
            </span>
          </div>
          <ul class="divide-y divide-slate-100">
            <li
              *ngFor="let o of half.items; trackBy: trackOcc"
              class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5"
              [ngClass]="{ 'bg-rose-50/50': payState(o) === 'late' }"
            >
              <div class="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl text-center leading-none" [ngClass]="payTile(o)">
                <span class="text-[10px] font-semibold uppercase">{{ isCarried(o) ? monthOf(o.date) : weekday(o.date) }}</span>
                <span class="mt-0.5 text-base font-bold">{{ dayNum(o.date) }}</span>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="break-words font-medium" [ngClass]="o.status === 'omitted' ? 'text-slate-400 line-through' : 'text-slate-900'">{{ resolveLoanName(o) }}</span>
                  <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" [ngClass]="payPill(o).cls">{{ payPill(o).label }}</span>
                </div>
                <div class="break-words text-xs text-slate-500">
                  {{ o.status === 'confirmed' ? 'Paid from' : 'From' }} {{ resolveAccountName(o) }}<span *ngIf="crossNote(o) as c"> · {{ c }}</span>
                </div>
                <div *ngIf="overBalance(o) as ob" class="mt-0.5 text-xs font-medium text-amber-700">Only {{ ob }} left on this debt</div>
              </div>

              <div class="ml-auto shrink-0 text-right sm:w-32">
                <div
                  class="font-semibold tabular-nums"
                  [ngClass]="o.status === 'confirmed' ? 'text-emerald-700' : o.status === 'omitted' ? 'text-slate-400 line-through' : 'text-slate-900'"
                >
                  {{ money(o.status === 'confirmed' ? (o.paidAmount ?? o.amount) : o.amount, o.currency) }}
                </div>
                <div *ngIf="o.status === 'confirmed' && o.interestPaid > 0" class="text-xs tabular-nums text-slate-500">
                  {{ money(o.interestPaid, o.currency) }} interest
                </div>
              </div>

              <div *ngIf="o.status === 'confirmed'" class="hidden sm:block sm:w-48 sm:shrink-0" aria-hidden="true"></div>
              <div *ngIf="o.status !== 'confirmed'" class="flex w-full justify-end gap-2 sm:w-48 sm:shrink-0">
                <ng-container *ngIf="o.status === 'planned'">
                  <button
                    type="button"
                    (click)="confirm(o)"
                    [disabled]="isWorking"
                    class="flex-1 rounded-lg px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50 sm:flex-none sm:py-2"
                    [ngClass]="payState(o) === 'late' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-slate-900 hover:bg-slate-800'"
                  >
                    Mark paid
                  </button>
                  <button
                    type="button"
                    (click)="omit(o)"
                    [disabled]="isWorking"
                    class="whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 sm:py-2"
                    title="Skip this payment this month (you can restore it)"
                  >
                    Skip
                  </button>
                </ng-container>
                <button
                  *ngIf="o.status === 'omitted'"
                  type="button"
                  (click)="reactivate(o)"
                  [disabled]="isWorking"
                  class="rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:py-2"
                >
                  Restore
                </button>
              </div>
            </li>
          </ul>
        </ng-container>

        <div *ngIf="occurrences.length > 0 && halves().length === 0" class="px-5 py-8 text-center text-sm text-slate-500">
          Nothing here with this filter.
        </div>
        <div *ngIf="occurrences.length === 0" class="px-5 py-10 text-center text-sm text-slate-500">
          No scheduled payments in {{ monthLabel() }}.
        </div>
      </section>

      <!-- DEBTS -->
      <section class="space-y-3">
        <div class="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-3" data-testid="debt-filters">
          <div>
            <div class="text-sm font-semibold text-slate-900">Your debts</div>
            <div class="text-xs text-slate-600" data-testid="tab-totals">
              Owed in this view: <span class="font-semibold text-slate-900">{{ multi(tabOwedMulti()) }}</span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <div *ngIf="showTypeChips()" class="inline-flex flex-wrap gap-1.5" data-testid="debt-type-chips">
              <button
                *ngFor="let t of debtTabs()"
                type="button"
                (click)="debtFilter = t.key"
                [class.hidden]="t.key !== 'all' && t.count === 0"
                class="rounded-full border px-3 py-1.5 text-xs font-semibold transition"
                [ngClass]="debtFilter === t.key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'"
              >
                {{ t.label }} · {{ t.count }}
              </button>
            </div>
            <div class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" data-testid="status-chips">
              <button
                *ngFor="let f of statusTabs"
                type="button"
                (click)="statusFilter = f.key"
                [attr.aria-pressed]="statusFilter === f.key"
                class="rounded-md px-3 py-1.5 text-xs font-semibold transition"
                [ngClass]="statusFilter === f.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
              >
                {{ f.label }}
              </button>
            </div>
          </div>
        </div>

        <div *ngIf="loans.length === 0" class="rounded-2xl border border-dashed border-slate-300 px-5 py-10 text-center text-sm text-slate-500">
          No loans yet. Add one to start tracking payments.
        </div>
        <div *ngIf="loans.length > 0 && visibleLoans().length === 0" class="rounded-2xl border border-dashed border-slate-300 px-5 py-10 text-center text-sm text-slate-500">
          Nothing in this view.
        </div>

        <div class="grid gap-4 md:grid-cols-2">
          <article
            *ngFor="let s of visibleLoans(); trackBy: trackLoan"
            class="relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            [ngClass]="{ 'opacity-70': !s.isActive && s.status === 'active' }"
            [attr.data-loan]="s.name"
          >
            <div class="absolute inset-x-0 top-0 h-1" [ngClass]="s.status === 'settled' ? 'bg-emerald-500' : s.kind === 'interest_bearing' ? 'bg-gradient-to-r from-amber-400 to-rose-500' : 'bg-gradient-to-r from-sky-400 to-indigo-500'"></div>

            <div class="flex items-start gap-3">
              <div class="min-w-0 flex-1">
                <div class="break-words font-semibold text-slate-900">{{ s.name }}</div>
                <div class="mt-1 flex flex-wrap items-center gap-1.5">
                  <span *ngIf="s.debtType && s.debtType !== 'other'" class="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700" data-testid="debt-badge">
                    {{ debtTypeLabel(s.debtType) }}
                  </span>
                  <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" [ngClass]="s.kind === 'interest_bearing' ? 'bg-amber-50 text-amber-800' : 'bg-sky-50 text-sky-700'">
                    {{ s.kind === 'interest_bearing' ? s.interestRatePercent + '% ' + periodWord(s) + ' interest' : 'Fixed payments' }}
                  </span>
                  <span *ngIf="s.status === 'settled'" class="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">Paid off</span>
                  <span *ngIf="s.status === 'active' && !s.isActive" class="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">Paused</span>
                </div>
              </div>
              <app-action-menu [items]="sourceActions(s)" />
            </div>

            <div class="mt-3 flex items-end justify-between gap-3">
              <div>
                <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Still owed</div>
                <div class="text-2xl font-semibold tabular-nums text-slate-900">{{ money(s.currentBalance, s.currency) }}</div>
                <div class="min-h-[1rem] text-xs tabular-nums text-slate-500">
                  <ng-container *ngIf="s.currency === 'NIO' && s.currentBalance > 0">≈ {{ money(s.currentBalance / fxRate, 'USD') }}</ng-container>
                </div>
              </div>
              <div class="text-right">
                <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{{ s.kind === 'interest_bearing' ? 'Interest per period' : 'Each payment' }}</div>
                <div class="font-semibold tabular-nums text-slate-900">
                  {{ money(s.kind === 'interest_bearing' ? s.nextInterestDue : s.installmentAmount, s.currency) }}
                </div>
                <div class="text-xs text-slate-500">{{ scheduleText(s) }}</div>
              </div>
            </div>

            <button
              *ngIf="s.settledButOwed"
              type="button"
              (click)="openAdjust(s)"
              class="mt-3 inline-flex max-w-full items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-left text-xs font-semibold text-amber-900 hover:bg-amber-100"
              data-testid="settled-owed-badge"
            >
              ⚠ Settled but {{ money(s.currentBalance, s.currency) }} owed — adjust balance
            </button>

            <!-- progress -->
            <div class="mb-4 mt-4">
              <div class="flex items-center justify-between text-xs">
                <span class="text-slate-600">
                  <ng-container *ngIf="!paidOff(s).above">{{ money(paidOff(s).paid, s.currency) }} of {{ money(s.principal, s.currency) }} paid off</ng-container>
                  <ng-container *ngIf="paidOff(s).above"><span class="font-medium text-amber-700">Owes more than the original {{ money(s.principal, s.currency) }}</span></ng-container>
                </span>
                <span class="font-semibold tabular-nums text-slate-900">{{ paidOff(s).pct }}%</span>
              </div>
              <div class="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div class="h-full rounded-full" [ngClass]="s.status === 'settled' ? 'bg-emerald-500' : 'bg-gradient-to-r from-emerald-500 to-teal-400'" [style.width.%]="paidOff(s).pct"></div>
              </div>
              <div class="mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs text-slate-500">
                <span>
                  <ng-container *ngIf="s.remainingInstallments">{{ s.remainingInstallments }} payment{{ s.remainingInstallments === 1 ? '' : 's' }} left</ng-container>
                  <ng-container *ngIf="eta(s) as e"> · done ≈ {{ e }}</ng-container>
                  <ng-container *ngIf="s.kind === 'interest_bearing' && s.status === 'active' && s.currentBalance > 0">No fixed end — pay capital to finish</ng-container>
                  <ng-container *ngIf="s.status === 'settled' && s.payoffAmount">
                    Paid off {{ s.settledAt ? 'on ' + formatShortDate(s.settledAt) : '' }} with {{ money(s.payoffAmount, s.currency) }}
                    <span *ngIf="s.payoffWrittenOff">· {{ money(s.payoffWrittenOff, s.currency) }} forgiven</span>
                  </ng-container>
                </span>
                <span *ngIf="s.interestPaidTotal > 0">{{ money(s.interestPaidTotal, s.currency) }} paid in interest</span>
              </div>
            </div>

            <div
              *ngFor="let d of s.duplicateRecurring || []"
              class="mt-3 flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              data-testid="duplicate-note"
            >
              <span>
                Also set up as the recurring expense “{{ d.name }}” ({{ money(d.amount, d.currency) }}). Payments made there don't lower this balance.
              </span>
              <button
                type="button"
                (click)="disableRecurring(s, d)"
                [disabled]="isWorking"
                class="self-start rounded-md border border-amber-400 bg-white px-2 py-1 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                Turn off that recurring expense
              </button>
            </div>

            <div class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
              <span class="min-w-0 text-slate-500">From {{ resolveAccountName(s) }}<ng-container *ngIf="nextFor(s) as n"> · <span [ngClass]="daysOverdue(n) > 0 ? 'font-semibold text-rose-700' : ''">{{ daysOverdue(n) > 0 ? 'late since ' : 'next ' }}{{ formatShortDate(n) }}</span></ng-container></span>
              <div class="flex shrink-0 gap-2">
                <button type="button" (click)="openSchedule(s)" class="rounded-lg px-2.5 py-1.5 font-semibold text-slate-600 hover:bg-slate-50">History</button>
                <button
                  *ngIf="s.status === 'active' && s.currentBalance > 0"
                  type="button"
                  (click)="openAbono(s)"
                  class="rounded-lg border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Extra payment
                </button>
              </div>
            </div>
          </article>
          <button
            type="button"
            (click)="openCreate()"
            class="flex min-h-[4rem] items-center justify-center rounded-2xl border border-dashed border-slate-300 text-sm font-semibold text-slate-600 hover:border-slate-400 hover:text-slate-800 md:col-span-2"
          >
            + Add loan
          </button>
        </div>
      </section>
    </div>

    <!-- NEW / EDIT LOAN — WIZARD -->
    <div
      *ngIf="isModalOpen"
      class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-8"
    >
      <div class="w-full max-w-2xl rounded-2xl bg-white shadow-xl">
        <!-- header -->
        <div class="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <div class="text-lg font-semibold text-slate-900">
              {{ editing ? 'Edit debt' : 'New debt' }}
            </div>
            <div class="text-sm text-slate-500">{{ stepSubtitle }}</div>
          </div>
          <button class="text-slate-400 transition hover:text-slate-600" (click)="closeModal()">✕</button>
        </div>

        <!-- stepper -->
        <div class="flex items-center gap-2 border-b border-slate-100 px-6 py-4">
          <ng-container *ngFor="let label of stepLabels; let i = index">
            <button
              type="button"
              (click)="goToStep(i + 1)"
              class="flex items-center gap-2 rounded-lg px-2 py-1 transition"
              [ngClass]="i + 1 <= step ? 'text-slate-900' : 'text-slate-400'"
            >
              <span
                class="inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold"
                [ngClass]="i + 1 < step
                  ? 'bg-emerald-500 text-white'
                  : i + 1 === step
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-400'"
              >
                {{ i + 1 < step ? '✓' : i + 1 }}
              </span>
              <span class="hidden text-xs font-semibold uppercase tracking-wide sm:block">{{ label }}</span>
            </button>
            <div *ngIf="i < stepLabels.length - 1" class="h-px flex-1"
                 [ngClass]="i + 1 < step ? 'bg-emerald-300' : 'bg-slate-200'"></div>
          </ng-container>
        </div>

        <form [formGroup]="form" (ngSubmit)="save()" class="px-6 py-6">
          <!-- ======================= STEP 1 ======================= -->
          <div *ngIf="step === 1" class="space-y-6">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                What kind of debt is it?
              </label>
              <div class="mt-2 grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  (click)="setKind('fixed_installment')"
                  class="rounded-xl border-2 p-4 text-left transition"
                  [ngClass]="form.value.kind === 'fixed_installment'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300'"
                >
                  <div class="text-sm font-semibold text-slate-900">Fixed instalment</div>
                  <div class="mt-1 text-xs leading-relaxed text-slate-500">
                    Commercial credit. The same amount every period, no interest, and it ends on a known date.
                  </div>
                </button>
                <button
                  type="button"
                  (click)="setKind('interest_bearing')"
                  class="rounded-xl border-2 p-4 text-left transition"
                  [ngClass]="form.value.kind === 'interest_bearing'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300'"
                >
                  <div class="text-sm font-semibold text-slate-900">Interest on the balance</div>
                  <div class="mt-1 text-xs leading-relaxed text-slate-500">
                    A rate per period on what you still owe. You pay what you decide; interest first, the rest cuts capital.
                  </div>
                </button>
              </div>
            </div>

            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Type of debt</label>
              <select
                formControlName="debtType"
                data-testid="debt-type-select"
                class="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-slate-900"
              >
                <option value="store_credit">Store credit (appliances, furniture…)</option>
                <option value="personal_loan">Personal loan (a person)</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Name</label>
              <input
                formControlName="name"
                placeholder="Credito Cama + TV"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900"
              />
            </div>

            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Currency of the debt
              </label>
              <div class="mt-2 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  (click)="setCurrency('USD')"
                  class="rounded-md px-5 py-1.5 text-sm font-semibold transition"
                  [ngClass]="form.value.currency === 'USD' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'"
                >
                  USD
                </button>
                <button
                  type="button"
                  (click)="setCurrency('NIO')"
                  class="rounded-md px-5 py-1.5 text-sm font-semibold transition"
                  [ngClass]="form.value.currency === 'NIO' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'"
                >
                  NIO (C$)
                </button>
              </div>
              <div class="mt-2 text-[11px] text-slate-500">
                What the debt is denominated in. You choose which account pays it in the next step — it can be in
                the other currency.
              </div>
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <div>
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {{ form.value.kind === 'interest_bearing' ? 'Amount borrowed' : 'Total of the credit' }}
                </label>
                <div class="relative mt-2">
                  <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                    {{ symbol(form.value.currency) }}
                  </span>
                  <input
                    formControlName="principal"
                    type="number"
                    step="0.01"
                    [readonly]="isLocked"
                    class="w-full rounded-lg border py-2.5 pl-9 pr-3 text-sm outline-none transition"
                    [ngClass]="isLocked
                      ? 'border-slate-200 bg-slate-50 text-slate-500'
                      : 'border-slate-200 focus:border-slate-900'"
                  />
                </div>
                <div *ngIf="isLocked" class="mt-1 text-[11px] text-slate-500">
                  Kept as recorded — {{ lockReason }}
                </div>
              </div>

              <div *ngIf="isLocked" class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600">
                Still owed: <span class="font-semibold text-slate-900">{{ money(editing!.currentBalance, editing!.currency) }}</span>.
                To match a statement, use
                <button type="button" class="font-semibold text-sky-700 underline" (click)="adjustFromEdit()">Adjust balance</button>
                — the original amount stays as history.
              </div>

              <div *ngIf="form.value.kind === 'fixed_installment'">
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Amount per payment
                </label>
                <div class="relative mt-2">
                  <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                    {{ symbol(form.value.currency) }}
                  </span>
                  <input
                    formControlName="installmentAmount"
                    type="number"
                    step="0.01"
                    class="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-slate-900"
                  />
                </div>
              </div>

              <div *ngIf="form.value.kind === 'interest_bearing'">
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Rate per period
                </label>
                <div class="relative mt-2">
                  <input
                    formControlName="interestRatePercent"
                    type="number"
                    step="0.01"
                    class="w-full rounded-lg border border-slate-200 py-2.5 pl-3 pr-9 text-sm outline-none transition focus:border-slate-900"
                  />
                  <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                </div>
              </div>
            </div>

            <div
              *ngIf="form.value.kind === 'interest_bearing'"
              class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[11px] leading-relaxed text-amber-900"
            >
              {{ interestPreview }}
            </div>

            <div *ngIf="form.value.kind === 'fixed_installment'">
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Number of payments <span class="text-slate-400">(optional)</span>
              </label>
              <input
                formControlName="totalInstallments"
                type="number"
                min="1"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900 sm:w-40"
              />
              <div class="mt-1 text-[11px] text-slate-500">
                Leave it empty and it runs until the balance reaches zero.
              </div>
            </div>
          </div>

          <!-- ======================= STEP 2 ======================= -->
          <div *ngIf="step === 2" class="space-y-6">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">How often?</label>
              <div class="mt-2 grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  (click)="setScheduleType('monthly_days')"
                  class="rounded-xl border-2 p-4 text-left transition"
                  [ngClass]="form.value.scheduleType === 'monthly_days'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300'"
                >
                  <div class="text-sm font-semibold text-slate-900">Days of the month</div>
                  <div class="mt-1 text-xs text-slate-500">The 15th and the 30th, or just the 1st.</div>
                </button>
                <button
                  type="button"
                  (click)="setScheduleType('interval_days')"
                  class="rounded-xl border-2 p-4 text-left transition"
                  [ngClass]="form.value.scheduleType === 'interval_days'
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-300'"
                >
                  <div class="text-sm font-semibold text-slate-900">Every N days</div>
                  <div class="mt-1 text-xs text-slate-500">Weekly, fortnightly, or any interval you set.</div>
                </button>
              </div>
            </div>

            <div *ngIf="form.value.scheduleType === 'monthly_days'">
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Which days</label>
              <input
                formControlName="daysOfMonth"
                placeholder="15, 30"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900 sm:w-48"
              />
              <div class="mt-2 flex flex-wrap gap-2">
                <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50" (click)="setDays('1')">1st</button>
                <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50" (click)="setDays('15')">15th</button>
                <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50" (click)="setDays('15, 30')">15th and 30th</button>
              </div>
              <div class="mt-2 text-[11px] text-slate-500">Day 30 lands on the last day of shorter months.</div>
            </div>

            <div *ngIf="form.value.scheduleType === 'interval_days'" class="space-y-4">
              <div>
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Every how many days</label>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    formControlName="intervalDays"
                    type="number"
                    min="1"
                    class="w-24 rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900"
                  />
                  <span class="text-sm text-slate-500">days</span>
                  <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50" (click)="setInterval(7)">Weekly</button>
                  <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50" (click)="setInterval(14)">Fortnightly</button>
                  <button type="button" class="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50" (click)="setInterval(30)">Every 30 days</button>
                </div>
              </div>
              <div>
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">First payment</label>
                <input
                  formControlName="startDate"
                  type="date"
                  class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900 sm:w-56"
                />
                <div class="mt-1 text-[11px] text-slate-500">Every later payment counts from this date.</div>
              </div>
            </div>

            <div class="rounded-lg bg-slate-50 px-4 py-3 text-[11px] text-slate-600">{{ cadenceSummary }}</div>
          </div>

          <!-- ======================= STEP 3 ======================= -->
          <div *ngIf="step === 3" class="space-y-6">
            <div class="grid gap-4 sm:grid-cols-2">
              <div>
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Paid from</label>
                <select
                  formControlName="accountId"
                  class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900"
                >
                  <option value="">Select account</option>
                  <option *ngFor="let account of accounts" [value]="account._id">
                    {{ account.name }} ({{ account.currency }})
                  </option>
                </select>
              </div>
              <div>
                <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Category</label>
                <select
                  formControlName="categoryId"
                  class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900"
                >
                  <option value="">Select category</option>
                  <option *ngFor="let category of categories" [value]="category._id">{{ category.name }}</option>
                </select>
              </div>
            </div>

            <div
              *ngIf="isCrossCurrency"
              class="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900"
            >
              {{ conversionHint }}
            </div>

            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Notes</label>
              <textarea
                formControlName="notes"
                rows="2"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-slate-900"
              ></textarea>
            </div>

            <label class="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" formControlName="isActive" class="rounded" />
              Active
            </label>

            <!-- review -->
            <div class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">
              <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Review</div>
              <dl class="mt-3 space-y-2 text-sm">
                <div class="flex justify-between gap-4">
                  <dt class="text-slate-500">Debt</dt>
                  <dd class="text-right font-medium text-slate-900">{{ reviewDebt }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-slate-500">Payments</dt>
                  <dd class="text-right font-medium text-slate-900">{{ reviewPayments }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-slate-500">Charged to</dt>
                  <dd class="text-right font-medium text-slate-900">{{ reviewAccount }}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div *ngIf="error" class="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</div>

          <!-- footer -->
          <div class="mt-6 flex items-center justify-between border-t border-slate-100 pt-5">
            <button
              type="button"
              class="text-sm font-medium text-slate-500 transition hover:text-slate-700"
              (click)="step === 1 ? closeModal() : back()"
            >
              {{ step === 1 ? 'Cancel' : 'Back' }}
            </button>

            <div class="flex items-center gap-3">
              <span class="text-[11px] text-slate-400">Step {{ step }} of {{ stepLabels.length }}</span>
              <button
                *ngIf="step < stepLabels.length"
                type="button"
                (click)="next()"
                [disabled]="!canContinue()"
                class="rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white transition hover:bg-slate-800 disabled:opacity-40"
              >
                Continue
              </button>
              <button
                *ngIf="step === stepLabels.length"
                type="submit"
                [disabled]="!canContinue() || isSaving"
                class="rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-white transition hover:bg-slate-800 disabled:opacity-40"
              >
                {{ isSaving ? 'Saving...' : editing ? 'Save changes' : 'Create debt' }}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>


    <!-- PAYMENT MODAL -->
    <div
      *ngIf="payment"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">Record payment</div>
          <button class="text-slate-400" (click)="payment = null">X</button>
        </div>

        <div class="mt-1 text-sm text-slate-500">
          {{ resolveLoanName(payment.occurrence) }} · due {{ formatShortDate(payment.occurrence.date) }}
        </div>

        <div *ngIf="payment.loan?.kind === 'interest_bearing'" class="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm">
          <div class="flex justify-between">
            <span class="text-slate-500">Balance owed</span>
            <span class="font-semibold text-slate-900">
              {{ formatMoney(payment.loan!.currentBalance, payment.occurrence.currency) }}
            </span>
          </div>
          <div class="mt-1 flex justify-between">
            <span class="text-slate-500">
              Interest this period ({{ payment.loan!.interestRatePercent }}%)
            </span>
            <span class="font-semibold text-slate-900">
              {{ formatMoney(payment.loan!.nextInterestDue, payment.occurrence.currency) }}
            </span>
          </div>
        </div>

        <div class="mt-4">
          <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Amount paid</label>
          <input
            type="number"
            step="0.01"
            [(ngModel)]="payment.amount"
            class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
        </div>

        <div
          *ngIf="payment.loan?.crossCurrency"
          class="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900"
        >
          Debt in {{ payment.occurrence.currency }}, paid from a {{ payment.loan!.accountCurrency }} account.
          {{ symbol(payment.occurrence.currency) }}{{ (payment.amount || 0).toFixed(2) }} leaves the account as
          {{ symbol(payment.loan!.accountCurrency) }}{{ accountChargeForPayment().toFixed(2) }}
          at the global rate of {{ payment.loan!.exchangeRate }}.
        </div>

        <div class="mt-3 rounded-lg border border-slate-200 px-4 py-3 text-sm">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">This payment</div>
          <div class="mt-2 flex justify-between">
            <span class="text-slate-500">Interest</span>
            <span class="text-slate-900">{{ formatMoney(paymentSplit().interest, payment.occurrence.currency) }}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-500">Capital</span>
            <span class="text-slate-900">{{ formatMoney(paymentSplit().principal, payment.occurrence.currency) }}</span>
          </div>
          <div *ngIf="paymentSplit().capitalized > 0" class="flex justify-between text-amber-700">
            <span>Unpaid interest added to the balance</span>
            <span>{{ formatMoney(paymentSplit().capitalized, payment.occurrence.currency) }}</span>
          </div>
          <div class="mt-2 flex justify-between border-t border-slate-100 pt-2 font-semibold">
            <span class="text-slate-500">Balance after</span>
            <span class="text-slate-900">{{ formatMoney(paymentSplit().balanceAfter, payment.occurrence.currency) }}</span>
          </div>
        </div>

        <div *ngIf="paymentSplit().capitalized > 0" class="mt-2 text-[11px] text-amber-700">
          This is less than the interest for the period, so the shortfall is added to the capital and will
          itself earn interest.
        </div>

        <div *ngIf="actionError" class="mt-3 text-sm text-red-600">{{ actionError }}</div>

        <div class="mt-5 flex justify-end gap-3">
          <button type="button" class="text-sm text-slate-500" (click)="payment = null">Cancel</button>
          <button
            type="button"
            (click)="submitPayment()"
            [disabled]="isWorking || !payment.amount"
            class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white disabled:opacity-50"
          >
            {{ isWorking ? 'Saving...' : 'Record payment' }}
          </button>
        </div>
      </div>
    </div>

    <!-- PAYOFF MODAL -->
    <div
      *ngIf="payoff"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4 py-8"
    >
      <div class="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">Pay off loan</div>
          <button class="text-slate-400" (click)="payoff = null">X</button>
        </div>
        <div class="mt-1 text-sm text-slate-500">
          {{ payoff.loan.name }} · records the final payment and marks the loan as settled.
        </div>

        <div class="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm">
          <div class="flex justify-between">
            <span class="text-slate-500">Balance owed</span>
            <span class="font-semibold text-slate-900">{{ formatMoney(payoff.loan.currentBalance, payoff.loan.currency) }}</span>
          </div>
          <div *ngIf="payoff.loan.kind === 'interest_bearing'" class="mt-1 flex justify-between">
            <span class="text-slate-500">Interest this period ({{ payoff.loan.interestRatePercent }}%)</span>
            <span class="font-semibold text-slate-900">{{ formatMoney(payoff.loan.nextInterestDue, payoff.loan.currency) }}</span>
          </div>
          <div class="mt-2 flex justify-between border-t border-slate-200 pt-2">
            <span class="text-slate-500">Total to settle</span>
            <button type="button" class="font-semibold text-sky-700 hover:underline"
              (click)="payoff.amount = payoffTotal(payoff.loan)" title="Use this amount">
              {{ formatMoney(payoffTotal(payoff.loan), payoff.loan.currency) }}
            </button>
          </div>
        </div>

        <div class="mt-4 grid grid-cols-2 gap-3">
          <div class="col-span-2 sm:col-span-1">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Amount paid ({{ symbol(payoff.loan.currency) }})
            </label>
            <input type="number" step="0.01" min="0" [(ngModel)]="payoff.amount"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div class="col-span-2 sm:col-span-1">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Date</label>
            <input type="date" [(ngModel)]="payoff.date"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div class="col-span-2">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Paid from (account / payment method)</label>
            <select [(ngModel)]="payoff.accountId"
              class="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              <option value="" disabled>Choose the account the money came from</option>
              <option *ngFor="let a of accounts" [value]="a._id">
                {{ a.name }} · {{ accountTypeLabel(a.type) }} · {{ a.currency === 'NIO' ? 'C$' : 'USD' }}
              </option>
            </select>
          </div>
          <div class="col-span-2">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Note (optional)</label>
            <input type="text" [(ngModel)]="payoff.note" placeholder="e.g. negotiated discount, receipt #"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
        </div>

        <div *ngIf="payoffCrossCurrency()"
          class="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900">
          Debt in {{ payoff.loan.currency }}, paid from a {{ payoffAccount()?.currency }} account:
          {{ symbol(payoff.loan.currency) }}{{ (payoff.amount || 0).toFixed(2) }} leaves the account as
          {{ symbol(payoffAccount()?.currency) }}{{ payoffAccountCharge().toFixed(2) }} at the global rate of {{ payoff.loan.exchangeRate }}.
        </div>

        <div *ngIf="payoff.amount > 0" class="mt-3 rounded-lg border border-slate-200 px-4 py-3 text-sm">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">This payoff</div>
          <div *ngIf="payoffSplit().interest > 0" class="mt-2 flex justify-between">
            <span class="text-slate-500">Interest{{ payoffSplit().extra > 0 ? ' & charges' : '' }} paid</span>
            <span class="text-slate-900">{{ formatMoney(payoffSplit().interest, payoff.loan.currency) }}</span>
          </div>
          <div class="flex justify-between" [class.mt-2]="payoffSplit().interest === 0">
            <span class="text-slate-500">Capital paid</span>
            <span class="text-slate-900">{{ formatMoney(payoffSplit().principal, payoff.loan.currency) }}</span>
          </div>
          <div *ngIf="payoffSplit().writtenOff > 0" class="flex justify-between text-amber-700">
            <span>Forgiven (not paid)</span>
            <span>{{ formatMoney(payoffSplit().writtenOff, payoff.loan.currency) }}</span>
          </div>
          <div class="mt-2 flex justify-between border-t border-slate-100 pt-2 font-semibold">
            <span class="text-slate-500">Balance after</span>
            <span class="text-slate-900">{{ formatMoney(0, payoff.loan.currency) }}</span>
          </div>
        </div>
        <div *ngIf="payoffSplit().writtenOff > 0" class="mt-2 text-[11px] text-amber-700">
          This is {{ formatMoney(payoffSplit().writtenOff, payoff.loan.currency) }} less than the total to settle.
          The lender accepts it as full payment: the difference is forgiven and the loan closes.
        </div>
        <div *ngIf="payoffSplit().extra > 0" class="mt-2 text-[11px] text-amber-700">
          This is more than what is owed; the difference is recorded as interest and charges.
        </div>

        <div *ngIf="actionError" class="mt-3 text-sm text-red-600">{{ actionError }}</div>

        <div class="mt-5 flex justify-end gap-3">
          <button type="button" class="text-sm text-slate-500" (click)="payoff = null">Cancel</button>
          <button type="button" (click)="submitPayoff()"
            [disabled]="isWorking || !(payoff.amount > 0) || !payoff.accountId"
            class="rounded bg-emerald-700 px-4 py-2 text-xs uppercase tracking-wide text-white disabled:opacity-50">
            {{ isWorking ? 'Saving...' : 'Pay off loan' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ADJUST BALANCE MODAL -->
    <div
      *ngIf="adjust"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 px-4 py-8"
      data-testid="adjust-modal"
    >
      <div class="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">Adjust balance</div>
          <button class="text-slate-400" (click)="adjust = null">X</button>
        </div>
        <div class="mt-1 text-sm text-slate-500">
          {{ adjust.loan.name }} · set what is still owed to the lender's real figure. No money moves.
        </div>

        <div class="mt-4 grid grid-cols-2 gap-3">
          <div class="col-span-2 sm:col-span-1">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
              New balance ({{ symbol(adjust.loan.currency) }})
            </label>
            <input type="number" step="0.01" min="0" [(ngModel)]="adjust.newBalance" data-testid="adjust-balance"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div class="col-span-2 sm:col-span-1">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Statement date</label>
            <input type="date" [(ngModel)]="adjust.date"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div class="col-span-2">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Reason</label>
            <input type="text" maxlength="200" [(ngModel)]="adjust.reason" data-testid="adjust-reason"
              placeholder="e.g. Store statement"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
        </div>

        <div class="mt-3 rounded-lg border border-slate-200 px-4 py-3 text-sm" data-testid="adjust-preview">
          <div class="flex justify-between">
            <span class="text-slate-500">Balance</span>
            <span class="font-semibold text-slate-900">
              {{ money(adjust.loan.currentBalance, adjust.loan.currency) }} →
              {{ money(adjust.newBalance || 0, adjust.loan.currency) }}
            </span>
          </div>
          <div class="mt-1 flex justify-between">
            <span class="text-slate-500">Change</span>
            <span [ngClass]="adjustDelta() < 0 ? 'text-emerald-700' : 'text-rose-700'">
              {{ adjustDelta() > 0 ? '+' : '' }}{{ money(adjustDelta(), adjust.loan.currency) }}
            </span>
          </div>
          <div class="mt-2 text-[11px] text-slate-500">
            The original amount ({{ money(adjust.loan.principal, adjust.loan.currency) }}) never changes.
            {{ adjustOutcome() }}
          </div>
        </div>

        <div *ngIf="actionError" class="mt-3 text-sm text-red-600">{{ actionError }}</div>
        <div class="mt-5 flex justify-end gap-3">
          <button type="button" class="text-sm text-slate-500" (click)="adjust = null">Cancel</button>
          <button type="button" (click)="submitAdjust()" data-testid="adjust-submit"
            [disabled]="isWorking || !adjustValid()"
            class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white disabled:opacity-50">
            {{ isWorking ? 'Saving...' : 'Adjust balance' }}
          </button>
        </div>
      </div>
    </div>

    <!-- RECORD PAYMENT (ABONO) MODAL -->
    <div
      *ngIf="abono"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 px-4 py-8"
      data-testid="abono-modal"
    >
      <div class="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">Record payment</div>
          <button class="text-slate-400" (click)="abono = null">X</button>
        </div>
        <div class="mt-1 text-sm text-slate-500">
          {{ abono.loan.name }} · any amount, from the account you choose.
        </div>

        <div class="mt-4 grid grid-cols-2 gap-3">
          <div class="col-span-2 sm:col-span-1">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Amount ({{ symbol(abono.loan.currency) }})
            </label>
            <input type="number" step="0.01" min="0" [(ngModel)]="abono.amount" data-testid="abono-amount"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div class="col-span-2 sm:col-span-1">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Date</label>
            <input type="date" [(ngModel)]="abono.date" (ngModelChange)="abonoDateChanged()"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div class="col-span-2">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Paid from</label>
            <select [(ngModel)]="abono.accountId" data-testid="abono-account"
              class="mt-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              <option value="" disabled>Choose the account the money came from</option>
              <option *ngFor="let a of accounts" [value]="a._id">
                {{ a.name }} · {{ accountTypeLabel(a.type) }} · {{ a.currency === 'NIO' ? 'C$' : 'USD' }}
              </option>
            </select>
          </div>
          <div class="col-span-2">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Note (optional)</label>
            <input type="text" maxlength="300" [(ngModel)]="abono.note" placeholder="e.g. receipt #"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
        </div>

        <label *ngIf="abono.installment" class="mt-3 flex items-start gap-2 text-sm text-slate-700" data-testid="abono-apply">
          <input type="checkbox" [(ngModel)]="abono.apply" class="mt-1 rounded" />
          <span>
            Count it as the instalment due {{ formatShortDate(abono.installment.date) }}
            <span class="block text-[11px] text-slate-500">
              That instalment is marked paid (the bi-weekly planner shows it as paid) instead of adding a new payment.
            </span>
          </span>
        </label>

        <div
          *ngIf="abonoCrossCurrency()"
          class="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900"
          data-testid="abono-fx"
        >
          {{ money(abono.amount || 0, abono.loan.currency) }} leaves the {{ abonoAccount()?.currency }} account as
          {{ money(abonoAccountCharge(), abonoAccount()!.currency) }} at {{ abonoRate() }} (global rate).
        </div>

        <div class="mt-3 rounded-lg border border-slate-200 px-4 py-3 text-sm" data-testid="abono-preview">
          <div class="flex justify-between">
            <span class="text-slate-500">Balance</span>
            <span class="font-semibold text-slate-900">
              {{ money(abono.loan.currentBalance, abono.loan.currency) }} →
              {{ money(abonoSplit().balanceAfter, abono.loan.currency) }}
            </span>
          </div>
          <div *ngIf="abono.loan.kind === 'interest_bearing'" class="mt-2 border-t border-slate-100 pt-2">
            <div class="flex justify-between">
              <span class="text-slate-500">Interest ({{ abono.loan.interestRatePercent }}%)</span>
              <span class="text-slate-900">{{ money(abonoSplit().interest, abono.loan.currency) }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-500">Capital</span>
              <span class="text-slate-900">{{ money(abonoSplit().principal, abono.loan.currency) }}</span>
            </div>
            <div *ngIf="abonoSplit().capitalized > 0" class="flex justify-between text-amber-700">
              <span>Unpaid interest added to the balance</span>
              <span>{{ money(abonoSplit().capitalized, abono.loan.currency) }}</span>
            </div>
          </div>
        </div>
        <div *ngIf="abonoTooMuch()" class="mt-2 text-[11px] text-rose-700">
          That is more than what is owed ({{ money(abonoMax(), abono.loan.currency) }}). Use "Pay off" to close the debt.
        </div>

        <div *ngIf="actionError" class="mt-3 text-sm text-red-600">{{ actionError }}</div>
        <div class="mt-5 flex justify-end gap-3">
          <button type="button" class="text-sm text-slate-500" (click)="abono = null">Cancel</button>
          <button type="button" (click)="submitAbono()" data-testid="abono-submit"
            [disabled]="isWorking || !(abono.amount > 0) || !abono.accountId || abonoTooMuch()"
            class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white disabled:opacity-50">
            {{ isWorking ? 'Saving...' : 'Record payment' }}
          </button>
        </div>
      </div>
    </div>

    <!-- SCHEDULE MODAL -->
    <div
      *ngIf="schedule"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4 py-8"
    >
      <div class="flex max-h-full w-full max-w-3xl flex-col rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div>
            <div class="text-lg font-semibold">{{ schedule.loan.name }}</div>
            <div class="text-sm text-slate-500">
              {{ formatMoney(schedule.loan.currentBalance, schedule.loan.currency) }} owed ·
              {{ formatMoney(schedule.loan.interestPaidTotal, schedule.loan.currency) }} paid in interest
            </div>
          </div>
          <button class="text-slate-400" (click)="schedule = null">X</button>
        </div>

        <div class="mt-3 flex flex-wrap gap-2" data-testid="history-actions">
          <button type="button" (click)="openAdjust(schedule.loan)"
            class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50">
            Adjust balance
          </button>
          <button *ngIf="schedule.loan.status === 'active' && schedule.loan.currentBalance > 0" type="button"
            (click)="openAbono(schedule.loan)"
            class="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-slate-800">
            Record payment
          </button>
        </div>

        <div *ngIf="actionError && !adjust && !abono" class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{{ actionError }}</div>

        <div *ngIf="(schedule.loan.balanceAdjustments || []).length > 0" class="mt-4" data-testid="adjustments">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Balance adjustments</div>
          <ul class="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
            <li *ngFor="let a of schedule.loan.balanceAdjustments" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                [ngClass]="a.undoneAt ? 'text-slate-400' : ''">
              <div class="min-w-0">
                <div [class.line-through]="a.undoneAt">
                  {{ formatShortDate(a.date) }} · {{ money(a.previousBalance, schedule.loan.currency) }} →
                  {{ money(a.newBalance, schedule.loan.currency) }}
                  <span class="text-[11px]" [ngClass]="a.undoneAt ? '' : a.delta < 0 ? 'text-emerald-700' : 'text-rose-700'">
                    ({{ a.delta > 0 ? '+' : '' }}{{ money(a.delta, schedule.loan.currency) }})
                  </span>
                </div>
                <div class="text-[11px] text-slate-500">{{ a.reason }}<span *ngIf="a.undoneAt"> · undone</span></div>
              </div>
              <button *ngIf="schedule.lastUndoableAdjustmentId === a._id" type="button"
                (click)="undoAdjustment(schedule.loan, a._id)" [disabled]="isWorking" data-testid="undo-adjustment"
                class="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold uppercase text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                Undo
              </button>
            </li>
          </ul>
        </div>

        <div
          *ngIf="schedule.projectionIsSimulation"
          class="mt-4 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3"
        >
          <div class="flex-1 text-[11px] text-amber-900">{{ schedule.projectionNote }}</div>
          <div class="flex items-center gap-2">
            <span class="text-[11px] font-semibold text-amber-900">Simulate</span>
            <input
              type="number"
              step="0.01"
              [(ngModel)]="projectionPayment"
              (ngModelChange)="reloadSchedule()"
              class="w-28 rounded-lg border border-amber-200 px-2 py-1 text-sm"
            />
            <span class="text-[11px] text-amber-900">per period</span>
          </div>
        </div>

        <div class="mt-4 min-h-0 flex-1 overflow-auto">
          <table class="w-full text-sm">
            <thead class="sticky top-0 bg-white text-[10px] uppercase tracking-wide text-slate-400">
              <tr class="border-b border-slate-100">
                <th class="py-2 text-left">#</th>
                <th class="py-2 text-left">Date</th>
                <th class="py-2 text-right">Paid</th>
                <th class="py-2 text-right">Interest</th>
                <th class="py-2 text-right">Capital</th>
                <th class="py-2 text-right">Balance</th>
                <th class="py-2"></th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let row of scheduleRows()" class="border-b border-slate-50"
                  [ngClass]="row.actual ? '' : 'text-slate-400'">
                <td class="py-2">{{ row.sequence }}</td>
                <td class="py-2">
                  {{ formatShortDate(row.date) }}
                  <span *ngIf="row.status === 'omitted'" class="ml-1 text-[10px] font-semibold uppercase text-rose-600">omitted</span>
                  <span *ngIf="row.adhoc" class="ml-1 rounded bg-violet-50 px-1 text-[10px] font-semibold uppercase text-violet-700">extra</span>
                  <span *ngIf="row.payoff" class="ml-1 rounded bg-emerald-50 px-1 text-[10px] font-semibold uppercase text-emerald-700">payoff</span>
                  <span *ngIf="!row.actual" class="ml-1 text-[10px] font-semibold uppercase">projected</span>
                </td>
                <td class="py-2 text-right">{{ row.paid.toFixed(2) }}</td>
                <td class="py-2 text-right">
                  {{ row.interest.toFixed(2) }}
                  <span *ngIf="row.capitalized > 0" class="text-[10px] text-amber-700">
                    (+{{ row.capitalized.toFixed(2) }})
                  </span>
                </td>
                <td class="py-2 text-right">{{ row.principal.toFixed(2) }}</td>
                <td class="py-2 text-right font-medium">{{ row.balanceAfter.toFixed(2) }}</td>
                <td class="py-2 pl-2 text-right">
                  <button *ngIf="row.actual && row.status === 'confirmed' && row.undoable && !row.payoff && row.occurrenceId" type="button"
                    (click)="undoPayment(row)" [disabled]="isWorking" data-testid="undo-payment"
                    class="rounded-md border border-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    Undo
                  </button>
                </td>
              </tr>
            </tbody>
          </table>

          <div *ngIf="scheduleRows().length === 0" class="py-10 text-center text-sm text-slate-500">
            Nothing to show yet.
          </div>

          <div
            *ngIf="schedule.projection.length === 0 && schedule.projectionIsSimulation && projectionPayment > 0"
            class="mt-3 rounded-lg bg-rose-50 px-4 py-3 text-[11px] text-rose-800"
          >
            Paying {{ projectionPayment }} per period does not even cover the interest, so the balance would
            never go down.
          </div>
        </div>
      </div>
    </div>
  `,
})
export class LoansComponent implements OnInit {
  loans: LoanItem[] = [];
  occurrences: LoanPaymentOccurrence[] = [];
  accounts: AccountItem[] = [];
  categories: CategoryItem[] = [];
  isModalOpen = false;
  isSaving = false;
  isWorking = false;
  error = '';
  actionError = '';
  payment: { occurrence: LoanPaymentOccurrence; loan: LoanItem | null; amount: number } | null = null;
  payoff: { loan: LoanItem; amount: number; accountId: string; date: string; note: string } | null = null;
  schedule: LoanSchedule | null = null;
  adjust: { loan: LoanItem; newBalance: number; reason: string; date: string } | null = null;
  abono: {
    loan: LoanItem;
    amount: number;
    accountId: string;
    date: string;
    note: string;
    apply: boolean;
    /** The planned instalment due in the same fortnight as `date`, if any. */
    installment: LoanPaymentOccurrence | null;
    key: string;
  } | null = null;
  debtFilter: 'all' | DebtType = 'all';
  statusFilter: 'active' | 'settled' | 'all' = 'active';
  readonly statusTabs: Array<{ key: 'active' | 'settled' | 'all'; label: string }> = [
    { key: 'active', label: 'Active' },
    { key: 'settled', label: 'Settled' },
    { key: 'all', label: 'All' },
  ];
  /** Planned instalments by month ("YYYY-MM"), to find the one an extra payment can count as. */
  private plannedByMonth = new Map<string, LoanPaymentOccurrence[]>();
  scheduleLoanId = '';
  projectionPayment = 0;
  step = 1;
  readonly stepLabels = ['The debt', 'Schedule', 'Payment'];
  /** Global córdobas-per-dollar rate from Settings; one rate for everything. */
  fxRate = 36;
  editing: LoanItem | null = null;
  form: FormGroup;
  readonly currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  selectedMonth = this.currentMonth;
  payFilter: PayFilter = 'all';
  readonly payFilters: Array<{ key: PayFilter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'To pay' },
    { key: 'paid', label: 'Paid' },
    { key: 'skipped', label: 'Skipped' },
  ];
  /** Planned instalments of the 3 previous months still unpaid (current month only). */
  carried: LoanPaymentOccurrence[] = [];
  /** The earlier-months group starts folded: those may have been settled outside Helm. */
  showCarried = false;
  private viewCache = new Map<string, { deps: unknown[]; value: unknown }>();

  constructor(
    private readonly fb: FormBuilder,
    private readonly loansApi: LoansApiService,
    private readonly accountsApi: AccountsApiService,
    private readonly categoriesApi: CategoriesApiService,
    private readonly settingsApi: SettingsApiService,
    private readonly confirmDialog: ConfirmService,
    private readonly recurringApi: RecurringExpensesApiService,
  ) {
    this.form = this.fb.group({
      name: ['', [Validators.required]],
      debtType: ['other' as DebtType],
      kind: ['fixed_installment' as LoanKind, [Validators.required]],
      principal: [0, [Validators.required, Validators.min(0)]],
      currentBalance: [0],
      installmentAmount: [0],
      interestRatePercent: [0],
      currency: ['USD', [Validators.required]],
      accountId: ['', [Validators.required]],
      categoryId: ['', [Validators.required]],
      scheduleType: ['monthly_days' as LoanScheduleType, [Validators.required]],
      daysOfMonth: ['15,30'],
      intervalDays: [7],
      startDate: [new Date().toISOString().slice(0, 10)],
      totalInstallments: [null],
      notes: [''],
      isActive: [true],
    });
  }

  ngOnInit() {
    this.loadReferences();
    this.loadLoans();
    this.loadMonth();
  }

  loadReferences() {
    this.accountsApi.list().subscribe({ next: (items) => (this.accounts = items) });
    this.categoriesApi.list({ type: 'expense' }).subscribe({ next: (items) => (this.categories = items) });
    this.settingsApi.list().subscribe({
      next: (items) => {
        const fx = items.find((item) => item.key === 'fxUsdToNio');
        const parsed = Number(fx?.value);
        if (Number.isFinite(parsed) && parsed > 0) {
          this.fxRate = parsed;
        }
      },
    });
  }

  loadLoans() {
    this.loansApi.list().subscribe({ next: (items) => (this.loans = items) });
  }

  loadMonth() {
    const month = this.selectedMonth;
    this.loansApi.occurrences(month).subscribe({
      next: (items) => {
        if (month === this.selectedMonth) this.occurrences = items;
      },
    });
    // Unpaid instalments from earlier months stay due: show them on the current month.
    this.carried = [];
    if (month !== this.currentMonth) return;
    const [y, m] = month.split('-').map(Number);
    const previous = [1, 2, 3].map((back) => {
      const d = new Date(y, m - 1 - back, 1);
      return this.loansApi.occurrences(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    });
    forkJoin(previous).subscribe({
      next: (lists) => {
        if (month !== this.selectedMonth) return;
        this.carried = lists
          .flat()
          .filter((o) => o.status === 'planned')
          .sort((a, b) => this.dateKey(a.date).localeCompare(this.dateKey(b.date)));
      },
    });
  }

  openCreate() {
    this.editing = null;
    this.step = 1;
    this.error = '';
    this.form.reset({
      name: '',
      debtType: this.debtFilter === 'all' ? 'other' : this.debtFilter,
      kind: 'fixed_installment',
      principal: 0,
      currentBalance: 0,
      installmentAmount: 0,
      interestRatePercent: 0,
      currency: 'USD',
      accountId: '',
      categoryId: '',
      scheduleType: 'monthly_days',
      daysOfMonth: '15,30',
      intervalDays: 7,
      startDate: new Date().toISOString().slice(0, 10),
      totalInstallments: null,
      notes: '',
      isActive: true,
    });
    this.isModalOpen = true;
  }

  sourceActions(item: LoanItem): ActionMenuItem[] {
    return [
      { label: 'Payment history', action: () => this.openSchedule(item) },
      ...(item.status === 'active' && item.currentBalance > 0
        ? [{ label: 'Record payment', action: () => this.openAbono(item) }]
        : []),
      { label: 'Adjust balance', action: () => this.openAdjust(item) },
      ...(item.status === 'active' && item.currentBalance > 0
        ? [{ label: 'Pay off (cancel loan)', action: () => this.openPayoff(item) }]
        : []),
      ...(item.status === 'settled' && item.payoffAmount
        ? [{ label: 'Undo payoff', action: () => this.undoPayoff(item) }]
        : []),
      { label: 'Edit', action: () => this.openEdit(item) },
      { label: item.isActive ? 'Disable' : 'Enable', action: () => this.toggleActive(item) },
      { label: 'Delete', action: () => this.remove(item), danger: true },
    ];
  }

  occurrenceActions(item: LoanPaymentOccurrence): ActionMenuItem[] {
    const locked = item.status !== 'planned' || this.isWorking;
    return [
      { label: 'Confirm payment', action: () => this.confirm(item), disabled: locked },
      { label: 'Omit', action: () => this.omit(item), disabled: locked, danger: true },
    ];
  }

  toggleActive(item: LoanItem) {
    this.loansApi.update(item._id, { isActive: !item.isActive }).subscribe({
      next: () => this.loadLoans(),
    });
  }

  openEdit(item: LoanItem) {
    this.editing = item;
    this.step = 1;
    this.error = '';
    this.form.reset({
      name: item.name,
      debtType: item.debtType ?? 'other',
      kind: item.kind,
      principal: item.principal,
      currentBalance: item.currentBalance,
      installmentAmount: item.installmentAmount,
      interestRatePercent: item.interestRatePercent,
      currency: item.currency,
      accountId: this.resolveAccountId(item),
      categoryId: this.resolveCategoryId(item),
      scheduleType: item.scheduleType,
      daysOfMonth: (item.daysOfMonth || []).join(', '),
      intervalDays: item.intervalDays ?? 7,
      startDate: (item.startDate ?? new Date().toISOString()).slice(0, 10),
      totalInstallments: item.totalInstallments ?? null,
      notes: item.notes || '',
      isActive: item.isActive,
    });
    this.isModalOpen = true;
  }

  closeModal() {
    this.isModalOpen = false;
    this.error = '';
  }

  /** The account drives the currency: the API rejects any mismatch. */
  get selectedAccount(): AccountItem | undefined {
    return this.accounts.find((item) => item._id === this.form.value.accountId);
  }

  setCurrency(currency: 'USD' | 'NIO') {
    this.form.patchValue({ currency });
  }

  /** The original amount is history once a payment settled or the balance was adjusted. */
  get isLocked(): boolean {
    const item = this.editing;
    if (!item) return false;
    return item.settledPayments > 0 || this.activeAdjustmentCount(item) > 0;
  }

  get lockReason(): string {
    const item = this.editing;
    if (!item) return '';
    const parts: string[] = [];
    if (item.settledPayments > 0) {
      parts.push(`${item.settledPayments} payment${item.settledPayments === 1 ? '' : 's'} already settled against it`);
    }
    const adjustments = this.activeAdjustmentCount(item);
    if (adjustments > 0) {
      parts.push(`${adjustments} balance adjustment${adjustments === 1 ? '' : 's'}`);
    }
    return parts.join(' and ') + '.';
  }

  private activeAdjustmentCount(item: LoanItem): number {
    return (item.balanceAdjustments ?? []).filter((a) => !a.undoneAt).length;
  }

  /** From the edit form straight to the explicit action (closing the form first). */
  adjustFromEdit() {
    const item = this.editing;
    if (!item) return;
    this.isModalOpen = false;
    this.openAdjust(item);
  }

  symbol(currency: 'USD' | 'NIO' | null | undefined): string {
    return currency === 'NIO' ? 'C$' : '$';
  }

  /** A córdoba debt paid from a dollar account, or the other way round. */
  get isCrossCurrency(): boolean {
    const account = this.selectedAccount;
    return Boolean(account && account.currency !== this.form.value.currency);
  }

  convert(amount: number, from: 'USD' | 'NIO', to: 'USD' | 'NIO'): number {
    if (from === to) return amount;
    return to === 'USD' ? amount / this.fxRate : amount * this.fxRate;
  }

  get conversionHint(): string {
    const account = this.selectedAccount;
    if (!account) return '';
    const debtCurrency = (this.form.value.currency || 'USD') as 'USD' | 'NIO';
    const due = Number(
      this.form.value.kind === 'interest_bearing'
        ? (Number(this.form.value.principal || 0) * Number(this.form.value.interestRatePercent || 0)) / 100
        : this.form.value.installmentAmount || 0,
    );
    const converted = this.convert(due, debtCurrency, account.currency);
    const base = `The debt is in ${debtCurrency} and ${account.name} is a ${account.currency} account, so each payment is converted at the global rate of ${this.fxRate} (Settings › fxUsdToNio).`;
    if (!due) return base;
    return `${base} A payment of ${this.symbol(debtCurrency)}${due.toFixed(2)} leaves the account as ${this.symbol(account.currency)}${converted.toFixed(2)}.`;
  }

  // ----- wizard -----
  get stepSubtitle(): string {
    if (this.step === 1) return 'What you owe and on what terms.';
    if (this.step === 2) return 'When the payments fall due.';
    return 'Which account pays it, and a last look.';
  }

  get cadenceSummary(): string {
    const value = this.form.value;
    if (value.scheduleType === 'interval_days') {
      const days = Number(value.intervalDays || 0);
      if (!days) return 'Set the interval to see the cadence.';
      const word = days === 7 ? 'weekly' : days === 14 ? 'fortnightly' : `every ${days} days`;
      return `A payment ${word}, roughly ${Math.round(365 / days)} a year.`;
    }
    const days = this.parseDays(String(value.daysOfMonth || ''));
    if (!days.length) return 'Set at least one day of the month.';
    return `A payment on day ${days.join(' and ')} of every month, ${days.length * 12} a year.`;
  }

  get reviewDebt(): string {
    const value = this.form.value;
    const currency = (value.currency || 'USD') as 'USD' | 'NIO';
    const principal = (
      this.isLocked ? Number(this.editing?.currentBalance || 0) : Number(value.principal || 0)
    ).toFixed(2);
    if (value.kind === 'interest_bearing') {
      return `${this.symbol(currency)}${principal} at ${value.interestRatePercent || 0}% per period on the balance`;
    }
    return `${this.symbol(currency)}${principal}, no interest`;
  }

  get reviewPayments(): string {
    const value = this.form.value;
    const currency = (value.currency || 'USD') as 'USD' | 'NIO';
    if (value.kind === 'interest_bearing') {
      const first = (Number(value.principal || 0) * Number(value.interestRatePercent || 0)) / 100;
      return `${this.symbol(currency)}${first.toFixed(2)} of interest in the first period, plus whatever you put toward capital`;
    }
    const amount = Number(value.installmentAmount || 0).toFixed(2);
    const count = value.totalInstallments ? ` × ${value.totalInstallments}` : '';
    return `${this.symbol(currency)}${amount}${count}, ${this.cadenceSummary.toLowerCase()}`;
  }

  get reviewAccount(): string {
    const account = this.selectedAccount;
    if (!account) return 'No account selected yet';
    if (!this.isCrossCurrency) return `${account.name} (${account.currency})`;
    const debtCurrency = (this.form.value.currency || 'USD') as 'USD' | 'NIO';
    const due = Number(
      this.form.value.kind === 'interest_bearing'
        ? (Number(this.form.value.principal || 0) * Number(this.form.value.interestRatePercent || 0)) / 100
        : this.form.value.installmentAmount || 0,
    );
    return `${account.name} (${account.currency}) — about ${this.symbol(account.currency)}${this.convert(due, debtCurrency, account.currency).toFixed(2)} per payment at ${this.fxRate}`;
  }

  canContinue(): boolean {
    const value = this.form.value;
    if (this.step === 1) {
      if (!String(value.name || '').trim()) return false;
      if (!Number(value.principal)) return false;
      if (value.kind === 'fixed_installment') return Number(value.installmentAmount) > 0;
      return Number(value.interestRatePercent) > 0;
    }
    if (this.step === 2) {
      if (value.scheduleType === 'interval_days') {
        return Number(value.intervalDays) > 0 && Boolean(value.startDate);
      }
      return this.parseDays(String(value.daysOfMonth || '')).length > 0;
    }
    return Boolean(value.accountId) && Boolean(value.categoryId);
  }

  next() {
    if (this.canContinue() && this.step < this.stepLabels.length) {
      this.step += 1;
      this.error = '';
    }
  }

  back() {
    if (this.step > 1) {
      this.step -= 1;
      this.error = '';
    }
  }

  /** Only lets you jump to a step you have already cleared. */
  goToStep(target: number) {
    if (target < this.step) {
      this.step = target;
      this.error = '';
    }
  }

  /** Surfaces what the API actually said instead of a generic message. */
  private apiError(err: unknown, fallback: string): string {
    const message = (err as { error?: { message?: string | string[] } })?.error?.message;
    if (Array.isArray(message)) return message.join('. ');
    if (typeof message === 'string' && message.trim()) return message;
    return fallback;
  }

  save() {
    if (this.form.invalid) {
      return;
    }

    this.isSaving = true;
    this.error = '';

    const value = this.form.value;
    const kind = (value.kind || 'fixed_installment') as LoanKind;
    const scheduleType = (value.scheduleType || 'monthly_days') as LoanScheduleType;

    const payload: LoanPayload = {
      name: String(value.name || ''),
      kind,
      debtType: (value.debtType || 'other') as DebtType,
      principal: Number(value.principal || 0),
      currency: (value.currency || 'USD') as 'USD' | 'NIO',
      accountId: String(value.accountId || ''),
      categoryId: String(value.categoryId || ''),
      scheduleType,
      notes: String(value.notes || ''),
      isActive: Boolean(value.isActive),
    };

    if (scheduleType === 'monthly_days') {
      payload.daysOfMonth = this.parseDays(String(value.daysOfMonth || ''));
    } else {
      payload.intervalDays = Number(value.intervalDays || 0);
      payload.startDate = new Date(String(value.startDate)).toISOString();
    }

    if (kind === 'fixed_installment') {
      payload.installmentAmount = Number(value.installmentAmount || 0);
      if (value.totalInstallments) {
        payload.totalInstallments = Number(value.totalInstallments);
      }
    } else {
      payload.interestRatePercent = Number(value.interestRatePercent || 0);
    }

    if (this.editing && this.isLocked) {
      // The original figure is history. A balance is corrected with
      // "Adjust balance", never through this form.
      delete (payload as Partial<LoanPayload>).principal;
    }

    const request = this.editing
      ? this.loansApi.update(this.editing._id, payload)
      : this.loansApi.create(payload);

    request.subscribe({
      next: () => {
        this.isSaving = false;
        this.isModalOpen = false;
        this.loadLoans();
        this.loadMonth();
      },
      error: (err) => {
        this.error = this.apiError(err, 'Unable to save loan');
        this.isSaving = false;
      },
    });
  }

  async remove(item: LoanItem) {
    const confirmed = await this.confirmDialog.open({
      title: 'Delete loan',
      message: `Delete "${item.name}"? Future planned payments will be removed. This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    this.loansApi.remove(item._id).subscribe({
      next: () => {
        this.loadLoans();
        this.loadMonth();
      },
    });
  }

  confirm(item: LoanPaymentOccurrence) {
    if (item.status !== 'planned') {
      return;
    }
    this.actionError = '';
    const loan = this.loans.find((candidate) => candidate._id === this.resolveLoanId(item)) ?? null;
    const owed = loan?.kind === 'fixed_installment' ? loan.currentBalance || 0 : 0;
    const amount = owed > 0.004 && owed < item.amount ? Math.round(owed * 100) / 100 : item.amount;
    this.payment = { occurrence: item, loan, amount };
  }

  /**
   * Mirrors the server: the interest for the period is covered first, what is
   * left cuts capital, and interest left unpaid is added to the balance.
   */
  paymentSplit() {
    if (!this.payment) {
      return { interest: 0, principal: 0, capitalized: 0, balanceAfter: 0 };
    }
    return this.splitFor(this.payment.loan, Number(this.payment.amount || 0));
  }

  private splitFor(loan: LoanItem | null, paid: number) {
    if (!loan || loan.kind !== 'interest_bearing') {
      const balance = loan?.currentBalance ?? 0;
      const principal = Math.min(paid, balance);
      return { interest: 0, principal, capitalized: 0, balanceAfter: balance - principal };
    }

    const balance = loan.currentBalance;
    const interestDue = loan.nextInterestDue;

    if (paid >= interestDue) {
      const principal = Math.min(paid - interestDue, balance);
      return { interest: interestDue, principal, capitalized: 0, balanceAfter: balance - principal };
    }

    const capitalized = interestDue - paid;
    return { interest: paid, principal: 0, capitalized, balanceAfter: balance + capitalized };
  }

  /** What the account is actually debited, once converted. */
  accountChargeForPayment(): number {
    if (!this.payment?.loan) return Number(this.payment?.amount || 0);
    const loan = this.payment.loan;
    const amount = Number(this.payment.amount || 0);
    if (!loan.crossCurrency) return amount;
    return loan.accountCurrency === 'USD' ? amount / loan.exchangeRate : amount * loan.exchangeRate;
  }

  // --------------------------------------------------------------- payoff

  openPayoff(item: LoanItem) {
    this.actionError = '';
    this.payoff = {
      loan: item,
      amount: this.payoffTotal(item),
      accountId: this.resolveAccountId(item),
      date: this.todayLocal(),
      note: '',
    };
  }

  /** Balance plus the interest of the current period. */
  payoffTotal(loan: LoanItem): number {
    const interest = loan.kind === 'interest_bearing' ? loan.nextInterestDue : 0;
    return Math.round((loan.currentBalance + interest) * 100) / 100;
  }

  /** Same split as the API: interest first, then capital; short = forgiven, over = charges. */
  payoffSplit() {
    const empty = { interest: 0, principal: 0, writtenOff: 0, extra: 0 };
    if (!this.payoff) return empty;
    const loan = this.payoff.loan;
    const paid = Math.max(0, Number(this.payoff.amount || 0));
    const round = (n: number) => Math.round(n * 100) / 100;
    const interestDue = loan.kind === 'interest_bearing' ? loan.nextInterestDue : 0;
    const onInterest = Math.min(paid, interestDue);
    const principal = Math.min(paid - onInterest, loan.currentBalance);
    const extra = round(paid - onInterest - principal);
    return {
      interest: round(onInterest + extra),
      principal: round(principal),
      writtenOff: round(loan.currentBalance - principal + (interestDue - onInterest)),
      extra,
    };
  }

  payoffAccount(): AccountItem | undefined {
    return this.accounts.find((a) => a._id === this.payoff?.accountId);
  }

  payoffCrossCurrency(): boolean {
    const account = this.payoffAccount();
    return Boolean(this.payoff && account && account.currency !== this.payoff.loan.currency);
  }

  payoffAccountCharge(): number {
    if (!this.payoff) return 0;
    const account = this.payoffAccount();
    const amount = Number(this.payoff.amount || 0);
    if (!account || account.currency === this.payoff.loan.currency) return amount;
    const rate = this.payoff.loan.exchangeRate || this.fxRate;
    return account.currency === 'USD' ? amount / rate : amount * rate;
  }

  accountTypeLabel(type: string): string {
    return ({ bank: 'Bank', cash: 'Cash', paypal: 'PayPal', other: 'Other' } as Record<string, string>)[type] ?? type;
  }

  submitPayoff() {
    if (!this.payoff) return;
    const p = this.payoff;
    this.isWorking = true;
    this.actionError = '';
    this.loansApi
      .payoff(p.loan._id, {
        paidAmount: Number(p.amount),
        accountId: p.accountId,
        paidDate: p.date ? new Date(p.date + 'T12:00:00').toISOString() : undefined,
        note: p.note?.trim() || undefined,
      })
      .subscribe({
        next: () => {
          this.isWorking = false;
          this.payoff = null;
          this.loadLoans();
          this.loadMonth();
        },
        error: (err) => {
          this.actionError = this.apiError(err, 'Unable to pay off this loan');
          this.isWorking = false;
        },
      });
  }

  async undoPayoff(item: LoanItem) {
    const ok = await this.confirmDialog.open({
      title: 'Undo payoff',
      message: `${item.name} goes back to active with its previous balance, and the payoff movement is voided.`,
      confirmText: 'Undo payoff',
      danger: true,
    });
    if (!ok) return;
    this.loansApi.undoPayoff(item._id).subscribe({
      next: () => {
        this.loadLoans();
        this.loadMonth();
      },
      error: (err) => (this.actionError = this.apiError(err, 'Unable to undo this payoff')),
    });
  }

  private todayLocal(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  submitPayment() {
    if (!this.payment) {
      return;
    }
    this.isWorking = true;
    this.actionError = '';
    this.loansApi
      .confirmOccurrence(this.payment.occurrence._id, { paidAmount: Number(this.payment.amount) })
      .subscribe({
        next: () => {
          this.isWorking = false;
          this.payment = null;
          this.loadLoans();
          this.loadMonth();
        },
        error: (err) => {
          this.actionError = this.apiError(err, 'Unable to record this payment');
          this.isWorking = false;
        },
      });
  }

  // ----------------------------------------------------- adjust balance

  /** "C$1,500.00" / "$40.96": the symbol and thousands separators. */
  money(amount: number, currency: 'USD' | 'NIO'): string {
    const value = Number(amount || 0);
    const sign = value < 0 ? '-' : '';
    return `${sign}${this.symbol(currency)}${Math.abs(value).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  openAdjust(item: LoanItem) {
    this.actionError = '';
    this.adjust = {
      loan: item,
      newBalance: item.currentBalance,
      reason: '',
      date: this.todayLocal(),
    };
  }

  adjustDelta(): number {
    if (!this.adjust) return 0;
    return Math.round((Number(this.adjust.newBalance || 0) - this.adjust.loan.currentBalance) * 100) / 100;
  }

  adjustValid(): boolean {
    if (!this.adjust) return false;
    const balance = Number(this.adjust.newBalance);
    return (
      Number.isFinite(balance) &&
      balance >= 0 &&
      this.adjust.reason.trim().length > 0 &&
      (this.adjustDelta() !== 0 || this.adjust.loan.settledButOwed === true)
    );
  }

  adjustOutcome(): string {
    if (!this.adjust) return '';
    const balance = Number(this.adjust.newBalance || 0);
    if (balance > 0) return 'The debt is active again and its payments are scheduled from the next due date.';
    return 'With nothing owed the debt is marked settled and its future payments are removed.';
  }

  submitAdjust() {
    if (!this.adjust || !this.adjustValid()) return;
    const a = this.adjust;
    this.isWorking = true;
    this.actionError = '';
    this.loansApi
      .adjust(a.loan._id, {
        newBalance: Number(a.newBalance),
        reason: a.reason.trim(),
        date: a.date ? new Date(a.date + 'T12:00:00').toISOString() : undefined,
      })
      .subscribe({
        next: () => {
          this.isWorking = false;
          this.adjust = null;
          this.refreshAll();
        },
        error: (err) => {
          this.actionError = this.apiError(err, 'Unable to adjust the balance');
          this.isWorking = false;
        },
      });
  }

  async undoAdjustment(loan: LoanItem, adjustmentId: string) {
    const adjustment = (loan.balanceAdjustments ?? []).find((a) => a._id === adjustmentId);
    const ok = await this.confirmDialog.open({
      title: 'Undo balance adjustment',
      message: adjustment
        ? `${loan.name} goes back to ${this.money(adjustment.previousBalance, loan.currency)} (and its previous state).`
        : 'The previous balance comes back.',
      confirmText: 'Undo adjustment',
      danger: true,
    });
    if (!ok) return;
    this.isWorking = true;
    this.actionError = '';
    this.loansApi.undoAdjustment(loan._id, adjustmentId).subscribe({
      next: () => {
        this.isWorking = false;
        this.refreshAll();
      },
      error: (err) => {
        this.actionError = this.apiError(err, 'Unable to undo this adjustment');
        this.isWorking = false;
      },
    });
  }

  /** Reloads the list, the month and, if open, the history modal. */
  private refreshAll() {
    this.loadLoans();
    this.loadMonth();
    this.plannedByMonth.clear();
    if (this.schedule) this.reloadSchedule();
  }

  // ------------------------------------------------ record payment (abono)

  openAbono(item: LoanItem) {
    this.actionError = '';
    const amount = item.kind === 'interest_bearing' ? item.nextInterestDue : item.installmentAmount;
    this.abono = {
      loan: item,
      amount: Math.min(amount, this.maxPayable(item)),
      accountId: this.resolveAccountId(item),
      date: this.todayLocal(),
      note: '',
      apply: false,
      installment: null,
      key: this.newKey(),
    };
    this.abonoDateChanged();
  }

  private newKey(): string {
    const c = globalThis.crypto as Crypto | undefined;
    return c?.randomUUID ? c.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  /** "YYYY-MM-1" / "YYYY-MM-2": the UTC fortnight of a date (the planner's period). */
  private fortnightKey(date: Date): string {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${date.getUTCDate() <= 15 ? 1 : 2}`;
  }

  /** Finds the planned instalment due in the same fortnight as the payment date. */
  abonoDateChanged() {
    const current = this.abono;
    if (!current || !current.date) return;
    const paidAt = new Date(current.date + 'T12:00:00');
    const monthKey = current.date.slice(0, 7);
    const pick = (items: LoanPaymentOccurrence[]) => {
      if (this.abono !== current) return;
      const key = this.fortnightKey(paidAt);
      const match =
        items
          .filter((o) => this.resolveLoanId(o) === current.loan._id && o.status === 'planned' && !o.adhoc)
          .filter((o) => this.fortnightKey(new Date(o.date)) === key)
          .sort(
            (x, y) =>
              Math.abs(new Date(x.date).getTime() - paidAt.getTime()) -
              Math.abs(new Date(y.date).getTime() - paidAt.getTime()),
          )[0] ?? null;
      current.installment = match;
      current.apply = Boolean(match);
    };
    const cached = this.plannedByMonth.get(monthKey);
    if (cached) {
      pick(cached);
      return;
    }
    this.loansApi.occurrences(monthKey).subscribe({
      next: (items) => {
        this.plannedByMonth.set(monthKey, items);
        pick(items);
      },
      error: () => pick([]),
    });
  }

  private maxPayable(loan: LoanItem): number {
    const interest = loan.kind === 'interest_bearing' ? loan.nextInterestDue : 0;
    return Math.round((loan.currentBalance + interest) * 100) / 100;
  }

  abonoMax(): number {
    return this.abono ? this.maxPayable(this.abono.loan) : 0;
  }

  abonoTooMuch(): boolean {
    return Boolean(this.abono && Number(this.abono.amount || 0) > this.abonoMax() + 0.001);
  }

  abonoSplit() {
    if (!this.abono) return { interest: 0, principal: 0, capitalized: 0, balanceAfter: 0 };
    return this.splitFor(this.abono.loan, Math.min(Number(this.abono.amount || 0), this.abonoMax()));
  }

  abonoAccount(): AccountItem | undefined {
    return this.accounts.find((a) => a._id === this.abono?.accountId);
  }

  abonoCrossCurrency(): boolean {
    const account = this.abonoAccount();
    return Boolean(this.abono && account && account.currency !== this.abono.loan.currency);
  }

  abonoRate(): number {
    return this.abono?.loan.exchangeRate || this.fxRate;
  }

  abonoAccountCharge(): number {
    if (!this.abono) return 0;
    const account = this.abonoAccount();
    const amount = Number(this.abono.amount || 0);
    if (!account || account.currency === this.abono.loan.currency) return amount;
    const rate = this.abonoRate();
    return Math.round((account.currency === 'USD' ? amount / rate : amount * rate) * 100) / 100;
  }

  submitAbono() {
    const a = this.abono;
    if (!a || this.isWorking) return;
    this.isWorking = true;
    this.actionError = '';
    this.loansApi
      .recordPayment(a.loan._id, {
        amount: Number(a.amount),
        accountId: a.accountId,
        date: a.date ? new Date(a.date + 'T12:00:00').toISOString() : undefined,
        note: a.note?.trim() || undefined,
        applyToInstallment: Boolean(a.installment && a.apply),
        idempotencyKey: a.key,
      })
      .subscribe({
        next: () => {
          this.isWorking = false;
          this.abono = null;
          this.refreshAll();
        },
        error: (err) => {
          this.actionError = this.apiError(err, 'Unable to record this payment');
          this.isWorking = false;
        },
      });
  }

  async undoPayment(row: LoanScheduleRow) {
    if (!row.occurrenceId || !this.schedule) return;
    const loan = this.schedule.loan;
    const ok = await this.confirmDialog.open({
      title: 'Undo payment',
      message: `The ${this.money(row.paid, loan.currency)} payment of ${loan.name} is voided and the balance goes back to ${this.money(row.balanceBefore ?? row.balanceAfter + row.principal, loan.currency)}.`,
      confirmText: 'Undo payment',
      danger: true,
    });
    if (!ok) return;
    this.isWorking = true;
    this.actionError = '';
    this.loansApi.unconfirmOccurrence(row.occurrenceId).subscribe({
      next: () => {
        this.isWorking = false;
        this.refreshAll();
      },
      error: (err) => {
        this.actionError = this.apiError(err, 'Unable to undo this payment');
        this.isWorking = false;
      },
    });
  }

  // --------------------------------------------------- tabs and totals

  debtTypeLabel(type: DebtType | undefined): string {
    return DEBT_TYPE_LABELS[type ?? 'other'];
  }

  /** Active = still alive or still owing; Settled = closed with nothing owed. */
  private matchesStatus(loan: LoanItem): boolean {
    if (loan.status === 'cancelled') return false;
    const settled = loan.status === 'settled' && !loan.settledButOwed;
    if (this.statusFilter === 'active') return !settled;
    if (this.statusFilter === 'settled') return settled;
    return true;
  }

  private debtTypeOf(loan: LoanItem): DebtType {
    return loan.debtType ?? 'other';
  }

  debtTabs(): Array<{ key: 'all' | DebtType; label: string; count: number }> {
    const inStatus = this.loans.filter((l) => this.matchesStatus(l));
    const count = (type: DebtType) => inStatus.filter((l) => this.debtTypeOf(l) === type).length;
    return [
      { key: 'all', label: 'All', count: inStatus.length },
      { key: 'store_credit', label: 'Store credits', count: count('store_credit') },
      { key: 'personal_loan', label: 'Personal loans', count: count('personal_loan') },
      { key: 'other', label: 'Other', count: count('other') },
    ];
  }

  visibleLoans(): LoanItem[] {
    return this.loans.filter(
      (l) =>
        this.matchesStatus(l) && (this.debtFilter === 'all' || this.debtTypeOf(l) === this.debtFilter),
    );
  }

  /** Owed in the current tab, per currency (a settled-but-owed row still owes). */
  tabOwed(currency: 'USD' | 'NIO'): number {
    return this.visibleLoans()
      .filter((l) => l.currency === currency)
      .reduce((sum, l) => sum + (l.currentBalance || 0), 0);
  }

  // ------------------------------------------ duplicate recurring expense

  async disableRecurring(loan: LoanItem, recurring: { _id: string; name: string }) {
    const ok = await this.confirmDialog.open({
      title: 'Disable recurring expense',
      message: `Disable “${recurring.name}”? Its future payments stop being scheduled. Record the payments of “${loan.name}” here in Loans instead, so its balance goes down. Past movements are not touched.`,
      confirmText: 'Disable it',
      danger: true,
    });
    if (!ok) return;
    this.isWorking = true;
    this.actionError = '';
    this.recurringApi.update(recurring._id, { isActive: false }).subscribe({
      next: () => {
        this.isWorking = false;
        this.loadLoans();
      },
      error: (err) => {
        this.actionError = this.apiError(err, 'Unable to disable the recurring expense');
        this.isWorking = false;
      },
    });
  }

  openSchedule(item: LoanItem) {
    this.scheduleLoanId = item._id;
    this.projectionPayment =
      item.kind === 'interest_bearing' ? Math.round(item.nextInterestDue * 1.25) : item.installmentAmount;
    this.reloadSchedule();
  }

  reloadSchedule() {
    if (!this.scheduleLoanId) {
      return;
    }
    this.loansApi.schedule(this.scheduleLoanId, this.projectionPayment || undefined).subscribe({
      next: (data) => (this.schedule = data),
      error: (err) => {
        this.actionError = this.apiError(err, 'Unable to load the schedule');
        this.schedule = null;
      },
    });
  }

  scheduleRows(): LoanScheduleRow[] {
    if (!this.schedule) {
      return [];
    }
    return [...this.schedule.history, ...this.schedule.projection];
  }

  omit(item: LoanPaymentOccurrence) {
    if (item.status !== 'planned') {
      return;
    }
    this.isWorking = true;
    this.loansApi.omitOccurrence(item._id).subscribe({
      next: () => {
        this.isWorking = false;
        this.actionError = '';
        this.loadMonth();
      },
      error: (err) => {
        this.actionError = this.apiError(err, 'Unable to omit this payment');
        this.isWorking = false;
      },
    });
  }

  reactivate(item: LoanPaymentOccurrence) {
    if (item.status !== 'omitted') {
      return;
    }
    this.isWorking = true;
    this.loansApi.reactivateOccurrence(item._id).subscribe({
      next: () => {
        this.isWorking = false;
        this.actionError = '';
        this.loadMonth();
      },
      error: (err) => {
        this.actionError = this.apiError(err, 'Unable to reactivate this payment');
        this.isWorking = false;
      },
    });
  }

  setKind(kind: LoanKind) {
    this.form.patchValue({ kind });
  }

  setScheduleType(scheduleType: LoanScheduleType) {
    this.form.patchValue({ scheduleType });
  }

  setDays(days: string) {
    this.form.patchValue({ daysOfMonth: days });
  }

  setInterval(days: number) {
    this.form.patchValue({ intervalDays: days });
  }

  /** Live example of what the rate means on the principal entered. */
  get interestPreview(): string {
    const principal = this.isLocked
      ? Number(this.editing?.currentBalance || 0)
      : Number(this.form.value.principal || 0);
    const rate = Number(this.form.value.interestRatePercent || 0);
    if (!principal || !rate) {
      return 'Enter the principal and the rate to see what each period costs.';
    }
    const interest = (principal * rate) / 100;
    return `At ${rate}% on ${principal.toFixed(2)}, the first period charges ${interest.toFixed(2)} in interest. Anything you pay above that reduces the capital.`;
  }

  periodWord(item: LoanItem): string {
    if (item.scheduleType === 'interval_days') {
      if (item.intervalDays === 7) return 'weekly';
      if (item.intervalDays === 14) return 'fortnightly';
      if (item.intervalDays === 30) return 'monthly';
      return `every ${item.intervalDays}d`;
    }
    return 'monthly';
  }

  scheduleLabel(item: LoanItem): string {
    if (item.scheduleType === 'interval_days') {
      return `every ${item.intervalDays} day${item.intervalDays === 1 ? '' : 's'}`;
    }
    const days = item.daysOfMonth || [];
    return `day${days.length === 1 ? '' : 's'} ${days.join(', ')}`;
  }

  statusClass(item: LoanItem): string {
    if (item.settledButOwed) return 'bg-amber-100 text-amber-800';
    if (item.status === 'settled') return 'bg-emerald-100 text-emerald-800';
    return item.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500';
  }

  resolveLoanId(item: LoanPaymentOccurrence): string {
    const loan = item.loanId as { _id: string } | string;
    return typeof loan === 'string' ? loan : loan?._id || '';
  }

  parseDays(raw: string) {
    return raw
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => !Number.isNaN(value) && value > 0 && value <= 31);
  }

  resolveAccountId(item: LoanItem) {
    return typeof item.accountId === 'string' ? item.accountId : item.accountId?._id || '';
  }

  resolveCategoryId(item: LoanItem) {
    return typeof item.categoryId === 'string' ? item.categoryId : item.categoryId?._id || '';
  }

  resolveAccountName(item: LoanItem | LoanPaymentOccurrence) {
    const account = item.accountId as { _id: string; name: string } | string;
    return typeof account === 'string' ? account : account?.name || '';
  }

  resolveLoanName(item: LoanPaymentOccurrence) {
    const loan = item.loanId as { _id: string; name: string } | string;
    return typeof loan === 'string' ? loan : loan?.name || '';
  }

  formatDate(value?: string) {
    if (!value) {
      return '-';
    }
    return new Date(value).toLocaleDateString();
  }

  formatMoney(amount: number, currency: 'USD' | 'NIO') {
    return `${currency} ${amount.toFixed(2)}`;
  }

  // ----- revamped page: month, totals, schedule, debt cards -----

  monthLabel(): string {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    if (!y || !m) return this.selectedMonth;
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  monthShort(): string {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    if (!y || !m) return this.selectedMonth;
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
  }

  shiftMonth(delta: number) {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    this.goToMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  goToMonth(month: string) {
    if (month === this.selectedMonth) return;
    this.selectedMonth = month;
    this.occurrences = [];
    this.loadMonth();
  }

  // Calendar days are stored at UTC midnight: read the YYYY-MM-DD part so the
  // 15th never shows as the 14th in Nicaragua (UTC-6).
  private dateKey(value?: string) {
    return String(value ?? '').slice(0, 10);
  }

  private localKey(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private asLocalDate(value?: string) {
    const [y, m, d] = this.dateKey(value).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  private daysUntil(value?: string) {
    const [y, m, d] = this.localKey().split('-').map(Number);
    return Math.round((this.asLocalDate(value).getTime() - new Date(y, m - 1, d).getTime()) / 86_400_000);
  }

  dayNum(value?: string) {
    return Number(this.dateKey(value).slice(8, 10)) || 0;
  }

  weekday(value?: string) {
    return this.asLocalDate(value).toLocaleDateString('en-US', { weekday: 'short' });
  }

  daysOverdue(date?: string): number {
    return date ? Math.max(0, -this.daysUntil(date)) : 0;
  }

  overdueCount(): number {
    return this.occurrences.filter((o) => o.status === 'planned' && this.daysUntil(o.date) < 0).length;
  }

  activeLoanCount(): number {
    return this.loans.filter((l) => l.isActive).length;
  }

  totalByCurrency(currency: 'USD' | 'NIO', mode: 'planned' | 'confirmed'): number {
    return this.occurrences
      .filter((o) => o.currency === currency)
      .filter((o) => (mode === 'confirmed' ? o.status === 'confirmed' : o.status !== 'omitted'))
      .reduce((sum, o) => sum + (o.amount ?? 0), 0);
  }

  totalOutstanding(currency: 'USD' | 'NIO'): number {
    return this.loans
      .filter((l) => l.status !== 'cancelled' && l.currency === currency)
      .reduce((sum, l) => sum + (l.currentBalance || 0), 0);
  }

  totalPrincipal(currency: 'USD' | 'NIO'): number {
    return this.loans
      .filter((l) => l.isActive && l.currency === currency)
      .reduce((sum, l) => sum + (l.principal ?? 0), 0);
  }

  usd(v: Multi) {
    return v.USD + v.NIO / (this.fxRate || 1);
  }

  /** "$800.00 + C$16,890.00"; a currency only shows when present. */
  multi(v: Multi) {
    const parts: string[] = [];
    if (Math.abs(v.USD) > 0.004 || Math.abs(v.NIO) <= 0.004) parts.push(this.money(v.USD, 'USD'));
    if (Math.abs(v.NIO) > 0.004) parts.push(this.money(v.NIO, 'NIO'));
    return parts.join(' + ');
  }

  hasAny(v: Multi) {
    return Math.abs(v.USD) > 0.004 || Math.abs(v.NIO) > 0.004;
  }

  private paidOf(o: LoanPaymentOccurrence) {
    return o.paidAmount ?? o.amount;
  }

  /** Derived views, cached per loaded arrays and filters (both arrays are replaced on reload). */
  private view<T>(key: string, deps: unknown[], build: () => T): T {
    const hit = this.viewCache.get(key);
    if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) return hit.value as T;
    const value = build();
    this.viewCache.set(key, { deps, value });
    return value;
  }

  month() {
    return this.view('month', [this.occurrences, this.carried, this.fxRate], () => {
      const t = {
        due: zero(),
        paid: zero(),
        pending: zero(),
        late: zero(),
        count: 0,
        paidCount: 0,
        pendingCount: 0,
        lateCount: 0,
        next: null as string | null,
        pct: 0,
        bar: { paid: 0, late: 0, upcoming: 0 },
      };
      for (const o of this.occurrences) {
        if (o.status === 'omitted') continue;
        t.count++;
        if (o.status === 'confirmed') {
          t.paid[o.currency] += this.paidOf(o);
          t.due[o.currency] += this.paidOf(o);
          t.paidCount++;
          continue;
        }
        t.pending[o.currency] += o.amount;
        t.due[o.currency] += o.amount;
        t.pendingCount++;
        const days = this.daysUntil(o.date);
        if (days < 0) {
          t.late[o.currency] += o.amount;
          t.lateCount++;
        } else if (!t.next || this.dateKey(o.date) < this.dateKey(t.next)) {
          t.next = o.date;
        }
      }
      // earlier months' unpaid instalments are late too (not part of this month's due)
      const lateThisMonth = { ...t.late };
      for (const o of this.carried) {
        t.late[o.currency] += o.amount;
        t.lateCount++;
      }
      const all = this.usd(t.due);
      if (all > 0) {
        t.bar.paid = (this.usd(t.paid) / all) * 100;
        t.bar.late = (this.usd(lateThisMonth) / all) * 100;
        t.bar.upcoming = Math.max(0, 100 - t.bar.paid - t.bar.late);
        t.pct = Math.round(t.bar.paid);
      }
      return t;
    });
  }

  debt() {
    return this.view('debt', [this.loans, this.fxRate], () => {
      const open = this.loans.filter((l) => l.status !== 'cancelled' && (l.currentBalance || 0) > 0.004);
      const total = zero();
      for (const l of open) total[l.currency] += l.currentBalance;
      const all = this.usd(total);
      const ranked = open
        .map((l) => ({ name: l.name, usd: l.currency === 'NIO' ? l.currentBalance / (this.fxRate || 1) : l.currentBalance }))
        .sort((a, b) => b.usd - a.usd);
      const top = ranked.slice(0, 5);
      const rest = ranked.slice(5).reduce((s, r) => s + r.usd, 0);
      if (rest > 0) top.push({ name: 'Others', usd: rest });
      const share = all > 0 ? top.map((r, i) => ({ name: r.name, pct: (r.usd / all) * 100, color: SHARE_COLORS[i % SHARE_COLORS.length] })) : [];
      return { total, count: open.length, paused: open.filter((l) => l.status === 'active' && !l.isActive).length, share };
    });
  }

  payState(o: LoanPaymentOccurrence): 'paid' | 'skipped' | 'late' | 'today' | 'soon' | 'upcoming' {
    if (o.status === 'confirmed') return 'paid';
    if (o.status === 'omitted') return 'skipped';
    const days = this.daysUntil(o.date);
    if (days < 0) return 'late';
    if (days === 0) return 'today';
    return days <= 7 ? 'soon' : 'upcoming';
  }

  payPill(o: LoanPaymentOccurrence) {
    const days = this.daysUntil(o.date);
    switch (this.payState(o)) {
      case 'paid':
        return { label: o.payoff ? 'Paid off' : o.adhoc ? 'Extra payment' : 'Paid', cls: 'bg-emerald-50 text-emerald-700' };
      case 'skipped':
        return { label: 'Skipped', cls: 'bg-slate-100 text-slate-600' };
      case 'late':
        return { label: `${-days} day${days === -1 ? '' : 's'} late`, cls: 'bg-rose-100 text-rose-700' };
      case 'today':
        return { label: 'Due today', cls: 'bg-amber-100 text-amber-800' };
      case 'soon':
        return { label: `In ${days} day${days === 1 ? '' : 's'}`, cls: 'bg-amber-50 text-amber-800' };
      default:
        return { label: `In ${days} days`, cls: 'bg-indigo-50 text-indigo-700' };
    }
  }

  payTile(o: LoanPaymentOccurrence) {
    switch (this.payState(o)) {
      case 'paid':
        return 'bg-emerald-50 text-emerald-700';
      case 'skipped':
        return 'bg-slate-100 text-slate-400';
      case 'late':
        return 'bg-rose-100 text-rose-700';
      case 'today':
      case 'soon':
        return 'bg-amber-50 text-amber-800';
      default:
        return 'bg-slate-100 text-slate-700';
    }
  }

  private payMatches(o: LoanPaymentOccurrence, f: PayFilter) {
    if (f === 'pending') return o.status === 'planned';
    if (f === 'paid') return o.status === 'confirmed';
    if (f === 'skipped') return o.status === 'omitted';
    return true;
  }

  payFilterCount(f: PayFilter) {
    return [...this.occurrences, ...this.carried].filter((o) => this.payMatches(o, f)).length;
  }

  /** Split by fortnight (1–15, 16–end), the same windows as the bi-weekly planner. */
  halves() {
    return this.view('halves', [this.occurrences, this.carried, this.payFilter, this.selectedMonth, this.showCarried], () => {
      const [y, m] = this.selectedMonth.split('-').map(Number);
      const last = new Date(y, m, 0).getDate();
      const short = this.monthShort();
      const halves = [
        { label: `${short} 1 – 15`, items: [] as LoanPaymentOccurrence[], total: zero(), paid: zero() },
        { label: `${short} 16 – ${last}`, items: [] as LoanPaymentOccurrence[], total: zero(), paid: zero() },
      ];
      const sorted = [...this.occurrences].sort(
        (a, b) =>
          this.dateKey(a.date).localeCompare(this.dateKey(b.date)) ||
          Number(a.status !== 'planned') - Number(b.status !== 'planned') ||
          this.resolveLoanName(a).localeCompare(this.resolveLoanName(b)),
      );
      for (const o of sorted) {
        const h = halves[this.dayNum(o.date) <= 15 ? 0 : 1];
        if (o.status !== 'omitted') {
          const value = o.status === 'confirmed' ? this.paidOf(o) : o.amount;
          h.total[o.currency] += value;
          if (o.status === 'confirmed') h.paid[o.currency] += value;
        }
        if (this.payMatches(o, this.payFilter)) h.items.push(o);
      }
      const earlier = { label: 'Unpaid from earlier months', earlier: true, count: 0, items: [] as LoanPaymentOccurrence[], total: zero(), paid: zero() };
      for (const o of this.carried) {
        earlier.total[o.currency] += o.amount;
        if (this.payMatches(o, this.payFilter)) earlier.count++;
        if (this.payMatches(o, this.payFilter) && this.showCarried) earlier.items.push(o);
      }
      const month = halves.map((h) => ({ ...h, earlier: false, count: h.items.length }));
      return [earlier, ...month].filter((h) => h.count > 0);
    });
  }

  /** Paying a C$ debt from a US$ account (or the reverse): show what leaves the account. */
  crossNote(o: LoanPaymentOccurrence): string | null {
    const account = o.accountId as { currency?: 'USD' | 'NIO' } | string;
    const accountCurrency = o.accountCurrency ?? (typeof account === 'string' ? undefined : account?.currency);
    if (!accountCurrency || accountCurrency === o.currency) return null;
    const rate = o.exchangeRate || this.fxRate || 1;
    const value =
      o.status === 'confirmed' && o.accountAmount
        ? o.accountAmount
        : accountCurrency === 'USD'
          ? o.amount / rate
          : o.amount * rate;
    return `${o.status === 'confirmed' ? '' : '≈ '}${this.money(value, accountCurrency)} from the account`;
  }

  /** The planned instalment is bigger than what is still owed (e.g. the last one). */
  overBalance(o: LoanPaymentOccurrence): string | null {
    if (o.status !== 'planned') return null;
    const loan = this.loanById(this.resolveLoanId(o));
    if (!loan || loan.kind !== 'fixed_installment') return null;
    const owed = loan.currentBalance || 0;
    return owed > 0.004 && owed + 0.004 < o.amount ? this.money(owed, loan.currency) : null;
  }

  private loanById(id: string) {
    return this.view('loanIndex', [this.loans], () => new Map(this.loans.map((l) => [l._id, l]))).get(id) ?? null;
  }

  /** Paid off = original amount − what is still owed (counts adjustments too). */
  paidOff(s: LoanItem) {
    const principal = s.principal || 0;
    const balance = s.currentBalance || 0;
    if (s.status === 'settled' && balance <= 0.004) return { paid: principal, pct: 100, above: false };
    if (principal <= 0) return { paid: 0, pct: 0, above: false };
    const paid = Math.max(0, principal - balance);
    return { paid, pct: Math.max(0, Math.min(100, Math.round((paid / principal) * 100))), above: balance > principal + 0.004 };
  }

  /** "Mar 2027": when the remaining fixed payments run out at the current schedule. */
  eta(s: LoanItem): string | null {
    if (s.status !== 'active' || s.kind !== 'fixed_installment' || !s.remainingInstallments) return null;
    const perMonth =
      s.scheduleType === 'interval_days' ? 30 / Math.max(1, s.intervalDays || 30) : Math.max(1, (s.daysOfMonth || []).length);
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth() + Math.max(0, Math.ceil(s.remainingInstallments / perMonth) - 1), 1);
    return end.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }

  scheduleText(s: LoanItem): string {
    if (s.scheduleType === 'interval_days') {
      return s.intervalDays === 7 ? 'every week' : s.intervalDays === 14 ? 'every 2 weeks' : `every ${s.intervalDays} days`;
    }
    const days = (s.daysOfMonth || []).map((d) => this.ordinal(d));
    return days.length ? `on the ${days.join(' & ')}` : '';
  }

  private ordinal(n: number) {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
    return `${n}${s}`;
  }

  /** Next planned payment of this loan in the month on screen. */
  nextFor(s: LoanItem): string | null {
    const map = this.view('nextByLoan', [this.occurrences, this.carried], () => {
      const next = new Map<string, string>();
      for (const o of [...this.carried, ...this.occurrences]) {
        if (o.status !== 'planned') continue;
        const id = this.resolveLoanId(o);
        const cur = next.get(id);
        if (!cur || this.dateKey(o.date) < this.dateKey(cur)) next.set(id, o.date);
      }
      return next;
    });
    return s.status === 'active' ? map.get(s._id) ?? null : null;
  }

  tabOwedMulti(): Multi {
    return { USD: this.tabOwed('USD'), NIO: this.tabOwed('NIO') };
  }

  /** Type chips only help when debts are of more than one type. */
  showTypeChips() {
    return this.debtTabs().filter((t) => t.key !== 'all' && t.count > 0).length > 1 || this.debtFilter !== 'all';
  }

  isCarried(o: LoanPaymentOccurrence) {
    return !this.dateKey(o.date).startsWith(this.selectedMonth);
  }

  monthOf(value?: string) {
    return this.asLocalDate(value).toLocaleDateString('en-US', { month: 'short' });
  }

  trackOcc(_: number, o: LoanPaymentOccurrence) {
    return o._id;
  }

  trackLoan(_: number, l: LoanItem) {
    return l._id;
  }

  formatShortDate(date?: string) {
    if (!date) return '—';
    // calendar days (UTC midnight) by their date part; real timestamps in local time
    const d = /T00:00:00(\.000)?Z$/.test(date) || date.length === 10 ? this.asLocalDate(date) : new Date(date);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
}
