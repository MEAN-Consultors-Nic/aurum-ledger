import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccountItem } from '../../core/models/account.model';
import { CategoryItem } from '../../core/models/category.model';
import { Currency } from '../../core/models/fortnight-plan.model';
import { SavingsContribution, SavingsPlanItem } from '../../core/models/savings-plan.model';
import { AccountsApiService } from '../../core/services/accounts-api.service';
import { CategoriesApiService } from '../../core/services/categories-api.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { SavingsPlansApiService } from '../../core/services/savings-plans-api.service';
import { SettingsApiService } from '../../core/services/settings-api.service';
import { ActionMenuComponent, ActionMenuItem } from '../../shared/action-menu/action-menu.component';

type PlanForm = {
  name: string;
  /** '' = none chosen, 'new' = create a savings account inline. */
  toAccountId: string;
  newAccountName: string;
  newAccountCurrency: Currency;
  amount: number | null;
  day1: number | null;
  day2: number | null;
  startDate: string;
  payoutDate: string;
  defaultFromAccountId: string;
  notes: string;
};

type RecordForm = {
  plan: SavingsPlanItem;
  /** Scheduled contribution being confirmed; null = an extra one. */
  occurrence: SavingsContribution | null;
  amount: number | null;
  fromAccountId: string;
  date: string;
  note: string;
};

type PayoutForm = {
  plan: SavingsPlanItem;
  amount: number | null;
  toAccountId: string;
  date: string;
  categoryId: string;
  closePlan: boolean;
  nextPayoutDate: string;
  note: string;
};

