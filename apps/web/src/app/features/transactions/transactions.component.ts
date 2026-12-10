import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { AccountsApiService } from '../../core/services/accounts-api.service';
import { CategoriesApiService } from '../../core/services/categories-api.service';
import { TransactionsApiService } from '../../core/services/transactions-api.service';
import { SettingsApiService } from '../../core/services/settings-api.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { AccountItem } from '../../core/models/account.model';
import { CategoryItem } from '../../core/models/category.model';
import { TransactionItem } from '../../core/models/transaction.model';
import { ActionMenuComponent, ActionMenuItem } from '../../shared/action-menu/action-menu.component';
import { TransferDialogComponent } from '../accounts/transfer-dialog.component';

type Cur = 'USD' | 'NIO';
type Multi = { USD: number; NIO: number };
type Period = 'month' | 'custom' | 'all';
type TypeFilter = '' | 'income' | 'expense' | 'transfer' | 'adjustment';
type SortKey = 'newest' | 'oldest' | 'largest';
const zero = (): Multi => ({ USD: 0, NIO: 0 });
const PAGE = 60;
const CAT_COLORS = ['bg-rose-300', 'bg-amber-300', 'bg-violet-300', 'bg-sky-300', 'bg-lime-300', 'bg-slate-400'];

/** One line on screen: a single movement, or both legs of a transfer merged. */
type Row = {
  key: string;
  kind: TransactionItem['type'];
  date: string;
  tx: TransactionItem;
  /** transfer: the leg leaving / entering an account (one may be missing when filtered by account) */
  out?: TransactionItem;
  in?: TransactionItem;
  duplicate: boolean;
};

