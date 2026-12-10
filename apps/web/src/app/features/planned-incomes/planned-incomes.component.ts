import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { AccountsApiService } from '../../core/services/accounts-api.service';
import { CategoriesApiService } from '../../core/services/categories-api.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { PlannedIncomesApiService } from '../../core/services/planned-incomes-api.service';
import { ReportsApiService } from '../../core/services/reports-api.service';
import { SettingsApiService } from '../../core/services/settings-api.service';
import { ActionMenuComponent, ActionMenuItem } from '../../shared/action-menu/action-menu.component';
import { PlannedIncomeItem, PlannedIncomeOccurrence } from '../../core/models/planned-income.model';
import { ProjectionItem } from '../../core/models/report.model';
import { AccountItem } from '../../core/models/account.model';
import { CategoryItem } from '../../core/models/category.model';

type Currency = 'USD' | 'NIO';
/** Amounts kept per currency; never added across currencies. */
type Multi = { USD: number; NIO: number };
type Filter = 'all' | 'pending' | 'received' | 'skipped';
type RowState = 'received' | 'skipped' | 'late' | 'today' | 'soon' | 'upcoming';

const zero = (): Multi => ({ USD: 0, NIO: 0 });

@Component({
  selector: 'app-planned-incomes',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, ActionMenuComponent],
  template: `
    <div class="space-y-6">
      <!-- HEADER -->
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-2xl font-semibold tracking-tight text-slate-900">Planned income</div>
          <div class="mt-1 text-sm text-slate-600">What should come in this month, what already arrived and what's still pending.</div>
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

      <!-- COMMAND CENTER -->
      <section class="relative overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-6">
        <div class="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute -bottom-28 left-1/4 h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:28px_28px]"></div>

        <div class="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-emerald-100">
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
              {{ monthLabel() }} income
            </div>
            <div class="mt-2 text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl">{{ multi(totals().month) }}</div>
            <div class="mt-1 text-sm text-slate-300">
              {{ totals().count }} payment{{ totals().count === 1 ? '' : 's' }} from {{ activeSources() }} source{{ activeSources() === 1 ? '' : 's' }}
              <span *ngIf="netVsPlan() as n" [ngClass]="n.up ? 'text-emerald-300' : 'text-amber-300'"> · {{ n.label }}</span>
            </div>
          </div>
          <button
            type="button"
            (click)="openCreate()"
            class="rounded-lg bg-white px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-900 hover:bg-emerald-50"
          >
            + Add source
          </button>
        </div>

        <div class="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Received</div>
            <div class="mt-1 text-lg font-semibold tabular-nums text-emerald-300">{{ multi(totals().received) }}</div>
            <div class="text-xs text-slate-300">{{ totals().receivedCount }} of {{ totals().count }} payments</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Still to come</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ multi(totals().pending) }}</div>
            <div class="text-xs text-slate-300">
              {{ totals().pendingCount }} payment{{ totals().pendingCount === 1 ? '' : 's' }}{{ nextDue() ? ' · next ' + shortDate(nextDue()!.date) : '' }}
            </div>
          </div>
          <div
            class="col-span-2 rounded-xl border p-3 sm:col-span-1"
            [ngClass]="totals().overdueCount ? 'border-rose-400/40 bg-rose-500/10' : 'border-white/10 bg-white/[0.04]'"
          >
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em]" [ngClass]="totals().overdueCount ? 'text-rose-200' : 'text-slate-300'">Late</div>
            <div class="mt-1 text-lg font-semibold tabular-nums" [ngClass]="totals().overdueCount ? 'text-rose-200' : 'text-white'">
              {{ totals().overdueCount ? multi(totals().overdue) : 'Nothing late' }}
            </div>
            <div class="text-xs" [ngClass]="totals().overdueCount ? 'text-rose-200/80' : 'text-slate-400'">
              {{ totals().overdueCount ? 'Past the due date: mark received or skip' : 'All on schedule' }}
            </div>
          </div>
        </div>

        <!-- progress by amount -->
        <div class="relative mt-5">
          <div class="flex h-2.5 w-full overflow-hidden rounded-full bg-white/10" role="img" [attr.aria-label]="progressPct() + '% received'">
            <div class="h-full bg-emerald-400" [style.width.%]="bar().received"></div>
            <div class="h-full bg-rose-400" [style.width.%]="bar().overdue"></div>
            <div class="h-full bg-indigo-300/70" [style.width.%]="bar().upcoming"></div>
          </div>
          <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
            <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-emerald-400"></span>Received {{ progressPct() }}%</span>
            <span *ngIf="totals().overdueCount" class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-rose-400"></span>Late</span>
            <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-indigo-300/70"></span>Still to come</span>
            <span *ngIf="contractsUsd() > 0" class="ml-auto text-slate-400">
              + contracts ending this month: <span class="font-semibold text-slate-200">{{ money(contractsUsd(), 'USD') }}</span>
            </span>
          </div>
        </div>
      </section>

      <!-- SCHEDULE -->
      <section class="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <div class="text-sm font-semibold text-slate-900">Payments this month</div>
            <div class="text-xs text-slate-600">Mark each one as received when it lands, or skip it if it won't come.</div>
          </div>
          <div class="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold" role="group" aria-label="Filter payments">
            <button
              *ngFor="let f of filters"
              type="button"
              (click)="filter = f.key"
              [attr.aria-pressed]="filter === f.key"
              class="rounded-md px-2.5 py-2"
              [ngClass]="filter === f.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
            >
              {{ f.label }} <span class="opacity-75">{{ filterCount(f.key) }}</span>
            </button>
          </div>
        </div>

        <ng-container *ngFor="let half of halves()">
          <div class="flex items-center justify-between gap-3 bg-slate-50 px-5 py-2 text-xs">
            <span class="font-semibold uppercase tracking-wide text-slate-600">{{ half.label }}</span>
            <span class="tabular-nums text-slate-600">
              <span class="font-semibold" [ngClass]="hasExtra(half.received) ? 'text-emerald-700' : 'text-slate-500'">{{ multi(half.received) }} received</span> · {{ multi(half.total) }} total
            </span>
          </div>
          <ul class="divide-y divide-slate-100">
            <li *ngFor="let o of half.items; trackBy: trackOcc" class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5" [ngClass]="{ 'bg-rose-50/50': state(o) === 'late' }">
              <!-- date tile -->
              <div
                class="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl text-center leading-none"
                [ngClass]="tile(o)"
              >
                <span class="text-[10px] font-semibold uppercase">{{ weekday(o.date) }}</span>
                <span class="mt-0.5 text-base font-bold">{{ dayNum(o.date) }}</span>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="break-words font-medium" [ngClass]="o.status === 'omitted' ? 'text-slate-400 line-through' : 'text-slate-900'">{{ plannedName(o) }}</span>
                  <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" [ngClass]="pill(o).cls">{{ pill(o).label }}</span>
                </div>
                <div class="break-words text-xs text-slate-500">{{ o.status === 'confirmed' ? 'Deposited to' : 'Goes to' }} {{ accountName(o) }}</div>
                <div *ngIf="o.confirmationNote" class="mt-0.5 line-clamp-2 text-xs italic text-slate-500">“{{ o.confirmationNote }}”</div>
              </div>

              <div class="ml-auto shrink-0 text-right sm:w-36">
                <div class="font-semibold tabular-nums" [ngClass]="o.status === 'confirmed' ? 'text-emerald-700' : o.status === 'omitted' ? 'text-slate-400 line-through' : 'text-slate-900'">
                  {{ money(o.status === 'confirmed' ? (o.receivedAmount ?? o.amount) : o.amount, o.currency) }}
                </div>
                <div *ngIf="o.status === 'confirmed' && diff(o) !== 0" class="text-xs font-medium tabular-nums" [ngClass]="diff(o) > 0 ? 'text-emerald-600' : 'text-amber-700'">
                  {{ diff(o) > 0 ? '+' : '−' }}{{ money(abs(diff(o)), o.currency) }} vs plan
                </div>
              </div>

              <!-- keeps amounts in one column when a row has no actions -->
              <div *ngIf="o.status === 'confirmed'" class="hidden sm:block sm:w-52 sm:shrink-0" aria-hidden="true"></div>
              <div *ngIf="o.status !== 'confirmed'" class="flex w-full justify-end gap-2 sm:w-52 sm:shrink-0">
                <ng-container *ngIf="o.status === 'planned'">
                  <button
                    type="button"
                    (click)="openConfirm(o)"
                    [disabled]="isWorking"
                    class="flex-1 rounded-lg px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50 sm:flex-none sm:py-2"
                    [ngClass]="state(o) === 'late' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-slate-900 hover:bg-slate-800'"
                  >
                    Mark received
                  </button>
                  <button
                    type="button"
                    (click)="omit(o)"
                    [disabled]="isWorking"
                    class="whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 sm:py-2"
                    title="This payment won't arrive this month (you can restore it)"
                  >
                    Won't come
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

        <div *ngIf="occurrences.length > 0 && visible().length === 0" class="px-5 py-8 text-center text-sm text-slate-500">
          Nothing here with this filter.
        </div>
        <div *ngIf="!isLoading && occurrences.length === 0" class="px-5 py-10 text-center text-sm text-slate-500">
          No planned income for {{ monthLabel() }}. Add a recurring source to start.
        </div>
        <div *ngIf="isLoading && occurrences.length === 0" class="space-y-2 p-5">
          <div *ngFor="let i of [1, 2, 3]" class="h-12 animate-pulse rounded-lg bg-slate-100"></div>
        </div>
      </section>

      <!-- BY ACCOUNT (only when money lands in more than one account) -->
      <section *ngIf="byAccount().length > 1" class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div class="text-sm font-semibold text-slate-900">Where it lands</div>
        <div class="mt-4 grid gap-4 md:grid-cols-2">
          <div *ngFor="let a of byAccount()">
            <div class="flex items-center justify-between gap-3 text-sm">
              <span class="truncate font-medium text-slate-900">{{ a.name }}</span>
              <span class="shrink-0 tabular-nums text-slate-600">
                <span class="font-semibold text-emerald-700">{{ money(a.received, a.currency) }}</span> / {{ money(a.total, a.currency) }}
              </span>
            </div>
            <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div class="h-full bg-emerald-500" [style.width.%]="a.total ? (a.received / a.total) * 100 : 0"></div>
            </div>
            <div class="mt-1 text-xs text-slate-500">{{ a.pending > 0 ? money(a.pending, a.currency) + ' still to come' : 'All received' }}</div>
          </div>
        </div>
      </section>

      <!-- SOURCES -->
      <section class="space-y-3">
        <div class="flex items-center justify-between gap-3 border-b border-slate-200 pb-2">
          <div>
            <div class="text-sm font-semibold text-slate-900">Recurring sources</div>
            <div class="text-xs text-slate-600">Each source creates its payments every month on the days you set.</div>
          </div>
        </div>
        <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <article
            *ngFor="let s of plannedIncomes"
            class="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            [ngClass]="{ 'opacity-60': !s.isActive }"
          >
            <div class="absolute inset-x-0 top-0 h-1" [ngClass]="s.isActive ? 'bg-gradient-to-r from-emerald-500 to-teal-500' : 'bg-slate-300'"></div>
            <div class="flex items-center gap-3">
              <div class="min-w-0 flex-1">
                <div class="truncate font-semibold text-slate-900" [title]="s.name">{{ s.name }}</div>
                <div class="truncate text-xs text-slate-500">{{ categoryName(s) }} · {{ accountName(s) }}</div>
              </div>
              <span *ngIf="!s.isActive" class="rounded-md bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">Paused</span>
              <app-action-menu [items]="sourceActions(s)" />
            </div>
            <div class="mt-3 flex items-end justify-between gap-3">
              <div>
                <div class="text-xl font-semibold tabular-nums text-slate-900">{{ money(s.amount, s.currency) }}</div>
                <div class="text-xs text-slate-500">per payment</div>
              </div>
              <div class="text-right">
                <div class="text-sm font-semibold tabular-nums text-slate-700">{{ money(s.amount * s.daysOfMonth.length, s.currency) }}</div>
                <div class="text-xs text-slate-500">per month</div>
              </div>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
              Paid on the
              <span *ngFor="let d of s.daysOfMonth; let last = last" class="rounded-md bg-slate-100 px-1.5 py-0.5 font-semibold tabular-nums text-slate-700">{{ ordinal(d) }}</span>
              of each month
            </div>
          </article>
          <button
            type="button"
            (click)="openCreate()"
            class="flex min-h-[6rem] items-center justify-center rounded-2xl border border-dashed border-slate-300 text-sm font-semibold text-slate-600 hover:border-slate-400 hover:text-slate-800"
          >
            + Add source
          </button>
        </div>
      </section>
    </div>

    <div *ngIf="notice" class="fixed bottom-4 right-4 z-50 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white shadow-lg" role="status">
      {{ notice }}
    </div>

    <div
      *ngIf="isModalOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
    >
      <div class="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">
            {{ editing ? 'Edit planned income' : 'New planned income' }}
          </div>
          <button class="text-slate-400" (click)="closeModal()">X</button>
        </div>

        <form class="mt-4 space-y-4" [formGroup]="form" (ngSubmit)="save()">
          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Name</label>
            <input
              formControlName="name"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Account</label>
              <select
                formControlName="accountId"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                (change)="syncCurrency()"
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
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="">Select category</option>
                <option *ngFor="let category of categories" [value]="category._id">
                  {{ category.name }}
                </option>
              </select>
            </div>
          </div>

          <div class="grid gap-4 md:grid-cols-3">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Amount</label>
              <input
                formControlName="amount"
                type="number"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Currency</label>
              <select
                formControlName="currency"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="USD">USD</option>
                <option value="NIO">NIO</option>
              </select>
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Days</label>
              <input
                formControlName="daysOfMonth"
                placeholder="15,30"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Notes</label>
            <textarea
              formControlName="notes"
              rows="3"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            ></textarea>
          </div>

          <label class="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" formControlName="isActive" />
            Active
          </label>

          <div *ngIf="error" class="text-sm text-red-600">{{ error }}</div>

          <div class="flex justify-end gap-3">
            <button type="button" class="text-sm text-slate-500" (click)="closeModal()">
              Cancel
            </button>
            <button
              type="submit"
              class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white"
              [disabled]="form.invalid || isSaving"
            >
              {{ isSaving ? 'Saving...' : 'Save' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <div
      *ngIf="isConfirmModalOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
      (click)="closeConfirm()"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" aria-labelledby="confirm-title" (click)="$event.stopPropagation()">
        <div class="flex items-center justify-between">
          <div id="confirm-title" class="text-lg font-semibold">Mark as received</div>
          <button type="button" class="-m-2 p-2 text-slate-500 hover:text-slate-800" (click)="closeConfirm()" aria-label="Close">X</button>
        </div>
        <div *ngIf="confirmingOccurrence as o" class="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <span class="font-semibold">{{ plannedName(o) }}</span> · planned {{ money(o.amount, o.currency) }} on {{ shortDate(o.date) }} · {{ accountName(o) }}
        </div>

        <form class="mt-4 space-y-4" [formGroup]="confirmForm" (ngSubmit)="confirmSubmit()">
          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label for="rcv-amount" class="text-xs font-semibold uppercase tracking-wide text-slate-600">Amount received</label>
              <input id="rcv-amount" formControlName="receivedAmount" type="number" step="0.01" inputmode="decimal" class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label for="rcv-date" class="text-xs font-semibold uppercase tracking-wide text-slate-600">Date received</label>
              <input id="rcv-date" formControlName="receivedDate" type="date" class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div *ngIf="confirmDiff() as d" class="-mt-1 text-xs" [ngClass]="d.value > 0 ? 'text-emerald-700' : 'text-amber-700'">
            {{ d.value > 0 ? money(d.value, d.currency) + ' more than planned.' : money(-d.value, d.currency) + ' less than planned (recorded as fees).' }}
          </div>

          <div>
            <label for="rcv-note" class="text-xs font-semibold uppercase tracking-wide text-slate-600">Note (optional)</label>
            <input id="rcv-note" formControlName="note" class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="e.g. includes bonus" />
          </div>
          <div class="text-xs text-slate-500">This records an income transaction in {{ confirmingOccurrence ? accountName(confirmingOccurrence) : 'the account' }}.</div>

          <div *ngIf="confirmError" class="text-sm text-red-600">{{ confirmError }}</div>

          <div class="flex justify-end gap-3">
            <button type="button" class="px-2 py-2 text-sm text-slate-500" (click)="closeConfirm()">Cancel</button>
            <button type="submit" class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white disabled:opacity-50" [disabled]="confirmForm.invalid || isWorking">
              {{ isWorking ? 'Saving…' : 'Mark received' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class PlannedIncomesComponent implements OnInit {
  plannedIncomes: PlannedIncomeItem[] = [];
  occurrences: PlannedIncomeOccurrence[] = [];
  projection: ProjectionItem | null = null;
  accounts: AccountItem[] = [];
  categories: CategoryItem[] = [];
  isModalOpen = false;
  isConfirmModalOpen = false;
  isSaving = false;
  isWorking = false;
  isLoading = false;
  error = '';
  confirmError = '';
  notice = '';
  editing: PlannedIncomeItem | null = null;
  confirmingOccurrence: PlannedIncomeOccurrence | null = null;
  form: FormGroup;
  confirmForm: FormGroup;
  readonly currentMonth = this.todayKey().slice(0, 7);
  selectedMonth = this.currentMonth;
  filter: Filter = 'all';
  fxRate = 36;
  readonly filters: Array<{ key: Filter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'To come' },
    { key: 'received', label: 'Received' },
    { key: 'skipped', label: 'Skipped' },
  ];

  /** Derived views are cached per `occurrences` array (replaced on every load). */
  private cacheFor: PlannedIncomeOccurrence[] | null = null;
  private cacheFilter: Filter | null = null;
  private cache: {
    totals: ReturnType<PlannedIncomesComponent['computeTotals']>;
    halves: ReturnType<PlannedIncomesComponent['computeHalves']>;
    byAccount: ReturnType<PlannedIncomesComponent['computeByAccount']>;
    visible: PlannedIncomeOccurrence[];
  } | null = null;

  constructor(
    private readonly fb: FormBuilder,
    private readonly plannedIncomesApi: PlannedIncomesApiService,
    private readonly reportsApi: ReportsApiService,
    private readonly accountsApi: AccountsApiService,
    private readonly categoriesApi: CategoriesApiService,
    private readonly settingsApi: SettingsApiService,
    private readonly confirmDialog: ConfirmService,
  ) {
    this.form = this.fb.group({
      name: ['', [Validators.required]],
      amount: [0, [Validators.required, Validators.min(0)]],
      currency: ['USD', [Validators.required]],
      accountId: ['', [Validators.required]],
      categoryId: ['', [Validators.required]],
      daysOfMonth: ['15,30', [Validators.required]],
      notes: [''],
      isActive: [true],
    });
    this.confirmForm = this.fb.group({
      receivedAmount: [0, [Validators.required, Validators.min(0.01)]],
      receivedDate: ['', [Validators.required]],
      note: [''],
    });
  }

  ngOnInit() {
    this.loadReferences();
    this.loadPlanned();
    this.loadMonth();
    this.settingsApi.list().subscribe({
      next: (items) => {
        const parsed = Number(items.find((item) => item.key === 'fxUsdToNio')?.value);
        if (Number.isFinite(parsed) && parsed > 0) this.fxRate = parsed;
      },
    });
  }

  loadReferences() {
    this.accountsApi.list().subscribe({ next: (items) => (this.accounts = items) });
    this.categoriesApi.list({ type: 'income' }).subscribe({ next: (items) => (this.categories = items) });
  }

  loadPlanned() {
    this.plannedIncomesApi.list().subscribe({ next: (items) => (this.plannedIncomes = items) });
  }

  loadMonth() {
    const month = this.selectedMonth;
    this.isLoading = true;
    this.plannedIncomesApi.occurrences(month).subscribe({
      next: (items) => {
        if (month !== this.selectedMonth) return;
        this.occurrences = items;
        this.isLoading = false;
      },
      error: () => (this.isLoading = false),
    });
    this.projection = null;
    this.reportsApi.projections(month).subscribe({
      next: (data) => {
        if (month === this.selectedMonth) this.projection = data;
      },
    });
  }

  // ---------------------------------------------------------------- month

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

  monthLabel(): string {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    if (!y || !m) return this.selectedMonth;
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  // ---------------------------------------------------------------- derived

  private derived() {
    if (this.cacheFor !== this.occurrences || this.cacheFilter !== this.filter || !this.cache) {
      const visible = this.occurrences
        .filter((o) => this.matches(o, this.filter))
        .sort(
          (a, b) =>
            this.dateKey(a.date).localeCompare(this.dateKey(b.date)) ||
            Number(a.status !== 'planned') - Number(b.status !== 'planned'),
        );
      this.cache = {
        totals: this.computeTotals(),
        halves: this.computeHalves(visible),
        byAccount: this.computeByAccount(),
        visible,
      };
      this.cacheFor = this.occurrences;
      this.cacheFilter = this.filter;
    }
    return this.cache;
  }

  totals() {
    return this.derived().totals;
  }

  halves() {
    return this.derived().halves;
  }

  byAccount() {
    return this.derived().byAccount;
  }

  visible() {
    return this.derived().visible;
  }

  /**
   * month = received (actual amounts) + still to come (planned amounts).
   * extra/short compare what arrived with what was planned for those payments.
   */
  private computeTotals() {
    const t = {
      month: zero(),
      received: zero(),
      pending: zero(),
      overdue: zero(),
      extra: zero(),
      short: zero(),
      planned: zero(),
      count: 0,
      receivedCount: 0,
      pendingCount: 0,
      overdueCount: 0,
    };
    for (const o of this.occurrences) {
      if (o.status === 'omitted') continue;
      t.count++;
      if (o.status === 'confirmed') {
        const got = o.receivedAmount ?? o.amount;
        t.received[o.currency] += got;
        t.month[o.currency] += got;
        t.planned[o.currency] += o.amount;
        t.receivedCount++;
        const d = got - o.amount;
        if (d > 0) t.extra[o.currency] += d;
        if (d < 0) t.short[o.currency] -= d;
      } else {
        t.pending[o.currency] += o.amount;
        t.month[o.currency] += o.amount;
        t.pendingCount++;
        if (this.state(o) === 'late') {
          t.overdue[o.currency] += o.amount;
          t.overdueCount++;
        }
      }
    }
    return t;
  }

  /** Split by fortnight (1–15, 16–end), the same windows as the bi-weekly planner. */
  private computeHalves(visible: PlannedIncomeOccurrence[]) {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const short = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
    const halves = [
      { label: `${short} 1 – 15`, items: [] as PlannedIncomeOccurrence[], total: zero(), received: zero() },
      { label: `${short} 16 – ${last}`, items: [] as PlannedIncomeOccurrence[], total: zero(), received: zero() },
    ];
    for (const o of this.occurrences) {
      if (o.status === 'omitted') continue;
      const h = halves[this.dayNum(o.date) <= 15 ? 0 : 1];
      h.total[o.currency] += o.status === 'confirmed' ? (o.receivedAmount ?? o.amount) : o.amount;
      if (o.status === 'confirmed') h.received[o.currency] += o.receivedAmount ?? o.amount;
    }
    for (const o of visible) halves[this.dayNum(o.date) <= 15 ? 0 : 1].items.push(o);
    return halves.filter((h) => h.items.length > 0);
  }

  private computeByAccount() {
    const map = new Map<string, { name: string; currency: Currency; total: number; received: number; pending: number }>();
    for (const o of this.occurrences) {
      if (o.status === 'omitted') continue;
      const id = typeof o.accountId === 'string' ? o.accountId : o.accountId?._id;
      const row = map.get(id) ?? { name: this.accountName(o), currency: o.currency, total: 0, received: 0, pending: 0 };
      if (o.status === 'confirmed') {
        row.received += o.receivedAmount ?? o.amount;
        row.total += o.receivedAmount ?? o.amount;
      } else {
        row.pending += o.amount;
        row.total += o.amount;
      }
      map.set(id, row);
    }
    return [...map.values()];
  }

  bar() {
    const t = this.totals();
    const usd = (v: Multi) => v.USD + v.NIO / this.fxRate;
    const all = usd(t.month);
    if (!all) return { received: 0, overdue: 0, upcoming: 0 };
    return {
      received: (usd(t.received) / all) * 100,
      overdue: (usd(t.overdue) / all) * 100,
      upcoming: ((usd(t.pending) - usd(t.overdue)) / all) * 100,
    };
  }

  progressPct() {
    return Math.round(this.bar().received);
  }

  nextDue() {
    const today = this.todayKey();
    return (
      this.occurrences
        .filter((o) => o.status === 'planned' && this.dateKey(o.date) >= today)
        .sort((a, b) => this.dateKey(a.date).localeCompare(this.dateKey(b.date)))[0] ?? null
    );
  }

  activeSources() {
    return this.plannedIncomes.filter((s) => s.isActive).length;
  }

  contractsUsd() {
    const p = this.projection;
    if (!p) return 0;
    return (p.contractUsd ?? 0) + (p.contractNio ?? 0) / this.fxRate;
  }

  private matches(o: PlannedIncomeOccurrence, f: Filter) {
    if (f === 'pending') return o.status === 'planned';
    if (f === 'received') return o.status === 'confirmed';
    if (f === 'skipped') return o.status === 'omitted';
    return true;
  }

  filterCount(f: Filter) {
    return this.occurrences.filter((o) => this.matches(o, f)).length;
  }

  // ---------------------------------------------------------------- rows

  state(o: PlannedIncomeOccurrence): RowState {
    if (o.status === 'confirmed') return 'received';
    if (o.status === 'omitted') return 'skipped';
    const days = this.daysUntil(o.date);
    if (days < 0) return 'late';
    if (days === 0) return 'today';
    if (days <= 7) return 'soon';
    return 'upcoming';
  }

  pill(o: PlannedIncomeOccurrence) {
    const days = this.daysUntil(o.date);
    switch (this.state(o)) {
      case 'received':
        return { label: 'Received', cls: 'bg-emerald-50 text-emerald-700' };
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

  tile(o: PlannedIncomeOccurrence) {
    switch (this.state(o)) {
      case 'received':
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

  diff(o: PlannedIncomeOccurrence) {
    return Math.round(((o.receivedAmount ?? o.amount) - o.amount) * 100) / 100;
  }

  trackOcc(_: number, o: PlannedIncomeOccurrence) {
    return o._id;
  }

  // ---------------------------------------------------------------- dates
  // Occurrence dates are calendar days stored at UTC midnight; read the
  // YYYY-MM-DD part so "day 15" never shows as the 14th in Nicaragua.

  private dateKey(value?: string) {
    return String(value ?? '').slice(0, 10);
  }

  private todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private asLocalDate(value?: string) {
    const [y, m, d] = this.dateKey(value).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  private daysUntil(value?: string) {
    const [y, m, d] = this.todayKey().split('-').map(Number);
    const today = new Date(y, m - 1, d).getTime();
    return Math.round((this.asLocalDate(value).getTime() - today) / 86_400_000);
  }

  dayNum(value?: string) {
    return Number(this.dateKey(value).slice(8, 10)) || 0;
  }

  weekday(value?: string) {
    return this.asLocalDate(value).toLocaleDateString('en-US', { weekday: 'short' });
  }

  shortDate(value?: string) {
    if (!value) return '—';
    return this.asLocalDate(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  // ---------------------------------------------------------------- format

  money(amount: number, currency: Currency) {
    const sign = amount < 0 ? '-' : '';
    const value = Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${sign}${currency === 'NIO' ? 'C$' : '$'}${value}`;
  }

  /** "$5,710.00" or "$5,710.00 + C$3,000.00"; C$ only when present. */
  multi(v: Multi, plus = false) {
    const parts: string[] = [];
    if (v.USD || !v.NIO) parts.push(this.money(v.USD, 'USD'));
    if (v.NIO) parts.push(this.money(v.NIO, 'NIO'));
    return (plus ? '+' : '') + parts.join(' + ');
  }

  /** One clause: net difference between what arrived and what was planned for it. */
  netVsPlan() {
    const t = this.totals();
    const net: Multi = { USD: t.extra.USD - t.short.USD, NIO: t.extra.NIO - t.short.NIO };
    const parts: string[] = [];
    for (const c of ['USD', 'NIO'] as Currency[]) {
      if (Math.abs(net[c]) > 0.004) parts.push(`${net[c] > 0 ? '+' : '−'}${this.money(Math.abs(net[c]), c)}`);
    }
    if (!parts.length) return null;
    return { label: `${parts.join(' ')} vs plan so far`, up: net.USD + net.NIO / this.fxRate > 0 };
  }

  ordinal(n: number) {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
    return `${n}${s}`;
  }

  hasExtra(v: Multi) {
    return v.USD > 0.004 || v.NIO > 0.004;
  }

  abs(v: number) {
    return Math.abs(v);
  }

  accountName(item: PlannedIncomeItem | PlannedIncomeOccurrence) {
    const account = item.accountId as { _id: string; name: string } | string;
    if (typeof account !== 'string') return account?.name || '';
    return this.accounts.find((a) => a._id === account)?.name ?? 'account';
  }

  categoryName(item: PlannedIncomeItem) {
    const category = item.categoryId as { _id: string; name: string } | string;
    return typeof category === 'string' ? this.categories.find((c) => c._id === category)?.name ?? '' : category?.name || '';
  }

  plannedName(item: PlannedIncomeOccurrence) {
    const planned = item.plannedIncomeId as { _id: string; name: string } | string;
    if (typeof planned !== 'string') return planned?.name || '';
    return this.plannedIncomes.find((p) => p._id === planned)?.name ?? '';
  }

  private flash(message: string) {
    this.notice = message;
    setTimeout(() => (this.notice = ''), 3500);
  }

  // ---------------------------------------------------------------- sources

  openCreate() {
    this.editing = null;
    this.error = '';
    this.form.reset({
      name: '',
      amount: 0,
      currency: 'USD',
      accountId: '',
      categoryId: '',
      daysOfMonth: '15,30',
      notes: '',
      isActive: true,
    });
    this.isModalOpen = true;
  }

  sourceActions(item: PlannedIncomeItem): ActionMenuItem[] {
    return [
      { label: 'Edit', action: () => this.openEdit(item) },
      { label: item.isActive ? 'Pause' : 'Resume', action: () => this.toggleActive(item) },
      { label: 'Delete', action: () => this.remove(item), danger: true },
    ];
  }

  openEdit(item: PlannedIncomeItem) {
    this.editing = item;
    this.error = '';
    this.form.reset({
      name: item.name,
      amount: item.amount,
      currency: item.currency,
      accountId: typeof item.accountId === 'string' ? item.accountId : item.accountId?._id || '',
      categoryId: typeof item.categoryId === 'string' ? item.categoryId : item.categoryId?._id || '',
      daysOfMonth: item.daysOfMonth.join(', '),
      notes: item.notes || '',
      isActive: item.isActive,
    });
    this.isModalOpen = true;
  }

  closeModal() {
    this.isModalOpen = false;
    this.error = '';
  }

  syncCurrency() {
    const account = this.accounts.find((item) => item._id === this.form.value.accountId);
    if (account) this.form.patchValue({ currency: account.currency });
  }

  save() {
    if (this.form.invalid) return;
    const days = this.parseDays(String(this.form.value.daysOfMonth || ''));
    if (days.length === 0) {
      this.error = 'Add at least one day between 1 and 31 (e.g. 15, 30).';
      return;
    }
    this.isSaving = true;
    this.error = '';
    const payload = {
      name: String(this.form.value.name || ''),
      amount: Number(this.form.value.amount || 0),
      currency: (this.form.value.currency || 'USD') as Currency,
      accountId: String(this.form.value.accountId || ''),
      categoryId: String(this.form.value.categoryId || ''),
      daysOfMonth: days,
      notes: String(this.form.value.notes || ''),
      isActive: Boolean(this.form.value.isActive),
    };
    const request = this.editing
      ? this.plannedIncomesApi.update(this.editing._id, payload)
      : this.plannedIncomesApi.create(payload);
    request.subscribe({
      next: () => {
        this.isSaving = false;
        this.isModalOpen = false;
        this.loadPlanned();
        this.loadMonth();
      },
      error: () => {
        this.error = 'Unable to save planned income';
        this.isSaving = false;
      },
    });
  }

  async remove(item: PlannedIncomeItem) {
    const confirmed = await this.confirmDialog.open({
      title: 'Delete planned income',
      message: `Delete "${item.name}"? Future planned payments will be removed. Payments already received stay intact. This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!confirmed) return;
    this.plannedIncomesApi.remove(item._id).subscribe({
      next: () => {
        this.plannedIncomes = this.plannedIncomes.filter((p) => p._id !== item._id);
        this.loadPlanned();
        this.loadMonth();
      },
      error: (err) => {
        const message = Array.isArray(err?.error?.message) ? err.error.message.join(', ') : err?.error?.message;
        this.flash(message || 'Unable to delete planned income');
      },
    });
  }

  toggleActive(item: PlannedIncomeItem) {
    this.plannedIncomesApi.update(item._id, { isActive: !item.isActive }).subscribe({
      next: () => {
        this.loadPlanned();
        this.loadMonth();
      },
    });
  }

  parseDays(raw: string) {
    return [
      ...new Set(
        raw
          .split(/[\s,;]+/)
          .map((value) => Number(value.trim()))
          .filter((value) => Number.isInteger(value) && value > 0 && value <= 31),
      ),
    ].sort((a, b) => a - b);
  }

  // ---------------------------------------------------------------- payments

  openConfirm(item: PlannedIncomeOccurrence) {
    this.confirmingOccurrence = item;
    this.confirmError = '';
    const planned = this.dateKey(item.date);
    const today = this.todayKey();
    this.confirmForm.reset({
      receivedAmount: item.amount,
      // early payments land today; late or on-time ones on the planned day
      receivedDate: planned > today ? today : planned,
      note: item.confirmationNote || '',
    });
    this.isConfirmModalOpen = true;
  }

  closeConfirm() {
    if (this.isWorking) return;
    this.isConfirmModalOpen = false;
    this.confirmError = '';
    this.confirmingOccurrence = null;
  }

  confirmDiff() {
    const o = this.confirmingOccurrence;
    const got = Number(this.confirmForm.value.receivedAmount);
    if (!o || !(got > 0)) return null;
    const value = Math.round((got - o.amount) * 100) / 100;
    return value === 0 ? null : { value, currency: o.currency };
  }

  confirmSubmit() {
    const o = this.confirmingOccurrence;
    if (this.confirmForm.invalid || !o) return;
    this.isWorking = true;
    this.confirmError = '';
    const payload = {
      receivedAmount: Number(this.confirmForm.value.receivedAmount ?? 0),
      receivedDate: String(this.confirmForm.value.receivedDate || '') || undefined,
      note: String(this.confirmForm.value.note || ''),
    };
    this.plannedIncomesApi.confirmOccurrence(o._id, payload).subscribe({
      next: () => {
        this.isWorking = false;
        const name = this.plannedName(o);
        this.closeConfirm();
        this.flash(`${name} marked as received.`);
        this.loadMonth();
      },
      error: (error) => {
        const message = Array.isArray(error?.error?.message) ? error.error.message.join(', ') : error?.error?.message;
        this.confirmError = message || 'Unable to confirm income';
        this.isWorking = false;
      },
    });
  }

  omit(item: PlannedIncomeOccurrence) {
    if (item.status !== 'planned') return;
    this.isWorking = true;
    this.plannedIncomesApi.omitOccurrence(item._id).subscribe({
      next: () => {
        this.isWorking = false;
        this.flash(`${this.plannedName(item)} skipped for ${this.shortDate(item.date)}. You can restore it.`);
        this.loadMonth();
      },
      error: () => (this.isWorking = false),
    });
  }

  reactivate(item: PlannedIncomeOccurrence) {
    if (item.status !== 'omitted') return;
    this.isWorking = true;
    this.plannedIncomesApi.reactivateOccurrence(item._id).subscribe({
      next: () => {
        this.isWorking = false;
        this.loadMonth();
      },
      error: () => (this.isWorking = false),
    });
  }
}