@Component({
  selector: 'app-savings',
  standalone: true,
  imports: [CommonModule, FormsModule, ActionMenuComponent],
  template: `
    <div class="space-y-6">
      <header class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div class="min-w-0">
          <div class="text-2xl font-semibold tracking-tight text-slate-900">Savings</div>
          <div class="mt-1 text-sm text-slate-500">
            Money you set aside on a schedule (a factory savings scheme, a circle). Each contribution is a transfer to a
            savings account you own — never an expense.
          </div>
        </div>
        <button
          (click)="openCreate()"
          class="self-start whitespace-nowrap rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-white sm:self-auto"
        >
          + New savings plan
        </button>
      </header>

      <div
        *ngIf="actionError"
        class="flex items-start justify-between gap-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
      >
        <span class="min-w-0 break-words">{{ actionError }}</span>
        <button type="button" class="text-red-400 hover:text-red-600" (click)="actionError = ''">X</button>
      </div>
      <div
        *ngIf="notice"
        class="flex items-start justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
      >
        <span class="min-w-0 break-words">{{ notice }}</span>
        <button type="button" class="text-emerald-500 hover:text-emerald-700" (click)="notice = ''">X</button>
      </div>

      <div
        *ngIf="overdueTotal() > 0"
        class="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3"
      >
        <div class="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-100 text-sm font-bold text-rose-700">!</div>
        <div class="min-w-0">
          <div class="text-sm font-semibold text-rose-900">
            {{ overdueTotal() }} contribution{{ overdueTotal() === 1 ? '' : 's' }} not recorded yet
          </div>
          <div class="text-xs text-rose-800">Open the history to confirm what you handed over, or omit what did not happen.</div>
        </div>
      </div>

      <div *ngIf="loading" class="rounded-xl border border-slate-200 bg-white px-5 py-10 text-center text-sm text-slate-500">Loading…</div>

      <div
        *ngIf="!loading && plans.length === 0"
        class="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center"
      >
        <div class="text-sm font-semibold text-slate-900">No savings plans yet</div>
        <div class="mx-auto mt-1 max-w-md text-sm text-slate-500">
          Create one for what you hand over every fortnight. It shows up in the bi-weekly planner by itself.
        </div>
        <button (click)="openCreate()" class="mt-4 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-white">
          + New savings plan
        </button>
      </div>

      <ul *ngIf="plans.length > 0" class="space-y-4">
        <li *ngFor="let p of plans" class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm" [class.opacity-70]="!p.isActive">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="break-words text-base font-semibold text-slate-900">{{ p.name }}</span>
                <span
                  class="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
                  [ngClass]="p.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'"
                  >{{ p.isActive ? 'Active' : 'Inactive' }}</span
                >
                <span *ngIf="p.overdueCount > 0" class="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-rose-700"
                  >{{ p.overdueCount }} overdue</span
                >
              </div>
              <div class="mt-1 break-words text-xs text-slate-500">
                Into {{ p.toAccount?.name || 'a savings account' }} · {{ p.currency }} · days {{ p.daysOfMonth.join(' & ') }}
                <span *ngIf="p.defaultFromAccount"> · usually from {{ p.defaultFromAccount.name }}</span>
              </div>
            </div>
            <app-action-menu [items]="planActions(p)" />
          </div>

          <div class="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div class="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
              <div class="text-[10px] uppercase tracking-wide text-slate-400">Per fortnight</div>
              <div class="truncate text-sm font-semibold text-slate-900">{{ fmt(p.amountPerPeriod, p.currency) }}</div>
            </div>
            <div class="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
              <div class="text-[10px] uppercase tracking-wide text-slate-400">Saved so far</div>
              <div class="truncate text-sm font-semibold text-emerald-700">{{ fmt(p.accountBalance, p.currency) }}</div>
              <div class="text-[11px] text-slate-500">{{ p.contributionsThisCycle }} contribution{{ p.contributionsThisCycle === 1 ? '' : 's' }} this cycle</div>
            </div>
            <div class="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
              <div class="text-[10px] uppercase tracking-wide text-slate-400">Next contribution</div>
              <div class="truncate text-sm font-semibold text-slate-900">{{ p.nextContribution ? dayLabel(p.nextContribution.day) : '—' }}</div>
              <div *ngIf="p.nextContribution" class="truncate text-[11px] text-slate-500">{{ fmt(p.nextContribution.amount, p.currency) }}</div>
            </div>
            <div class="min-w-0 rounded-lg bg-slate-50 px-3 py-2">
              <div class="text-[10px] uppercase tracking-wide text-slate-400">Payout</div>
              <div class="truncate text-sm font-semibold text-slate-900">{{ p.payoutDay ? dayLabel(p.payoutDay, true) : 'Not set' }}</div>
              <div *ngIf="p.projectedTotal !== null" class="truncate text-[11px] text-slate-500">≈ {{ fmt(p.projectedTotal, p.currency) }} by then</div>
            </div>
          </div>

          <div *ngIf="p.cycleProgress !== null" class="mt-4">
            <div class="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span class="min-w-0 truncate">{{ timeLeft(p) }}</span>
              <span class="shrink-0 font-semibold text-slate-900">{{ percent(p.cycleProgress) }}% of the time elapsed</span>
            </div>
            <div class="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div class="h-full bg-emerald-500 transition-all" [style.width.%]="percent(p.cycleProgress)"></div>
            </div>
          </div>

          <div class="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              (click)="openRecord(p, null)"
              class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50"
            >
              Record contribution
            </button>
            <button
              type="button"
              (click)="openHistory(p)"
              class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50"
            >
              History
            </button>
          </div>
        </li>
      </ul>
    </div>

    <!-- CREATE / EDIT -->
    <div
      *ngIf="planForm as f"
      class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6 sm:py-8"
      (click)="closeForm()"
    >
      <div class="w-full max-w-xl rounded-2xl bg-white shadow-xl" (click)="$event.stopPropagation()" role="dialog" aria-modal="true">
        <div class="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div class="min-w-0">
            <div class="text-lg font-semibold text-slate-900">{{ editing ? 'Edit savings plan' : 'New savings plan' }}</div>
            <div class="text-sm text-slate-500">{{ editing ? 'Changing the amount applies to upcoming contributions only.' : 'What you set aside every fortnight.' }}</div>
          </div>
          <button class="text-slate-400 hover:text-slate-600" (click)="closeForm()">✕</button>
        </div>
        <form class="space-y-4 px-5 py-5" (ngSubmit)="submitForm()">
          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Name</label>
            <input [(ngModel)]="f.name" name="name" required maxlength="120" placeholder="Factory savings" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Savings account</label>
            <select [(ngModel)]="f.toAccountId" name="toAccountId" required [disabled]="isLocked()" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-50">
              <option value="">Select a savings account</option>
              <option *ngFor="let a of savingsAccounts()" [value]="a._id">{{ a.name }} · {{ a.currency }}</option>
              <option *ngIf="!(editing && editingLocked)" value="new">+ Create a savings account…</option>
            </select>
            <div *ngIf="editing && editingLocked" class="mt-1 text-[11px] text-slate-500">It already holds contributions, so it cannot change.</div>
          </div>
          <div *ngIf="f.toAccountId === 'new'" class="grid gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-3 sm:grid-cols-[1fr_auto]">
            <div class="min-w-0">
              <label class="text-[11px] font-semibold uppercase tracking-wide text-slate-600">New account name</label>
              <input [(ngModel)]="f.newAccountName" name="newAccountName" required placeholder="Factory savings account" class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Currency</label>
              <select [(ngModel)]="f.newAccountCurrency" name="newAccountCurrency" class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                <option value="NIO">C$ (NIO)</option>
                <option value="USD">$ (USD)</option>
              </select>
            </div>
            <div class="text-[11px] text-slate-500 sm:col-span-2">A savings-type account: counted in net worth, kept out of “Cash on hand”.</div>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Amount per fortnight ({{ formCurrencySymbol() }})</label>
              <input [(ngModel)]="f.amount" name="amount" type="number" min="0.01" step="0.01" required class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Usually paid from</label>
              <select [(ngModel)]="f.defaultFromAccountId" name="defaultFromAccountId" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <option value="">Choose each time</option>
                <option *ngFor="let a of sourceAccounts(f.toAccountId)" [value]="a._id">{{ accountLabel(a) }}</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">1st day</label>
              <input [(ngModel)]="f.day1" name="day1" type="number" min="1" max="31" required class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">2nd day</label>
              <input [(ngModel)]="f.day2" name="day2" type="number" min="1" max="31" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div class="col-span-2 min-w-0">
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Starts</label>
              <input [(ngModel)]="f.startDate" name="startDate" type="date" required class="mt-1 w-full min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div class="-mt-2 text-[11px] text-slate-500">Day 30 becomes the last day in short months.</div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Payout date (when it comes back)</label>
            <input [(ngModel)]="f.payoutDate" name="payoutDate" type="date" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Notes</label>
            <input [(ngModel)]="f.notes" name="notes" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>

          <div *ngIf="modalError" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{{ modalError }}</div>
          <div class="flex justify-end gap-3">
            <button type="button" class="text-sm text-slate-500" (click)="closeForm()">Cancel</button>
            <button type="submit" [disabled]="busy" class="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white disabled:opacity-50">
              {{ busy ? 'Saving…' : editing ? 'Save changes' : 'Create plan' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- HISTORY -->
    <div
      *ngIf="history as h"
      class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6 sm:py-8"
      (click)="history = null"
    >
      <div class="w-full max-w-2xl rounded-2xl bg-white shadow-xl" (click)="$event.stopPropagation()" role="dialog" aria-modal="true">
        <div class="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div class="min-w-0">
            <div class="text-lg font-semibold text-slate-900">Contribution history</div>
            <div class="break-words text-sm text-slate-500">{{ h.plan.name }} · {{ fmt(h.plan.amountPerPeriod, h.plan.currency) }} per fortnight</div>
          </div>
          <button class="text-slate-400 hover:text-slate-600" (click)="history = null">✕</button>
        </div>
        <div *ngIf="historyError" class="mx-5 mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{{ historyError }}</div>
        <div *ngIf="h.items.length === 0" class="px-5 py-8 text-center text-sm text-slate-500">No contributions scheduled.</div>
        <ul class="divide-y divide-slate-100">
          <li *ngFor="let c of h.items" class="flex items-center gap-3 px-5 py-3">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-medium text-slate-900">{{ dayLabel(c.day, true) }}</span>
                <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase" [ngClass]="statusClass(c)">{{ statusLabel(c) }}</span>
                <span *ngIf="c.extra" class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">Extra</span>
              </div>
              <div class="mt-0.5 break-words text-xs text-slate-500">
                <ng-container *ngIf="c.status === 'confirmed'">
                  Saved {{ fmt(c.paidAmount ?? c.amount, c.currency) }}
                  <span *ngIf="c.fromAccountId"> from {{ accountName(c.fromAccountId) }}</span>
                  <span *ngIf="c.accountCurrency && c.accountCurrency !== c.currency && c.accountAmount"> ({{ fmt(c.accountAmount, c.accountCurrency) }} at {{ c.exchangeRate }})</span>
                  <span *ngIf="c.paidDay && c.paidDay !== c.day"> · on {{ dayLabel(c.paidDay) }}</span>
                </ng-container>
                <ng-container *ngIf="c.status !== 'confirmed'">Expected {{ fmt(c.amount, c.currency) }}</ng-container>
              </div>
            </div>
            <app-action-menu [items]="contributionActions(h.plan, c)" />
          </li>
        </ul>
        <div *ngIf="h.plan.payouts.length > 0" class="border-t border-slate-100 px-5 py-4">
          <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Payouts received</div>
          <ul class="mt-2 space-y-1 text-sm text-slate-700">
            <li *ngFor="let o of h.plan.payouts" class="break-words">
              {{ o.day ? dayLabel(o.day, true) : '' }} · {{ fmt(o.amount, h.plan.currency) }}
              <span *ngIf="o.interest > 0" class="text-emerald-700">(incl. {{ fmt(o.interest, h.plan.currency) }} extra)</span>
              → {{ accountName(o.toAccountId) }}
            </li>
          </ul>
        </div>
        <div class="flex justify-end border-t border-slate-100 px-5 py-4">
          <button type="button" (click)="openRecord(h.plan, null)" class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700 hover:bg-slate-50">
            + Extra contribution
          </button>
        </div>
      </div>
    </div>

    <!-- RECORD CONTRIBUTION -->
    <div
      *ngIf="recordForm as r"
      class="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6 sm:py-8"
      (click)="recordForm = null"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl sm:p-6" (click)="$event.stopPropagation()" role="dialog" aria-modal="true">
        <div class="text-lg font-semibold text-slate-900">Record contribution</div>
        <div class="mt-1 break-words text-xs text-slate-500">
          {{ r.plan.name }}<span *ngIf="r.occurrence"> · due {{ dayLabel(r.occurrence.day, true) }}</span> · goes to
          {{ r.plan.toAccount?.name }}. It is a transfer, not an expense.
        </div>
        <form class="mt-4 space-y-4" (ngSubmit)="submitRecord()">
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Amount ({{ symbol(r.plan.currency) }})</label>
              <input [(ngModel)]="r.amount" name="amount" type="number" min="0.01" step="0.01" required class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Date</label>
              <input [(ngModel)]="r.date" name="date" type="date" required class="mt-1 w-full min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">From account</label>
            <select [(ngModel)]="r.fromAccountId" name="fromAccountId" required class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="">Select account</option>
              <option *ngFor="let a of sourceAccounts(r.plan.toAccountId)" [value]="a._id">{{ accountLabel(a) }}</option>
            </select>
          </div>
          <div *ngIf="conversionNote(r) as note" class="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">{{ note }}</div>
          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Note</label>
            <input [(ngModel)]="r.note" name="note" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div *ngIf="modalError" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{{ modalError }}</div>
          <div class="flex justify-end gap-3">
            <button type="button" class="text-sm text-slate-500" (click)="recordForm = null">Cancel</button>
            <button type="submit" [disabled]="busy || !r.amount || !r.fromAccountId" class="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white disabled:opacity-50">
              {{ busy ? 'Saving…' : 'Confirm' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- PAYOUT -->
    <div
      *ngIf="payoutForm as o"
      class="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6 sm:py-8"
      (click)="payoutForm = null"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl sm:p-6" (click)="$event.stopPropagation()" role="dialog" aria-modal="true">
        <div class="text-lg font-semibold text-slate-900">Payout</div>
        <div class="mt-1 break-words text-xs text-slate-500">
          {{ o.plan.name }} holds {{ fmt(o.plan.accountBalance, o.plan.currency) }}. Enter what the scheme gave you back.
        </div>
        <form class="mt-4 space-y-4" (ngSubmit)="submitPayout()">
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Received ({{ symbol(o.plan.currency) }})</label>
              <input [(ngModel)]="o.amount" name="amount" type="number" min="0.01" step="0.01" required class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Date</label>
              <input [(ngModel)]="o.date" name="date" type="date" required class="mt-1 w-full min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Money goes to</label>
            <select [(ngModel)]="o.toAccountId" name="toAccountId" required class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="">Select account</option>
              <option *ngFor="let a of sourceAccounts(o.plan.toAccountId)" [value]="a._id">{{ accountLabel(a) }}</option>
            </select>
          </div>
          <div *ngIf="payoutExtra(o) > 0" class="space-y-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <div>
              You received {{ fmt(payoutExtra(o), o.plan.currency) }} more than you saved. It is recorded as income (interest / bonus) first.
            </div>
            <select [(ngModel)]="o.categoryId" name="categoryId" required class="w-full rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm text-slate-700">
              <option value="">Income category</option>
              <option *ngFor="let c of incomeCategories" [value]="c._id">{{ c.name }}</option>
            </select>
          </div>
          <div *ngIf="o.amount && o.amount < o.plan.accountBalance" class="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {{ fmt(o.plan.accountBalance - o.amount, o.plan.currency) }} stays in the savings account.
          </div>
          <label class="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" [(ngModel)]="o.closePlan" name="closePlan" /> This was the last cycle: close the plan
          </label>
          <div *ngIf="!o.closePlan">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Next payout date (optional)</label>
            <input [(ngModel)]="o.nextPayoutDate" name="nextPayoutDate" type="date" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            <div class="mt-1 text-[11px] text-slate-500">The plan keeps going and a new cycle starts.</div>
          </div>
          <div *ngIf="modalError" class="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{{ modalError }}</div>
          <div class="flex justify-end gap-3">
            <button type="button" class="text-sm text-slate-500" (click)="payoutForm = null">Cancel</button>
            <button type="submit" [disabled]="busy || !o.amount || !o.toAccountId" class="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white disabled:opacity-50">
              {{ busy ? 'Saving…' : 'Record payout' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class SavingsComponent implements OnInit {
  plans: SavingsPlanItem[] = [];
  accounts: AccountItem[] = [];
  incomeCategories: CategoryItem[] = [];
  fxRate = 36;
  loading = true;
  busy = false;
  actionError = '';
  notice = '';
  modalError = '';
  historyError = '';

  planForm: PlanForm | null = null;
  editing: SavingsPlanItem | null = null;
  editingLocked = false;
  history: { plan: SavingsPlanItem; items: SavingsContribution[] } | null = null;
  recordForm: RecordForm | null = null;
  payoutForm: PayoutForm | null = null;

  constructor(
    private readonly api: SavingsPlansApiService,
    private readonly accountsApi: AccountsApiService,
    private readonly categoriesApi: CategoriesApiService,
    private readonly settingsApi: SettingsApiService,
    private readonly confirmDialog: ConfirmService,
  ) {}

  ngOnInit() {
    this.loadAccounts();
    this.categoriesApi.list({ type: 'income' }).subscribe({ next: (items) => (this.incomeCategories = items) });
    this.settingsApi.list().subscribe({
      next: (items) => {
        const parsed = Number(items.find((item) => item.key === 'fxUsdToNio')?.value);
        if (Number.isFinite(parsed) && parsed > 0) this.fxRate = parsed;
      },
    });
    this.load();
  }

  // ------------------------------------------------------------ loading

  load() {
    this.api.list().subscribe({
      next: (items) => {
        this.plans = items;
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.actionError = 'Could not load the savings plans.';
      },
    });
  }

  loadAccounts() {
    this.accountsApi.list({ isActive: true, includeBalance: true }).subscribe({ next: (items) => (this.accounts = items) });
  }

  // ------------------------------------------------------------ helpers

  symbol(currency: Currency) {
    return currency === 'NIO' ? 'C$' : '$';
  }

  fmt(amount: number | undefined | null, currency: Currency) {
    const value = Number(amount ?? 0);
    return `${this.symbol(currency)}${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  /** "2026-12-15" -> "Dec 15" (or "Dec 15, 2026"), without time zones. */
  dayLabel(day: string | null | undefined, withYear = false) {
    if (!day) return '';
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(withYear ? { year: 'numeric' } : {}),
    });
  }

  percent(ratio: number | null) {
    return Math.round((ratio ?? 0) * 100);
  }

  timeLeft(p: SavingsPlanItem) {
    const days = p.daysToPayout;
    if (days === null) return '';
    if (days < 0) return `Payout date passed ${-days} day${days === -1 ? '' : 's'} ago`;
    if (days === 0) return 'Payout is today';
    if (days < 60) return `${days} day${days === 1 ? '' : 's'} until payout`;
    const months = Math.round(days / 30.4);
    return `About ${months} months until payout (${days} days)`;
  }

  overdueTotal() {
    return this.plans.reduce((sum, p) => sum + (p.isActive ? p.overdueCount : 0), 0);
  }

  savingsAccounts() {
    return this.accounts.filter((a) => a.type === 'savings');
  }

  /** Accounts a contribution can leave: anything but the savings account itself and other savings accounts. */
  sourceAccounts(toAccountId: string) {
    return this.accounts.filter((a) => a._id !== toAccountId && a.type !== 'savings');
  }

  accountLabel(a: AccountItem) {
    return `${a.name} · ${a.type} · ${a.currency}`;
  }

  accountName(id?: string) {
    return this.accounts.find((a) => a._id === id)?.name ?? 'another account';
  }

  today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private plusYear(day: string) {
    const [y, m, d] = day.split('-').map(Number);
    return `${y + 1}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  private errorText(err: { error?: { message?: string | string[] } }, fallback: string) {
    const message = err?.error?.message;
    return Array.isArray(message) ? message.join(', ') : message || fallback;
  }

  statusLabel(c: SavingsContribution) {
    if (c.status === 'confirmed') return 'Saved';
    if (c.status === 'omitted') return 'Omitted';
    return c.overdue ? 'Overdue' : 'Planned';
  }

  statusClass(c: SavingsContribution) {
    if (c.status === 'confirmed') return 'bg-emerald-50 text-emerald-700';
    if (c.status === 'omitted') return 'bg-slate-100 text-slate-500';
    return c.overdue ? 'bg-rose-50 text-rose-700' : 'bg-sky-50 text-sky-700';
  }

  formCurrencySymbol() {
    const f = this.planForm;
    if (!f) return '';
    if (f.toAccountId === 'new') return this.symbol(f.newAccountCurrency);
    const account = this.accounts.find((a) => a._id === f.toAccountId);
    return account ? this.symbol(account.currency) : '';
  }

  // ------------------------------------------------------------ actions menus

  planActions(p: SavingsPlanItem): ActionMenuItem[] {
    return [
      { label: 'Record contribution', action: () => this.openRecord(p, null) },
      { label: 'Contribution history', action: () => this.openHistory(p) },
      { label: 'Payout…', action: () => this.openPayout(p) },
      { label: 'Edit', action: () => this.openEdit(p) },
      { label: p.isActive ? 'Disable' : 'Enable', action: () => this.toggleActive(p) },
      { label: 'Delete', action: () => this.remove(p), danger: true },
    ];
  }

  contributionActions(plan: SavingsPlanItem, c: SavingsContribution): ActionMenuItem[] {
    return [
      { label: 'Confirm contribution', action: () => this.openRecord(plan, c), disabled: c.status !== 'planned' || this.busy },
      { label: 'Undo (void the transfer)', action: () => this.undo(plan, c), disabled: c.status !== 'confirmed' || this.busy, danger: true },
      { label: 'Omit', action: () => this.omit(plan, c), disabled: c.status !== 'planned' || this.busy, danger: true },
      { label: 'Reactivate', action: () => this.reactivate(plan, c), disabled: c.status !== 'omitted' || this.busy },
    ];
  }

  // ------------------------------------------------------------ create / edit

  isLocked() {
    return !!this.editing && this.editingLocked;
  }

  openCreate() {
    this.editing = null;
    this.editingLocked = false;
    this.modalError = '';
    const start = this.today();
    const only = this.savingsAccounts();
    this.planForm = {
      name: '',
      toAccountId: only.length === 1 ? only[0]._id : '',
      newAccountName: '',
      newAccountCurrency: 'NIO',
      amount: null,
      day1: 15,
      day2: 30,
      startDate: start,
      payoutDate: this.plusYear(start),
      defaultFromAccountId: '',
      notes: '',
    };
  }

  openEdit(p: SavingsPlanItem) {
    this.editing = p;
    this.editingLocked = p.contributionsThisCycle > 0 || p.payouts.length > 0;
    this.modalError = '';
    this.planForm = {
      name: p.name,
      toAccountId: p.toAccountId,
      newAccountName: '',
      newAccountCurrency: p.currency,
      amount: p.amountPerPeriod,
      day1: p.daysOfMonth[0] ?? 15,
      day2: p.daysOfMonth[1] ?? null,
      startDate: p.startDay ?? this.today(),
      payoutDate: p.payoutDay ?? '',
      defaultFromAccountId: p.defaultFromAccountId ?? '',
      notes: p.notes ?? '',
    };
  }

  closeForm() {
    this.planForm = null;
    this.editing = null;
  }

  submitForm() {
    const f = this.planForm;
    if (!f || !f.amount || !f.name.trim() || !f.day1) return;
    if (!f.toAccountId) {
      this.modalError = 'Choose the savings account.';
      return;
    }
    if (f.toAccountId === 'new' && !f.newAccountName.trim()) {
      this.modalError = 'Name the new savings account.';
      return;
    }
    this.busy = true;
    this.modalError = '';

    const withAccount = (accountId: string) => {
      const days = [f.day1, f.day2].filter((d): d is number => !!d);
      const payload = {
        name: f.name.trim(),
        toAccountId: accountId,
        amountPerPeriod: Number(f.amount),
        defaultFromAccountId: f.defaultFromAccountId || (this.editing ? null : undefined),
        daysOfMonth: days,
        startDate: f.startDate || undefined,
        payoutDate: f.payoutDate || (this.editing ? null : undefined),
        notes: f.notes || undefined,
      };
      const request = this.editing
        ? this.api.update(this.editing._id, payload)
        : this.api.create({ ...payload, defaultFromAccountId: payload.defaultFromAccountId ?? undefined });
      request.subscribe({
        next: () => {
          this.busy = false;
          this.notice = this.editing
            ? 'Saved. The new amount applies to upcoming contributions; recorded ones keep what they were.'
            : 'Savings plan created. Its contributions now appear in the bi-weekly planner.';
          this.closeForm();
          this.load();
          this.loadAccounts();
        },
        error: (err) => {
          this.busy = false;
          this.modalError = this.errorText(err, 'The plan could not be saved.');
        },
      });
    };

    if (f.toAccountId === 'new') {
      this.accountsApi
        .create({ name: f.newAccountName.trim(), type: 'savings', currency: f.newAccountCurrency, initialBalance: 0 })
        .subscribe({
          next: (account) => {
            f.toAccountId = account._id;
            this.loadAccounts();
            withAccount(account._id);
          },
          error: (err) => {
            this.busy = false;
            this.modalError = this.errorText(err, 'The savings account could not be created.');
          },
        });
    } else {
      withAccount(f.toAccountId);
    }
  }

  // ------------------------------------------------------------ history / contributions

  openHistory(p: SavingsPlanItem) {
    this.historyError = '';
    this.history = { plan: p, items: [] };
    this.reloadHistory(p);
  }

  private reloadHistory(p: SavingsPlanItem) {
    this.api.contributions(p._id).subscribe({
      next: (items) => {
        if (this.history?.plan._id === p._id) this.history = { plan: this.plans.find((x) => x._id === p._id) ?? p, items };
      },
      error: (err) => (this.historyError = this.errorText(err, 'Could not load the contributions.')),
    });
  }

  private refreshAll(planId?: string) {
    this.load();
    this.loadAccounts();
    const p = this.history?.plan;
    if (p && (!planId || p._id === planId)) this.reloadHistory(p);
  }

  openRecord(p: SavingsPlanItem, occurrence: SavingsContribution | null) {
    this.modalError = '';
    this.recordForm = {
      plan: p,
      occurrence,
      amount: occurrence ? occurrence.amount : p.amountPerPeriod,
      fromAccountId: occurrence?.fromAccountId ?? p.defaultFromAccountId ?? '',
      date: occurrence ? this.paidDefault(occurrence.day) : this.today(),
      note: '',
    };
  }

  /** A future contribution is recorded today; an overdue or current one on its own day. */
  private paidDefault(day: string) {
    const today = this.today();
    return day > today ? today : day;
  }

  conversionNote(r: RecordForm): string | null {
    const from = this.accounts.find((a) => a._id === r.fromAccountId);
    if (!from || !r.amount || from.currency === r.plan.currency) return null;
    const converted = from.currency === 'USD' ? r.amount / this.fxRate : r.amount * this.fxRate;
    return `${this.fmt(r.amount, r.plan.currency)} leaves the ${from.currency} account as ${this.fmt(converted, from.currency)} at ${this.fxRate} (global rate).`;
  }

  submitRecord() {
    const r = this.recordForm;
    if (!r || !r.amount || !r.fromAccountId) return;
    this.busy = true;
    this.modalError = '';
    const request = r.occurrence
      ? this.api.confirm(r.occurrence._id, {
          amount: Number(r.amount),
          fromAccountId: r.fromAccountId,
          paidDate: r.date || undefined,
          note: r.note || undefined,
        })
      : this.api.addExtra(r.plan._id, {
          amount: Number(r.amount),
          fromAccountId: r.fromAccountId,
          date: r.date || undefined,
          note: r.note || undefined,
        });
    request.subscribe({
      next: () => {
        this.busy = false;
        this.recordForm = null;
        this.notice = `${this.fmt(r.amount, r.plan.currency)} saved in ${r.plan.toAccount?.name ?? 'the savings account'}.`;
        this.refreshAll(r.plan._id);
      },
      error: (err) => {
        this.busy = false;
        this.modalError = this.errorText(err, 'The contribution could not be recorded.');
      },
    });
  }

  async undo(p: SavingsPlanItem, c: SavingsContribution) {
    const ok = await this.confirmDialog.open({
      title: 'Undo contribution',
      message: `Void the transfer of ${this.fmt(c.paidAmount ?? c.amount, c.currency)} on ${this.dayLabel(c.day, true)}? The money goes back to ${this.accountName(c.fromAccountId)} and the savings balance drops.`,
      confirmText: 'Undo',
      danger: true,
    });
    if (ok) this.step(this.api.unconfirm(c._id), p);
  }

  async omit(p: SavingsPlanItem, c: SavingsContribution) {
    const ok = await this.confirmDialog.open({
      title: 'Omit contribution',
      message: `Mark ${this.dayLabel(c.day, true)} as not happening? Nothing is recorded; you can reactivate it later.`,
      confirmText: 'Omit',
      danger: true,
    });
    if (ok) this.step(this.api.omit(c._id), p);
  }

  reactivate(p: SavingsPlanItem, c: SavingsContribution) {
    this.step(this.api.reactivate(c._id), p);
  }

  private step(request: ReturnType<SavingsPlansApiService['unconfirm']>, p: SavingsPlanItem) {
    this.busy = true;
    this.historyError = '';
    request.subscribe({
      next: () => {
        this.busy = false;
        this.refreshAll(p._id);
      },
      error: (err) => {
        this.busy = false;
        this.historyError = this.errorText(err, 'That did not work.');
      },
    });
  }

  // ------------------------------------------------------------ payout

  openPayout(p: SavingsPlanItem) {
    this.modalError = '';
    this.payoutForm = {
      plan: p,
      amount: p.accountBalance > 0 ? p.accountBalance : null,
      toAccountId: p.defaultFromAccountId ?? '',
      date: this.today(),
      categoryId: '',
      closePlan: false,
      nextPayoutDate: '',
      note: '',
    };
  }

  payoutExtra(o: PayoutForm) {
    return Math.max(0, Math.round(((o.amount ?? 0) - o.plan.accountBalance) * 100) / 100);
  }

  submitPayout() {
    const o = this.payoutForm;
    if (!o || !o.amount || !o.toAccountId) return;
    if (this.payoutExtra(o) > 0 && !o.categoryId) {
      this.modalError = 'Pick an income category for the extra amount.';
      return;
    }
    this.busy = true;
    this.modalError = '';
    this.api
      .payout(o.plan._id, {
        amount: Number(o.amount),
        toAccountId: o.toAccountId,
        date: o.date || undefined,
        categoryId: this.payoutExtra(o) > 0 ? o.categoryId : undefined,
        closePlan: o.closePlan || undefined,
        nextPayoutDate: !o.closePlan && o.nextPayoutDate ? o.nextPayoutDate : undefined,
        note: o.note || undefined,
      })
      .subscribe({
        next: (res) => {
          this.busy = false;
          this.payoutForm = null;
          const p = res.payout;
          this.notice =
            `Payout of ${this.fmt(p.received, p.currency)} recorded.` +
            (p.interest > 0 ? ` ${this.fmt(p.interest, p.currency)} of it is booked as income.` : '') +
            (p.remainingInSavings > 0 ? ` ${this.fmt(p.remainingInSavings, p.currency)} stays in the savings account.` : '');
          this.refreshAll(o.plan._id);
        },
        error: (err) => {
          this.busy = false;
          this.modalError = this.errorText(err, 'The payout could not be recorded.');
        },
      });
  }

  // ------------------------------------------------------------ enable / delete

  async toggleActive(p: SavingsPlanItem) {
    if (p.isActive) {
      const ok = await this.confirmDialog.open({
        title: 'Disable savings plan',
        message: `"${p.name}" stops generating contributions and disappears from the planner. Upcoming planned contributions are removed; the history stays.`,
        confirmText: 'Disable',
        danger: true,
      });
      if (!ok) return;
    }
    this.api.update(p._id, { isActive: !p.isActive }).subscribe({
      next: () => this.load(),
      error: (err) => (this.actionError = this.errorText(err, 'That did not work.')),
    });
  }

  async remove(p: SavingsPlanItem) {
    const ok = await this.confirmDialog.open({
      title: 'Delete savings plan',
      message: `Delete "${p.name}"? Only plans without recorded contributions can be deleted; otherwise disable it to keep the history.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    this.api.remove(p._id).subscribe({
      next: () => this.load(),
      error: (err) => (this.actionError = this.errorText(err, 'The plan could not be deleted.')),
    });
  }
}