@Component({
  selector: 'app-transactions',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, ActionMenuComponent, TransferDialogComponent],
  template: `
    <div class="space-y-6">
      <!-- HEADER -->
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-2xl font-semibold tracking-tight text-slate-900">Transactions</div>
          <div class="mt-1 text-sm text-slate-600">Every movement of money in and out of your accounts.</div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold" role="group" aria-label="Period">
            <button
              *ngFor="let p of periods"
              type="button"
              (click)="setPeriod(p.key)"
              [attr.aria-pressed]="period === p.key"
              class="rounded-md px-3 py-2"
              [ngClass]="period === p.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
            >
              {{ p.label }}
            </button>
          </div>
          <div *ngIf="period === 'month'" class="inline-flex items-center rounded-lg border border-slate-200 bg-white">
            <button type="button" (click)="shiftMonth(-1)" class="px-3.5 py-2 text-lg leading-none text-slate-600 hover:text-slate-900" aria-label="Previous month">‹</button>
            <div class="min-w-[8.5rem] px-1 text-center text-sm font-semibold text-slate-900">{{ monthLabel() }}</div>
            <button type="button" (click)="shiftMonth(1)" class="px-3.5 py-2 text-lg leading-none text-slate-600 hover:text-slate-900" aria-label="Next month">›</button>
          </div>
          <div *ngIf="period === 'custom'" class="flex items-center gap-1.5 text-sm">
            <input type="date" [(ngModel)]="from" (ngModelChange)="load()" aria-label="From" class="rounded-lg border border-slate-200 bg-white px-2.5 py-2" />
            <span class="text-slate-400">–</span>
            <input type="date" [(ngModel)]="to" (ngModelChange)="load()" aria-label="To" class="rounded-lg border border-slate-200 bg-white px-2.5 py-2" />
          </div>
          <button
            *ngIf="period === 'month' && selectedMonth !== currentMonth"
            type="button"
            (click)="goToMonth(currentMonth)"
            class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            This month
          </button>
        </div>
      </header>

      <div *ngIf="error" class="flex items-start justify-between gap-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        <span>{{ error }}</span>
        <button type="button" class="text-red-400 hover:text-red-600" (click)="error = ''">X</button>
      </div>

      <!-- COMMAND CENTER -->
      <section class="relative overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-6">
        <div class="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute -bottom-28 left-1/4 h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl"></div>
        <div class="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:28px_28px]"></div>

        <div class="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-emerald-100">
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
              Net cash flow · {{ periodLabel() }}
            </div>
            <div class="mt-2 text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl" [ngClass]="usd(stats().net) < -0.004 ? 'text-rose-200' : 'text-white'">
              {{ signedUsd(usd(stats().net)) }}
            </div>
            <div class="mt-1 text-sm text-slate-300">
              <ng-container *ngIf="hasNio(stats().net)">{{ signedMulti(stats().net) }} · </ng-container>income minus expenses{{ accountFilter ? ' in ' + accountName(accountFilter) : '' }}
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              (click)="openTransfer()"
              [disabled]="accounts.length < 2"
              class="rounded-lg border border-white/20 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-white hover:bg-white/10 disabled:opacity-50"
            >
              ⇄ Transfer
            </button>
            <button type="button" (click)="openCreate()" class="rounded-lg bg-white px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-900 hover:bg-emerald-50">
              + New transaction
            </button>
          </div>
        </div>

        <div class="relative mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Money in</div>
            <div class="mt-1 text-lg font-semibold tabular-nums text-emerald-300">
              <div *ngFor="let part of parts(stats().income)" class="leading-tight">{{ part }}</div>
            </div>
            <div class="text-xs text-slate-300">{{ stats().incomeCount }} income{{ stats().incomeCount === 1 ? '' : 's' }}</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Money out</div>
            <div class="mt-1 text-lg font-semibold tabular-nums text-rose-200">
              <div *ngFor="let part of parts(stats().expense)" class="leading-tight">{{ part }}</div>
            </div>
            <div class="text-xs text-slate-300">{{ stats().expenseCount }} expense{{ stats().expenseCount === 1 ? '' : 's' }}</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Transfers</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ stats().transferCount }}</div>
            <div class="text-xs text-slate-300">between your accounts</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Adjustments</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">
              <ng-container *ngIf="!hasAny(stats().adjust)">0</ng-container>
              <div *ngFor="let part of signedParts(stats().adjust)" class="leading-tight">{{ part }}</div>
            </div>
            <div class="text-xs text-slate-300">{{ stats().adjustCount }} balance correction{{ stats().adjustCount === 1 ? '' : 's' }}</div>
          </div>
        </div>

        <div class="relative mt-3 text-xs text-slate-400">Transfers and balance corrections don't count as income or expenses.</div>

        <div *ngIf="stats().topCats.length > 1" class="relative mt-5 border-t border-white/10 pt-4">
          <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Where the money went</div>
          <div class="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-white/15 ring-1 ring-inset ring-white/10">
            <div *ngFor="let c of stats().topCats" class="h-full" [ngClass]="c.color" [style.width.%]="c.pct" [title]="c.name"></div>
          </div>
          <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
            <button
              *ngFor="let c of stats().topCats"
              type="button"
              (click)="search = c.name === 'Others' ? search : c.name; onSearch()"
              class="inline-flex items-center gap-1.5 hover:text-white"
              [title]="c.name === 'Others' ? '' : 'Show only ' + c.name"
            >
              <span class="h-2 w-2 rounded-full" [ngClass]="c.color"></span>{{ c.name }}
              <span class="font-semibold text-white">≈ {{ money(c.usd, 'USD', c.usd < 100 ? 2 : 0) }}</span>
            </button>
          </div>
        </div>
      </section>

      <!-- FILTERS -->
      <section class="flex flex-wrap items-center gap-2">
        <div class="relative min-w-[12rem] flex-1">
          <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">⌕</span>
          <input
            type="search"
            [(ngModel)]="search"
            (ngModelChange)="onSearch()"
            placeholder="Search notes, categories, accounts"
            class="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm"
            aria-label="Search transactions"
          />
        </div>
        <select [(ngModel)]="accountFilter" (ngModelChange)="load()" class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" aria-label="Account">
          <option value="">All accounts</option>
          <option *ngFor="let a of accounts" [value]="a._id">{{ a.name }}</option>
        </select>
        <select [(ngModel)]="sort" (ngModelChange)="load()" class="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" aria-label="Sort">
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="largest">Largest amount</option>
        </select>
        <div class="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold" role="group" aria-label="Type">
          <button
            *ngFor="let t of typeTabs"
            type="button"
            (click)="setType(t.key)"
            [attr.aria-pressed]="typeFilter === t.key"
            class="rounded-md px-2.5 py-2"
            [ngClass]="typeFilter === t.key ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
          >
            {{ t.label }}
          </button>
        </div>
        <button
          *ngIf="hasFilters()"
          type="button"
          (click)="clearFilters()"
          class="rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-600 underline-offset-2 hover:underline"
        >
          Clear filters
        </button>
      </section>

      <!-- LIST -->
      <section class="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3 text-xs text-slate-600">
          <span>
            <span class="font-semibold text-slate-900">{{ rows().length }}</span> movement{{ rows().length === 1 ? '' : 's' }}
            <ng-container *ngIf="stats().dupCount"> · <span class="font-semibold text-amber-700">{{ stats().dupCount }} possible duplicate{{ stats().dupCount === 1 ? '' : 's' }}</span></ng-container>
          </span>
          <span *ngIf="isLoading">Loading…</span>
        </div>

        <ng-container *ngFor="let g of groups(); trackBy: trackGroup">
          <div class="sticky top-0 z-[1] flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/95 px-5 py-2 text-xs backdrop-blur">
            <span class="font-semibold text-slate-700">{{ g.label }}</span>
            <span *ngIf="g.showNet && hasAny(g.net)" class="tabular-nums text-slate-500">
              net <span class="font-semibold" [ngClass]="usd(g.net) < 0 ? 'text-rose-700' : 'text-emerald-700'">{{ signedMulti(g.net) }}</span>
            </span>
          </div>
          <ul class="divide-y divide-slate-100">
            <li *ngFor="let r of g.rows; trackBy: trackRow" class="group flex items-start gap-3 py-3 pl-4 pr-2 hover:bg-slate-50/70 sm:items-center sm:pl-5 sm:pr-3" [attr.data-kind]="r.kind">
              <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-bold sm:h-10 sm:w-10" [ngClass]="iconClass(r)" aria-hidden="true">{{ icon(r) }}</div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span class="break-words font-medium text-slate-900">{{ title(r) }}</span>
                  <span *ngIf="r.duplicate" class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800" title="Same date, account, amount and category as another movement">
                    Possible duplicate
                  </span>
                </div>
                <div class="break-words text-xs text-slate-500">
                  {{ subtitle(r) }}<span *ngIf="g.showDate === false"> · {{ formatDate(r.date) }}</span>
                </div>
                <div *ngIf="r.tx.notes || refText(r)" class="mt-0.5 line-clamp-2 break-words text-xs text-slate-600" [title]="(r.tx.notes || '') + ' ' + (r.tx.reference || '')">
                  <span *ngIf="r.tx.notes">“{{ r.tx.notes }}”</span>
                  <span *ngIf="refText(r) as ref" class="text-slate-500"> {{ r.tx.notes ? '·' : '' }} {{ ref }}</span>
                </div>
              </div>

              <div class="max-w-[42%] shrink-0 text-right">
                <div class="whitespace-nowrap font-semibold tabular-nums" [ngClass]="amountClass(r)">{{ amountText(r) }}</div>
                <div *ngIf="amountSub(r) as sub" class="text-xs tabular-nums text-slate-500">{{ sub }}</div>
              </div>

              <div class="-my-1 shrink-0">
                <app-action-menu [items]="rowActions(r)" />
              </div>
            </li>
          </ul>
        </ng-container>

        <div *ngIf="!isLoading && rows().length === 0" class="px-5 py-12 text-center text-sm text-slate-500">
          {{ hasFilters() ? 'Nothing matches these filters.' : 'No movements in ' + periodLabel() + '.' }}
          <div class="mt-3 flex justify-center gap-2">
            <button *ngIf="hasFilters()" type="button" (click)="clearFilters()" class="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Clear filters</button>
            <button type="button" (click)="openCreate()" class="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800">+ New transaction</button>
          </div>
        </div>

        <div *ngIf="rows().length > limit" class="border-t border-slate-100 px-5 py-3 text-center">
          <button type="button" (click)="limit = limit + pageSize" class="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            Show {{ Math.min(pageSize, rows().length - limit) }} more · {{ rows().length - limit }} hidden
          </button>
        </div>
      </section>
    </div>

    <!-- NEW TRANSACTION -->
    <div *ngIf="isModalOpen" class="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:px-4" (click)="closeModal()">
      <div class="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white shadow-xl sm:rounded-2xl" (click)="$event.stopPropagation()" role="dialog" aria-label="New transaction">
        <div class="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div class="text-lg font-semibold text-slate-900">New transaction</div>
          <button type="button" class="rounded-lg px-2 py-1 text-slate-400 hover:text-slate-700" (click)="closeModal()" aria-label="Close">✕</button>
        </div>

        <form class="space-y-4 px-5 py-4" [formGroup]="form" (ngSubmit)="save()">
          <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-sm font-semibold" role="group" aria-label="Type">
            <button
              *ngFor="let t of createTypes"
              type="button"
              (click)="setFormType(t.key)"
              class="rounded-lg px-2 py-2"
              [ngClass]="form.value.type === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'"
            >
              {{ t.label }}
            </button>
          </div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600" for="tx-amount">Amount</label>
            <div class="mt-1.5 flex items-center rounded-xl border border-slate-200 px-3 focus-within:border-slate-400">
              <span class="text-lg font-semibold text-slate-400">{{ symbol(form.value.currency) }}</span>
              <input id="tx-amount" formControlName="amount" type="number" inputmode="decimal" min="0" step="0.01" class="w-full border-0 bg-transparent px-2 py-3 text-2xl font-semibold tabular-nums outline-none focus:ring-0" />
              <span class="text-xs font-semibold text-slate-500">{{ form.value.currency }}</span>
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600" for="tx-account">{{ form.value.type === 'income' ? 'Into account' : form.value.type === 'expense' ? 'From account' : 'Account' }}</label>
              <select id="tx-account" formControlName="accountId" (change)="onAccountChange()" class="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
                <option value="">Select account</option>
                <option *ngFor="let a of accounts" [value]="a._id">{{ a.name }} · {{ money(a.currentBalance ?? 0, a.currency) }}</option>
              </select>
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600" for="tx-date">Date</label>
              <input id="tx-date" formControlName="date" type="date" class="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
            </div>
          </div>

          <div *ngIf="form.value.type !== 'adjustment'">
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600" for="tx-cat">Category</label>
            <select id="tx-cat" formControlName="categoryId" class="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm">
              <option value="">No category</option>
              <option *ngFor="let c of filteredCategories" [value]="c._id">{{ c.name }}</option>
            </select>
          </div>

          <div *ngIf="form.value.type === 'adjustment'">
            <div class="text-xs font-semibold uppercase tracking-wide text-slate-600">Balance correction</div>
            <div class="mt-1.5 grid grid-cols-2 gap-2 text-sm font-semibold">
              <button type="button" (click)="form.patchValue({ flow: 'in' })" class="rounded-lg border px-3 py-2.5" [ngClass]="form.value.flow === 'in' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600'">+ Increase balance</button>
              <button type="button" (click)="form.patchValue({ flow: 'out' })" class="rounded-lg border px-3 py-2.5" [ngClass]="form.value.flow === 'out' ? 'border-rose-400 bg-rose-50 text-rose-800' : 'border-slate-200 text-slate-600'">− Decrease balance</button>
            </div>
            <div class="mt-1.5 text-xs text-slate-500">Use only to fix a balance that doesn't match the bank. It doesn't count as income or expense.</div>
          </div>

          <div class="grid gap-4 sm:grid-cols-3">
            <div class="sm:col-span-2">
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600" for="tx-notes">Note</label>
              <input id="tx-notes" formControlName="notes" placeholder="What was it for?" class="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600" for="tx-ref">Reference</label>
              <input id="tx-ref" formControlName="reference" placeholder="Optional" class="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" />
            </div>
          </div>

          <div *ngIf="formPreview() as pv" class="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{{ pv }}</div>
          <div *ngIf="modalError" class="text-sm text-red-600">{{ modalError }}</div>

          <div class="sticky bottom-0 -mx-5 flex justify-end gap-2 border-t border-slate-100 bg-white px-5 pt-3">
            <button type="button" class="rounded-lg px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50" (click)="closeModal()">Cancel</button>
            <button type="submit" class="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50" [disabled]="form.invalid || isSaving">
              {{ isSaving ? 'Saving…' : 'Save ' + (form.value.type === 'adjustment' ? 'adjustment' : form.value.type) }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <app-transfer-dialog
      *ngIf="transferFrom"
      [origin]="transferFrom"
      [accounts]="accounts"
      [fxRate]="fxRate"
      (closed)="transferFrom = null"
      (transferred)="onTransferred()"
    />
  `,
})
export class TransactionsComponent implements OnInit {
  readonly Math = Math;
  transactions: TransactionItem[] = [];
  accounts: AccountItem[] = [];
  categories: CategoryItem[] = [];
  filteredCategories: CategoryItem[] = [];

  isLoading = false;
  isSaving = false;
  isModalOpen = false;
  error = '';
  modalError = '';
  voidingIds = new Set<string>();
  transferFrom: AccountItem | null = null;
  /** C$ per US$ (Settings › fxUsdToNio), only for ≈ conversions on screen. */
  fxRate = 36;

  readonly currentMonth = this.localKey().slice(0, 7);
  period: Period = 'month';
  selectedMonth = this.currentMonth;
  from = '';
  to = '';
  accountFilter = '';
  typeFilter: TypeFilter = '';
  sort: SortKey = 'newest';
  search = '';
  readonly pageSize = PAGE;
  limit = PAGE;

  readonly periods: Array<{ key: Period; label: string }> = [
    { key: 'month', label: 'Month' },
    { key: 'custom', label: 'Range' },
    { key: 'all', label: 'All time' },
  ];
  readonly typeTabs: Array<{ key: TypeFilter; label: string }> = [
    { key: '', label: 'All' },
    { key: 'income', label: 'Income' },
    { key: 'expense', label: 'Expenses' },
    { key: 'transfer', label: 'Transfers' },
    { key: 'adjustment', label: 'Adjustments' },
  ];
  readonly createTypes: Array<{ key: 'expense' | 'income' | 'adjustment'; label: string }> = [
    { key: 'expense', label: 'Expense' },
    { key: 'income', label: 'Income' },
    { key: 'adjustment', label: 'Adjustment' },
  ];

  form: FormGroup;
  private viewCache = new Map<string, { deps: unknown[]; value: unknown }>();
  private searchTerm = '';
  private loadSeq = 0;

  constructor(
    private readonly fb: FormBuilder,
    private readonly accountsApi: AccountsApiService,
    private readonly categoriesApi: CategoriesApiService,
    private readonly transactionsApi: TransactionsApiService,
    private readonly settingsApi: SettingsApiService,
    private readonly confirm: ConfirmService,
  ) {
    this.form = this.fb.group({
      type: ['expense', [Validators.required]],
      accountId: ['', [Validators.required]],
      categoryId: [''],
      amount: [null, [Validators.required, Validators.min(0.01)]],
      currency: ['USD', [Validators.required]],
      date: ['', [Validators.required]],
      flow: ['in'],
      reference: [''],
      notes: [''],
    });
  }

  ngOnInit() {
    this.loadDependencies();
    this.load();
  }

  loadDependencies() {
    this.accountsApi.list({ isActive: true, includeBalance: true }).subscribe({
      next: (items) => (this.accounts = items),
    });
    this.categoriesApi.list().subscribe({
      next: (items) => {
        this.categories = items;
        this.applyCategoryFilter();
      },
    });
    this.settingsApi.list().subscribe({
      next: (items) => {
        const parsed = Number(items.find((item) => item.key === 'fxUsdToNio')?.value);
        if (Number.isFinite(parsed) && parsed > 0) this.fxRate = parsed;
      },
    });
  }

  // ----------------------------------------------------------------- loading

  private range(): { from?: string; to?: string } {
    if (this.period === 'all') return {};
    if (this.period === 'month') {
      const [y, m] = this.selectedMonth.split('-').map(Number);
      const last = new Date(y, m, 0).getDate();
      return { from: `${this.selectedMonth}-01`, to: `${this.selectedMonth}-${String(last).padStart(2, '0')}T23:59:59.999Z` };
    }
    return { from: this.from || undefined, to: this.to ? `${this.to}T23:59:59.999Z` : undefined };
  }

  load() {
    const seq = ++this.loadSeq;
    this.isLoading = true;
    this.error = '';
    this.limit = PAGE;
    this.transactionsApi
      .list({
        accountId: this.accountFilter || undefined,
        type: this.typeFilter || undefined,
        ...this.range(),
        sortField: this.sort === 'largest' ? 'amount' : 'date',
        sortDirection: this.sort === 'oldest' ? 'asc' : 'desc',
      })
      .subscribe({
        next: (items) => {
          if (seq !== this.loadSeq) return;
          this.transactions = items;
          this.isLoading = false;
        },
        error: () => {
          if (seq !== this.loadSeq) return;
          this.error = 'Unable to load transactions';
          this.isLoading = false;
        },
      });
  }

  setPeriod(p: Period) {
    if (p === this.period) return;
    this.period = p;
    if (p === 'custom' && !this.from && !this.to) {
      const [y, m] = this.selectedMonth.split('-').map(Number);
      this.from = `${this.selectedMonth}-01`;
      this.to = `${this.selectedMonth}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
    }
    this.load();
  }

  shiftMonth(delta: number) {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    this.goToMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  goToMonth(month: string) {
    this.selectedMonth = month;
    this.load();
  }

  setType(t: TypeFilter) {
    this.typeFilter = t;
    this.load();
  }

  onSearch() {
    this.searchTerm = this.search.trim().toLowerCase();
    this.limit = PAGE;
  }

  hasFilters() {
    return !!(this.accountFilter || this.typeFilter || this.searchTerm);
  }

  clearFilters() {
    this.accountFilter = '';
    this.typeFilter = '';
    this.search = '';
    this.onSearch();
    this.load();
  }

  // ----------------------------------------------------------------- derived views

  private view<T>(key: string, deps: unknown[], build: () => T): T {
    const hit = this.viewCache.get(key);
    if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) return hit.value as T;
    const value = build();
    this.viewCache.set(key, { deps, value });
    return value;
  }

  /** Transfers merged into one line; search applied; duplicates flagged. */
  rows(): Row[] {
    return this.view('rows', [this.transactions, this.searchTerm, this.accounts, this.categories, this.sort, this.fxRate], () => {
      const out: Row[] = [];
      const legs = new Map<string, Row>();
      for (const tx of this.transactions) {
        const group = tx.transferGroupId ? String(tx.transferGroupId) : '';
        if (tx.type === 'transfer' && group) {
          const existing = legs.get(group);
          if (existing) {
            existing[tx.flow === 'out' ? 'out' : 'in'] = tx;
            if (tx.flow === 'out') existing.tx = tx;
            continue;
          }
          const row: Row = { key: group, kind: 'transfer', date: tx.date, tx, duplicate: false };
          row[tx.flow === 'out' ? 'out' : 'in'] = tx;
          legs.set(group, row);
          out.push(row);
          continue;
        }
        out.push({ key: tx._id, kind: tx.type, date: tx.date, tx, out: tx.type === 'transfer' && tx.flow === 'out' ? tx : undefined, in: tx.type === 'transfer' && tx.flow === 'in' ? tx : undefined, duplicate: false });
      }
      // calendar days (UTC midnight) and real timestamps mix: order by the day shown, keep API order inside it
      if (this.sort !== 'largest') {
        const dir = this.sort === 'oldest' ? 1 : -1;
        const index = new Map(out.map((r, i) => [r, i]));
        out.sort((a, b) => dir * this.dayKey(a.date).localeCompare(this.dayKey(b.date)) || index.get(a)! - index.get(b)!);
      } else {
        // compare C$ and US$ on the same scale
        out.sort((a, b) => this.toUsd(b.tx.amount, b.tx.currency) - this.toUsd(a.tx.amount, a.tx.currency));
      }
      const term = this.searchTerm;
      const rows = term ? out.filter((r) => this.haystack(r).includes(term)) : out;
      const seen = new Map<string, Row[]>();
      for (const r of rows) {
        if (r.kind === 'transfer') continue;
        const t = r.tx;
        const k = [this.dayKey(t.date), this.idOf(t.accountId), t.type, t.flow, t.amount, this.idOf(t.categoryId), t.notes ?? ''].join('|');
        seen.set(k, [...(seen.get(k) ?? []), r]);
      }
      for (const list of seen.values()) if (list.length > 1) list.forEach((r) => (r.duplicate = true));
      return rows;
    });
  }

  private haystack(r: Row) {
    return [this.title(r), this.subtitle(r), r.tx.notes, r.tx.reference, String(r.tx.amount), this.formatDate(r.date)]
      .join(' ')
      .toLowerCase();
  }

  stats() {
    return this.view('stats', [this.rows(), this.fxRate, this.accountFilter], () => {
      const s = {
        income: zero(),
        expense: zero(),
        net: zero(),
        adjust: zero(),
        incomeCount: 0,
        expenseCount: 0,
        transferCount: 0,
        adjustCount: 0,
        dupCount: 0,
        topCats: [] as Array<{ name: string; usd: number; pct: number; color: string }>,
      };
      const cats = new Map<string, number>();
      for (const r of this.rows()) {
        const t = r.tx;
        if (r.duplicate) s.dupCount++;
        if (r.kind === 'income') {
          s.income[t.currency] += t.amount;
          s.incomeCount++;
        } else if (r.kind === 'expense') {
          s.expense[t.currency] += t.amount;
          s.expenseCount++;
          const name = this.categoryName(t.categoryId) || 'No category';
          cats.set(name, (cats.get(name) ?? 0) + this.toUsd(t.amount, t.currency));
        } else if (r.kind === 'adjustment') {
          s.adjust[t.currency] += t.flow === 'in' ? t.amount : -t.amount;
          s.adjustCount++;
        } else {
          s.transferCount++;
        }
      }
      s.net = { USD: s.income.USD - s.expense.USD, NIO: s.income.NIO - s.expense.NIO };
      const total = [...cats.values()].reduce((a, b) => a + b, 0);
      const ranked = [...cats.entries()].map(([name, usd]) => ({ name, usd })).sort((a, b) => b.usd - a.usd);
      const top = ranked.slice(0, 5);
      const rest = ranked.slice(5).reduce((a, b) => a + b.usd, 0);
      if (rest > 0) top.push({ name: 'Others', usd: rest });
      s.topCats = total > 0 ? top.map((c, i) => ({ ...c, pct: (c.usd / total) * 100, color: CAT_COLORS[i % CAT_COLORS.length] })) : [];
      return s;
    });
  }

  /** Rows grouped by day (or one flat group when sorted by amount), limited to the visible page. */
  groups() {
    return this.view('groups', [this.rows(), this.limit, this.sort], () => {
      const visible = this.rows().slice(0, this.limit);
      if (this.sort === 'largest') {
        return [{ key: 'flat', label: 'Largest first', rows: visible, net: zero(), showNet: false, showDate: false }];
      }
      const groups: Array<{ key: string; label: string; rows: Row[]; net: Multi; showNet: boolean; showDate: boolean }> = [];
      const today = this.localKey();
      const yesterday = this.localKey(new Date(Date.now() - 86_400_000));
      for (const r of visible) {
        const k = this.dayKey(r.date);
        let g = groups[groups.length - 1];
        if (!g || g.key !== k) {
          const label = k === today ? 'Today' : k === yesterday ? 'Yesterday' : this.asLocalDate(k).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: k.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' });
          g = { key: k, label, rows: [], net: zero(), showNet: true, showDate: true };
          groups.push(g);
        }
        g.rows.push(r);
        if (r.kind === 'income') g.net[r.tx.currency] += r.tx.amount;
        if (r.kind === 'expense') g.net[r.tx.currency] -= r.tx.amount;
      }
      return groups;
    });
  }

  // ----------------------------------------------------------------- row presentation

  icon(r: Row) {
    if (r.kind === 'income') return '↓';
    if (r.kind === 'expense') return '↑';
    if (r.kind === 'transfer') return '⇄';
    return r.tx.flow === 'in' ? '+' : '−';
  }

  iconClass(r: Row) {
    if (r.kind === 'income') return 'bg-emerald-50 text-emerald-700';
    if (r.kind === 'expense') return 'bg-rose-50 text-rose-600';
    if (r.kind === 'transfer') return 'bg-indigo-50 text-indigo-600';
    return 'bg-slate-100 text-slate-600';
  }

  title(r: Row) {
    if (r.kind === 'transfer') return 'Transfer';
    if (r.kind === 'adjustment') return 'Balance correction';
    return this.categoryName(r.tx.categoryId) || (r.kind === 'income' ? 'Income' : 'Expense');
  }

  subtitle(r: Row) {
    if (r.kind === 'transfer') {
      const fromId = r.out ? this.idOf(r.out.accountId) : this.idOf(r.in?.toAccountId);
      const toId = r.out ? this.idOf(r.out.toAccountId) : this.idOf(r.in?.accountId);
      return `${this.accountName(fromId, r.out?.accountId)} → ${this.accountName(toId, r.in?.accountId)}`;
    }
    const acc = this.accountName(this.idOf(r.tx.accountId), r.tx.accountId);
    if (r.kind === 'income') return `Into ${acc}`;
    if (r.kind === 'expense') return `From ${acc}`;
    return `${acc} · balance ${r.tx.flow === 'in' ? 'raised' : 'lowered'}`;
  }

  amountText(r: Row) {
    if (r.kind === 'transfer') {
      // with an account filter only one leg is on screen: show it signed for that account
      if (this.accountFilter && (!r.out || !r.in)) {
        const leg = (r.out ?? r.in)!;
        return `${leg.flow === 'out' ? '−' : '+'}${this.money(leg.amount, leg.currency)}`;
      }
      const leg = (r.out ?? r.in)!;
      return this.money(leg.amount, leg.currency);
    }
    const sign = r.tx.flow === 'in' ? '+' : '−';
    return `${sign}${this.money(r.tx.amount, r.tx.currency)}`;
  }

  /** Reference line, minus what the row already says ("Transfer to X"). */
  refText(r: Row): string {
    const ref = (r.tx.reference ?? '').trim();
    if (!ref || (r.kind === 'transfer' && /^transfer (to|from) /i.test(ref))) return '';
    return ref;
  }

  amountSub(r: Row): string | null {
    if (r.kind === 'transfer' && r.out && r.in && r.out.currency !== r.in.currency) {
      return `→ ${this.money(r.in.amount, r.in.currency)}`;
    }
    if (r.kind !== 'transfer' && r.tx.currency === 'NIO') return `≈ ${this.money(r.tx.amount / (this.fxRate || 1), 'USD')}`;
    return null;
  }

  amountClass(r: Row) {
    if (r.kind === 'income') return 'text-emerald-700';
    if (r.kind === 'expense') return 'text-slate-900';
    if (r.kind === 'transfer') return 'text-indigo-700';
    return 'text-slate-500';
  }

  rowActions(r: Row): ActionMenuItem[] {
    const busy = this.voidingIds.has(r.tx._id);
    const items: ActionMenuItem[] = [];
    if (r.kind !== 'transfer') {
      items.push({ label: 'Duplicate as new', action: () => this.openCreate(r.tx) });
    }
    items.push({
      label: busy ? 'Voiding…' : r.kind === 'transfer' ? 'Void transfer (both sides)' : 'Void transaction',
      action: () => this.voidTransaction(r),
      disabled: busy,
      danger: true,
    });
    return items;
  }

  async voidTransaction(r: Row) {
    const what = r.kind === 'transfer' ? 'this transfer' : `this ${r.kind === 'adjustment' ? 'adjustment' : r.kind}`;
    const confirmed = await this.confirm.open({
      title: 'Void ' + (r.kind === 'transfer' ? 'transfer' : 'transaction'),
      message: `Void ${what} of ${this.amountText(r).replace(/^[+−]/, '')} on ${this.formatDate(r.date)}? The account balance${r.kind === 'transfer' ? 's are' : ' is'} recalculated.`,
      confirmText: 'Void',
      danger: true,
    });
    if (!confirmed) return;
    const id = r.tx._id;
    this.voidingIds.add(id);
    this.transactionsApi.void(id).subscribe({
      next: () => {
        this.voidingIds.delete(id);
        this.load();
        this.loadDependencies();
      },
      error: () => {
        this.voidingIds.delete(id);
        this.error = 'Unable to void transaction';
      },
    });
  }

  trackGroup(_: number, g: { key: string }) {
    return g.key;
  }

  trackRow(_: number, r: Row) {
    return r.key;
  }

  // ----------------------------------------------------------------- create

  openCreate(copy?: TransactionItem) {
    this.modalError = '';
    const accountId = copy ? this.idOf(copy.accountId) : this.accountFilter || '';
    const account = this.accounts.find((a) => a._id === accountId);
    this.form.reset({
      type: copy && copy.type !== 'transfer' ? copy.type : 'expense',
      accountId,
      categoryId: copy ? this.idOf(copy.categoryId) : '',
      amount: copy ? copy.amount : null,
      currency: account?.currency ?? copy?.currency ?? 'USD',
      date: this.localKey(),
      flow: copy?.flow ?? 'out',
      reference: '',
      notes: copy?.notes ?? '',
    });
    this.applyCategoryFilter();
    this.isModalOpen = true;
  }

  closeModal() {
    this.isModalOpen = false;
  }

  setFormType(type: 'expense' | 'income' | 'adjustment') {
    this.form.patchValue({ type, categoryId: '', flow: type === 'income' ? 'in' : type === 'expense' ? 'out' : this.form.value.flow });
    this.applyCategoryFilter();
  }

  onAccountChange() {
    const account = this.accounts.find((item) => item._id === this.form.value.accountId);
    if (account) this.form.patchValue({ currency: account.currency });
  }

  /** "BAC-2310 goes from $1,709.40 to $1,659.40" */
  formPreview(): string | null {
    const v = this.form.value;
    const account = this.accounts.find((a) => a._id === v.accountId);
    const amount = Number(v.amount);
    if (!account || !(amount > 0) || account.currentBalance == null) return null;
    const up = v.type === 'income' || (v.type === 'adjustment' && v.flow === 'in');
    const after = account.currentBalance + (up ? amount : -amount);
    return `${account.name} goes from ${this.money(account.currentBalance, account.currency)} to ${this.money(after, account.currency)}.`;
  }

  save() {
    if (this.form.invalid || this.isSaving) return;
    this.isSaving = true;
    const v = this.form.value;
    const payload = {
      type: v.type,
      accountId: v.accountId,
      categoryId: v.type === 'adjustment' ? undefined : v.categoryId || undefined,
      amount: Number(v.amount ?? 0),
      currency: v.currency ?? 'USD',
      date: v.date ?? '',
      flow: v.type === 'adjustment' ? v.flow : undefined,
      reference: v.reference || undefined,
      notes: v.notes || undefined,
    } as const;
    this.transactionsApi.create(payload).subscribe({
      next: () => {
        this.isSaving = false;
        this.isModalOpen = false;
        this.load();
        this.loadDependencies();
      },
      error: () => {
        this.isSaving = false;
        this.modalError = 'Unable to save transaction';
      },
    });
  }

  applyCategoryFilter() {
    const type = this.form.value.type ?? 'expense';
    this.filteredCategories = type === 'adjustment' ? [] : this.categories.filter((item) => item.type === type);
  }

  // ----------------------------------------------------------------- transfer

  openTransfer() {
    const pick =
      this.accounts.find((a) => a._id === this.accountFilter) ??
      [...this.accounts].sort((a, b) => this.toUsd(b.currentBalance ?? 0, b.currency) - this.toUsd(a.currentBalance ?? 0, a.currency))[0];
    this.transferFrom = pick ?? null;
  }

  onTransferred() {
    this.transferFrom = null;
    this.load();
    this.loadDependencies();
  }

  // ----------------------------------------------------------------- formatting

  private idOf(ref: unknown): string {
    if (!ref) return '';
    if (typeof ref === 'string') return ref;
    return String((ref as { _id?: string })._id ?? '');
  }

  accountName(id: string, ref?: unknown) {
    const populated = ref && typeof ref === 'object' ? (ref as { name?: string }).name : undefined;
    return this.accounts.find((a) => a._id === id)?.name ?? populated ?? 'Unknown account';
  }

  private categoryName(ref?: TransactionItem['categoryId']) {
    if (!ref) return '';
    if (typeof ref === 'object') return ref.name ?? '';
    return this.categories.find((c) => c._id === ref)?.name ?? '';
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

  symbol(currency?: string) {
    return currency === 'NIO' ? 'C$' : '$';
  }

  money(amount: number, currency: Cur, decimals = 2) {
    const value = Math.abs(Number(amount ?? 0)).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return `${amount < -0.004 ? '−' : ''}${this.symbol(currency)}${value}`;
  }

  multi(v: Multi) {
    const parts: string[] = [];
    if (Math.abs(v.USD) > 0.004 || Math.abs(v.NIO) <= 0.004) parts.push(this.money(v.USD, 'USD'));
    if (Math.abs(v.NIO) > 0.004) parts.push(this.money(v.NIO, 'NIO'));
    return parts.join(' + ');
  }

  hasNio(v: Multi) {
    return Math.abs(v.NIO) > 0.004;
  }

  parts(v: Multi) {
    return this.multi(v).split(' + ');
  }

  signedParts(v: Multi) {
    return this.hasAny(v) ? this.signedMulti(v).split(' ') : [];
  }

  signedMulti(v: Multi) {
    const parts: string[] = [];
    const one = (n: number, c: Cur) => `${n < -0.004 ? '−' : '+'}${this.money(Math.abs(n), c)}`;
    if (Math.abs(v.USD) > 0.004 || Math.abs(v.NIO) <= 0.004) parts.push(one(v.USD, 'USD'));
    if (Math.abs(v.NIO) > 0.004) parts.push(one(v.NIO, 'NIO'));
    return parts.join(' ');
  }

  signedUsd(n: number) {
    return `${n < -0.004 ? '−' : '+'}${this.money(Math.abs(n), 'USD')}`.replace(/^\+\$0\.00$/, '$0.00');
  }

  monthLabel() {
    const [y, m] = this.selectedMonth.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  periodLabel() {
    if (this.period === 'month') return this.monthLabel();
    if (this.period === 'all') return 'all time';
    if (this.from && this.to) return `${this.formatDate(this.from)} – ${this.formatDate(this.to)}`;
    if (this.from) return `since ${this.formatDate(this.from)}`;
    if (this.to) return `until ${this.formatDate(this.to)}`;
    return 'all time';
  }

  private localKey(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Calendar days are saved at UTC midnight (read the date part); real timestamps in local time. */
  private dayKey(value?: string) {
    const s = String(value ?? '');
    if (s.length === 10 || /T00:00:00(\.000)?Z$/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? s.slice(0, 10) : this.localKey(d);
  }

  private asLocalDate(key: string) {
    const [y, m, d] = key.slice(0, 10).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  formatDate(value?: string) {
    if (!value) return '—';
    const key = this.dayKey(value);
    return this.asLocalDate(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
}
