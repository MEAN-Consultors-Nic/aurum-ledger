import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { AccountsApiService } from '../../core/services/accounts-api.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { AccountItem } from '../../core/models/account.model';
import { ActionMenuComponent, ActionMenuItem } from '../../shared/action-menu/action-menu.component';
import { SettingsApiService } from '../../core/services/settings-api.service';
import { TransferDialogComponent } from './transfer-dialog.component';
import { TransactionsApiService } from '../../core/services/transactions-api.service';
import { TransactionItem } from '../../core/models/transaction.model';

type Currency = 'USD' | 'NIO';
type Grouping = 'type' | 'currency';

/** 30-day activity of one account, in its own currency. */
type AccountStats = {
  inflow: number;
  outflow: number;
  change: number;
  line: string;
  area: string;
  stroke: string;
  /** y of the zero line when it falls inside the chart, else off-chart. */
  baseY: number;
  idle: boolean;
};

type AccountGroup = { key: string; title: string; subtotal: string; items: AccountItem[] };

const DAYS = 30;
const GROUPING_KEY = 'helm.accounts.grouping';
const SHARE_COLORS = ['bg-cyan-300', 'bg-violet-300', 'bg-lime-300', 'bg-pink-300', 'bg-sky-200', 'bg-slate-400'];

/** Per account type: accent bar, icon tile and icon path (24×24, stroked). */
const LOOKS: Record<AccountItem['type'], { bar: string; tile: string; icon: string; label: string }> = {
  bank: {
    bar: 'bg-gradient-to-r from-indigo-500 to-violet-500',
    tile: 'bg-indigo-50 text-indigo-600',
    icon: 'M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18M12 3l9 5H3l9-5z',
    label: 'Bank',
  },
  cash: {
    bar: 'bg-gradient-to-r from-emerald-500 to-teal-500',
    tile: 'bg-emerald-50 text-emerald-600',
    icon: 'M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M6 10v4M18 10v4',
    label: 'Cash',
  },
  savings: {
    bar: 'bg-gradient-to-r from-amber-400 to-orange-500',
    tile: 'bg-amber-50 text-amber-600',
    icon: 'M4 5h16v14H4zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M12 9v1M12 14v1M7 19v2M17 19v2',
    label: 'Savings',
  },
  paypal: {
    bar: 'bg-gradient-to-r from-sky-400 to-blue-500',
    tile: 'bg-sky-50 text-sky-600',
    icon: 'M3 7a2 2 0 0 1 2-2h13v4M3 7v10a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zM16 14h.01',
    label: 'PayPal',
  },
  other: {
    bar: 'bg-gradient-to-r from-slate-400 to-slate-500',
    tile: 'bg-slate-100 text-slate-600',
    icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z',
    label: 'Other',
  },
};

@Component({
  selector: 'app-accounts',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, ActionMenuComponent, TransferDialogComponent],
  template: `
    <div class="space-y-6">
      <!-- COMMAND CENTER -->
      <section class="relative overflow-hidden rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-6">
        <div class="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-indigo-500/25 blur-3xl"></div>
        <div class="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-emerald-500/15 blur-3xl"></div>
        <div class="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:28px_28px]"></div>

        <div class="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.25em] text-indigo-100">
              <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
              Total liquidity
            </div>
            <div class="mt-2 text-3xl font-semibold tabular-nums tracking-tight sm:text-4xl">{{ money(liquidity.totalUsd, 'USD') }}</div>
            <div class="mt-1 text-sm tabular-nums text-slate-300">
              ≈ {{ money(liquidity.totalUsd * fxRate, 'NIO') }} <span class="text-slate-400">· rate {{ fxRate }} C$/US$</span>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              *ngIf="transferSource()"
              type="button"
              (click)="openTransfer(transferSource()!)"
              class="rounded-lg border border-white/20 bg-white/5 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-white backdrop-blur hover:bg-white/10"
            >
              ⇄ Transfer
            </button>
            <button
              type="button"
              (click)="openCreate()"
              class="rounded-lg bg-white px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-900 hover:bg-indigo-50"
            >
              + New account
            </button>
          </div>
        </div>

        <!-- KPIs -->
        <div class="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3 backdrop-blur">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Available</div>
            <div class="mt-1 text-lg font-semibold tabular-nums">{{ money(liquidity.availableUsd, 'USD') }}</div>
            <div class="text-xs text-slate-400">Bank, cash & wallets · {{ share(liquidity.availableUsd) }}</div>
          </div>
          <div class="rounded-xl border border-white/10 bg-white/[0.04] p-3 backdrop-blur">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Savings</div>
            <div class="mt-1 text-lg font-semibold tabular-nums" [ngClass]="liquidity.savingsUsd > 0 ? 'text-amber-300' : 'text-white'">{{ money(liquidity.savingsUsd, 'USD') }}</div>
            <div class="text-xs text-slate-400">Savings accounts · {{ share(liquidity.savingsUsd) }}</div>
          </div>
          <div class="col-span-2 rounded-xl border border-white/10 bg-white/[0.04] p-3 backdrop-blur sm:col-span-1">
            <div class="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-300">Last 30 days</div>
            <div class="mt-1 text-lg font-semibold tabular-nums" [ngClass]="liquidity.change30Usd >= 0 ? 'text-emerald-300' : 'text-rose-300'">
              {{ liquidity.change30Usd >= 0 ? '▲' : '▼' }} {{ money(abs(liquidity.change30Usd), 'USD') }}
            </div>
            <div class="text-xs text-slate-400">{{ activityLoaded ? 'Change in total liquidity' : 'Loading activity…' }}</div>
          </div>
        </div>

        <!-- split by account -->
        <div *ngIf="distribution.length" class="relative mt-5">
          <div class="flex h-2.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              *ngFor="let d of distribution"
              class="h-full first:rounded-l-full last:rounded-r-full"
              [ngClass]="d.color"
              [style.width.%]="d.pct"
              [title]="d.name + ' · ' + d.pctLabel"
            ></div>
          </div>
          <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-300">
            <span *ngFor="let d of distribution" class="inline-flex items-center gap-1.5">
              <span class="h-2 w-2 rounded-full" [ngClass]="d.color"></span>
              {{ d.name }} <span class="font-semibold text-white">{{ d.pctLabel }}</span>
            </span>
          </div>
        </div>
        <div class="relative mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span class="text-slate-400">By currency</span>
          <span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 tabular-nums text-slate-300">USD {{ amount(totalByCurrency.USD) }}</span>
          <span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 tabular-nums text-slate-300">C$ {{ amount(totalByCurrency.NIO) }}</span>
          <span *ngIf="negativeCount" class="rounded-full border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 text-rose-200">{{ negativeCount }} account(s) below zero</span>
        </div>
      </section>

      <!-- toolbar -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-lg font-semibold text-slate-900">Accounts</div>
          <div class="text-xs text-slate-600">{{ activeCount }} active{{ accounts.length > activeCount ? ' · ' + (accounts.length - activeCount) + ' inactive' : '' }}</div>
        </div>
        <div class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold" role="group" aria-label="Group accounts by">
          <button
            type="button"
            (click)="setGrouping('type')"
            [attr.aria-pressed]="grouping === 'type'"
            class="rounded-md px-3 py-1.5"
            [ngClass]="grouping === 'type' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
          >
            By type
          </button>
          <button
            type="button"
            (click)="setGrouping('currency')"
            [attr.aria-pressed]="grouping === 'currency'"
            class="rounded-md px-3 py-1.5"
            [ngClass]="grouping === 'currency' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'"
          >
            By currency
          </button>
        </div>
      </div>

      <div *ngIf="isLoading" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div *ngFor="let i of [1, 2, 3]" class="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white"></div>
      </div>
      <div *ngIf="error" class="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">{{ error }}</div>
      <div *ngIf="!isLoading && accounts.length === 0" class="rounded-2xl border border-dashed border-slate-300 bg-white py-10 text-center text-sm text-slate-500">
        No accounts yet. Create your first one to start tracking balances.
      </div>

      <!-- groups -->
      <section *ngFor="let g of groups" class="space-y-3">
        <div class="flex items-baseline justify-between gap-3 border-b border-slate-200 pb-2">
          <div class="flex items-baseline gap-2">
            <div class="text-sm font-semibold text-slate-900">{{ g.title }}</div>
            <span class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{{ g.items.length }}</span>
          </div>
          <div class="text-sm font-semibold tabular-nums text-slate-700">{{ g.subtotal }}</div>
        </div>

        <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <article
            *ngFor="let item of g.items; trackBy: trackAccount"
            class="group relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
            [ngClass]="{ 'opacity-60': !item.isActive }"
          >
            <div class="absolute inset-x-5 top-0 h-0.5 rounded-b-full" [ngClass]="look(item).bar"></div>
            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" [ngClass]="look(item).tile" aria-hidden="true">
                <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path [attr.d]="look(item).icon" />
                </svg>
              </div>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-semibold text-slate-900" [title]="item.name">{{ item.name }}</div>
                <div class="truncate text-xs text-slate-500">{{ subtitle(item) }}</div>
              </div>
              <span class="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-slate-700">{{ item.currency === 'NIO' ? 'C$' : 'USD' }}</span>
              <span *ngIf="!item.isActive" class="rounded-md bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-500">Inactive</span>
              <app-action-menu [items]="rowActions(item)" />
            </div>

            <div class="mt-4 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
              <div class="min-w-0">
                <div class="text-2xl font-semibold tabular-nums tracking-tight" [ngClass]="balance(item) < 0 ? 'text-rose-600' : 'text-slate-900'">
                  {{ money(balance(item), item.currency) }}
                </div>
                <div class="text-xs tabular-nums text-slate-500">{{ balance(item) === 0 ? 'Empty' : '≈ ' + converted(item) }}</div>
              </div>
              <div *ngIf="stats(item) as st" [class.hidden]="st.idle" class="shrink-0 text-right text-xs font-semibold tabular-nums" [ngClass]="st.change > 0 ? 'text-emerald-600' : st.change < 0 ? 'text-rose-600' : 'text-slate-400'">
                {{ st.change > 0 ? '▲' : st.change < 0 ? '▼' : '•' }} {{ st.change === 0 ? 'No change' : money(abs(st.change), item.currency) }}
                <div class="font-normal text-slate-500">last 30 days</div>
              </div>
            </div>

            <!-- sparkline -->
            <div class="mt-3 h-12">
              <div
                *ngIf="stats(item)?.idle"
                class="flex h-full items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-500"
              >
                No movements in 30 days
              </div>
              <svg *ngIf="stats(item) as st" [class.hidden]="st.idle" viewBox="0 0 100 40" preserveAspectRatio="none" class="h-full w-full overflow-visible" role="img" [attr.aria-label]="'Balance over the last 30 days for ' + item.name">
                <defs>
                  <linearGradient [attr.id]="'spark-' + item._id" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" [attr.stop-color]="st.stroke" stop-opacity="0.25" />
                    <stop offset="100%" [attr.stop-color]="st.stroke" stop-opacity="0" />
                  </linearGradient>
                </defs>
                <path [attr.d]="st.area" [attr.fill]="'url(#spark-' + item._id + ')'" />
                <line x1="0" x2="100" [attr.y1]="st.baseY" [attr.y2]="st.baseY" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
                <path [attr.d]="st.line" fill="none" [attr.stroke]="st.stroke" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
              </svg>
              <div *ngIf="!activityLoaded" class="h-full animate-pulse rounded-lg bg-slate-100"></div>
            </div>

            <div class="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
              <div>
                <div class="text-slate-500">Money in</div>
                <div class="font-semibold tabular-nums" [ngClass]="(stats(item)?.inflow ?? 0) > 0 ? 'text-emerald-700' : 'text-slate-400'">
                  {{ (stats(item)?.inflow ?? 0) > 0 ? '+' + money(stats(item)!.inflow, item.currency) : '—' }}
                </div>
              </div>
              <div class="text-right">
                <div class="text-slate-500">Money out</div>
                <div class="font-semibold tabular-nums" [ngClass]="(stats(item)?.outflow ?? 0) > 0 ? 'text-rose-600' : 'text-slate-400'">
                  {{ (stats(item)?.outflow ?? 0) > 0 ? '−' + money(stats(item)!.outflow, item.currency) : '—' }}
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>
    </div>

    <app-transfer-dialog
      *ngIf="transferFrom"
      [origin]="transferFrom"
      [accounts]="accounts"
      [fxRate]="fxRate"
      (closed)="transferFrom = null"
      (transferred)="onTransferred()"
    />

    <div *ngIf="notice" class="fixed bottom-4 right-4 z-50 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white shadow-lg" role="status">
      {{ notice }}
    </div>

    <div
      *ngIf="isModalOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
    >
      <div class="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">{{ editing ? 'Edit account' : 'New account' }}</div>
          <button class="text-slate-400" (click)="closeModal()">X</button>
        </div>

        <form class="mt-4 space-y-4" [formGroup]="form" (ngSubmit)="save()">
          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Name</label>
            <input
              formControlName="name"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="Primary account"
            />
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Type</label>
              <select
                formControlName="type"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="bank">Bank</option>
                <option value="paypal">PayPal</option>
                <option value="cash">Cash</option>
                <option value="savings">Savings</option>
                <option value="other">Other</option>
              </select>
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
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Bank</label>
              <input
                formControlName="bankName"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                placeholder="BAC, Lafise..."
              />
            </div>
            <div>
              <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">Initial balance</label>
              <input
                formControlName="initialBalance"
                type="number"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                [disabled]="!!editing"
              />
              <div *ngIf="editing" class="mt-1 text-xs text-slate-400">
                Use an adjustment transaction to update the balance.
              </div>
            </div>
          </div>

          <div *ngIf="editing" class="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" formControlName="isActive" class="h-4 w-4" />
            <span>Active</span>
          </div>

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
      *ngIf="isResetModalOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div class="flex items-center justify-between">
          <div class="text-lg font-semibold">Reset balance</div>
          <button class="text-slate-400" (click)="closeReset()">X</button>
        </div>

        <form class="mt-4 space-y-4" [formGroup]="resetForm" (ngSubmit)="resetBalance()">
          <div class="text-sm text-slate-500">
            Set the current balance for
            <span class="font-semibold text-slate-800">{{ resettingAccount?.name }}</span>.
          </div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Current balance
            </label>
            <input
              formControlName="currentBalance"
              type="number"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label class="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Note (optional)
            </label>
            <input
              formControlName="note"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="Adjustment reason"
            />
          </div>

          <div *ngIf="resetError" class="text-sm text-red-600">{{ resetError }}</div>

          <div class="flex justify-end gap-3">
            <button type="button" class="text-sm text-slate-500" (click)="closeReset()">
              Cancel
            </button>
            <button
              type="submit"
              class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white"
              [disabled]="resetForm.invalid || isResetting"
            >
              {{ isResetting ? 'Saving...' : 'Reset balance' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class AccountsComponent implements OnInit {
  accounts: AccountItem[] = [];
  totalByCurrency: { USD: number; NIO: number } = { USD: 0, NIO: 0 };
  grouping: Grouping = 'type';
  groups: AccountGroup[] = [];
  liquidity = { totalUsd: 0, availableUsd: 0, savingsUsd: 0, change30Usd: 0 };
  distribution: Array<{ name: string; pct: number; pctLabel: string; color: string }> = [];
  activeCount = 0;
  negativeCount = 0;
  activityLoaded = false;
  private statsById = new Map<string, AccountStats>();
  isLoading = false;
  isSaving = false;
  isResetting = false;
  isModalOpen = false;
  isResetModalOpen = false;
  error = '';
  resetError = '';
  editing: AccountItem | null = null;
  resettingAccount: AccountItem | null = null;
  transferFrom: AccountItem | null = null;
  /** C$ per US$ (Settings › fxUsdToNio), the default rate between currencies. */
  fxRate = 36;
  notice = '';
  form: FormGroup;
  resetForm: FormGroup;

  constructor(
    private readonly fb: FormBuilder,
    private readonly accountsApi: AccountsApiService,
    private readonly confirm: ConfirmService,
    private readonly settingsApi: SettingsApiService,
    private readonly transactionsApi: TransactionsApiService,
  ) {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(GROUPING_KEY) : null;
    if (saved === 'type' || saved === 'currency') this.grouping = saved;
    this.form = this.fb.group({
      name: ['', [Validators.required, Validators.minLength(2)]],
      type: ['bank', [Validators.required]],
      currency: ['USD', [Validators.required]],
      bankName: [''],
      initialBalance: [0, [Validators.min(0)]],
      isActive: [true],
    });
    this.resetForm = this.fb.group({
      currentBalance: [0, [Validators.required, Validators.min(0)]],
      note: [''],
    });
  }

  ngOnInit() {
    this.load();
    this.settingsApi.list().subscribe({
      next: (items) => {
        const parsed = Number(items.find((item) => item.key === 'fxUsdToNio')?.value);
        if (Number.isFinite(parsed) && parsed > 0) {
          this.fxRate = parsed;
          this.rebuild();
        }
      },
    });
  }

  load() {
    this.isLoading = true;
    this.error = '';
    this.accountsApi.list({ includeBalance: true }).subscribe({
      next: (items) => {
        this.accounts = items;
        this.rebuild();
        this.isLoading = false;
        this.loadActivity();
      },
      error: () => {
        this.error = 'Unable to load accounts';
        this.isLoading = false;
      },
    });
  }

  openCreate() {
    this.editing = null;
    this.form.reset({
      name: '',
      type: 'bank',
      currency: 'USD',
      bankName: '',
      initialBalance: 0,
      isActive: true,
    });
    this.isModalOpen = true;
  }

  rowActions(item: AccountItem): ActionMenuItem[] {
    const transfer: ActionMenuItem[] =
      item.isActive && this.accounts.some((a) => a.isActive && a._id !== item._id)
        ? [{ label: 'Transfer to account', action: () => this.openTransfer(item) }]
        : [];
    return [
      ...transfer,
      { label: 'Edit', action: () => this.openEdit(item) },
      { label: 'Reset balance', action: () => this.openReset(item) },
      { label: 'Delete', action: () => this.remove(item), danger: true },
    ];
  }

  openTransfer(item: AccountItem) {
    this.transferFrom = item;
  }

  onTransferred() {
    const name = this.transferFrom?.name ?? '';
    this.transferFrom = null;
    this.notice = `Transfer from ${name} recorded.`;
    setTimeout(() => (this.notice = ''), 4000);
    this.load();
  }

  openEdit(item: AccountItem) {
    this.editing = item;
    this.form.reset({
      name: item.name,
      type: item.type,
      currency: item.currency,
      bankName: item.bankName ?? '',
      initialBalance: item.initialBalance,
      isActive: item.isActive,
    });
    this.isModalOpen = true;
  }

  closeModal() {
    this.isModalOpen = false;
  }

  openReset(item: AccountItem) {
    this.resettingAccount = item;
    this.resetError = '';
    this.resetForm.reset({
      currentBalance: item.currentBalance ?? item.initialBalance,
      note: '',
    });
    this.isResetModalOpen = true;
  }

  closeReset() {
    this.isResetModalOpen = false;
    this.resetError = '';
    this.resettingAccount = null;
  }

  async save() {
    if (this.form.invalid) {
      return;
    }
    if (this.form.dirty) {
      const confirmed = await this.confirm.open({
        title: this.editing ? 'Confirm update' : 'Confirm create',
        message: this.editing
          ? 'Save changes to this account?'
          : 'Create this account with the current details?',
      });
      if (!confirmed) {
        return;
      }
    }

    this.isSaving = true;
    const payload = {
      name: this.form.value.name ?? '',
      type: this.form.value.type ?? 'bank',
      currency: this.form.value.currency ?? 'USD',
      bankName: this.form.value.bankName || undefined,
      initialBalance: Number(this.form.value.initialBalance ?? 0),
      isActive: this.form.value.isActive ?? true,
    };

    if (this.editing) {
      const { initialBalance, ...editPayload } = payload;
      this.accountsApi.update(this.editing._id, editPayload).subscribe({
        next: () => {
          this.isSaving = false;
          this.isModalOpen = false;
          this.load();
        },
        error: () => {
          this.isSaving = false;
          this.error = 'Unable to save account';
        },
      });
      return;
    }

    this.accountsApi.create(payload).subscribe({
      next: () => {
        this.isSaving = false;
        this.isModalOpen = false;
        this.load();
      },
      error: () => {
        this.isSaving = false;
        this.error = 'Unable to create account';
      },
    });
  }

  async remove(item: AccountItem) {
    const confirmed = await this.confirm.open({
      title: 'Confirm delete',
      message: `Delete account ${item.name}? This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    this.accountsApi.remove(item._id).subscribe({
      next: () => this.load(),
      error: () => {
        this.error = 'Unable to delete account';
      },
    });
  }

  resetBalance() {
    if (this.resetForm.invalid || !this.resettingAccount) {
      return;
    }
    const account = this.resettingAccount;
    if (!account) {
      return;
    }
    this.confirm
      .open({
        title: 'Confirm reset',
        message: `Set current balance for ${account.name}? This will create an adjustment.`,
      })
      .then((confirmed) => {
        if (!confirmed) {
          return;
        }
        this.isResetting = true;
        this.resetError = '';
        const payload = {
          currentBalance: Number(this.resetForm.value.currentBalance ?? 0),
          note: String(this.resetForm.value.note || ''),
        };

        this.accountsApi.resetBalance(account._id, payload).subscribe({
          next: () => {
            this.isResetting = false;
            this.closeReset();
            this.load();
          },
          error: (error) => {
            const message = Array.isArray(error?.error?.message)
              ? error.error.message.join(', ')
              : error?.error?.message;
            this.resetError = message || 'Unable to reset balance';
            this.isResetting = false;
          },
        });
      });
  }

  // ------------------------------------------------------------- activity

  /** One call for every account's last 30 days; balances are walked back from today. */
  private loadActivity() {
    this.transactionsApi.list({ from: this.dayKey(this.daysAgo(DAYS)) }).subscribe({
      next: (txs) => {
        this.computeStats(txs);
        this.activityLoaded = true;
        this.rebuild();
      },
      error: () => {
        this.activityLoaded = true;
      },
    });
  }

  private computeStats(txs: TransactionItem[]) {
    const today = this.dayKey(new Date());
    const days: string[] = [];
    for (let i = DAYS; i >= 0; i--) days.push(this.dayKey(this.daysAgo(i)));
    const byAccount = new Map<string, Map<string, number>>();
    const totals = new Map<string, { inflow: number; outflow: number }>();
    for (const tx of txs) {
      if (tx.voidedAt) continue;
      const id = typeof tx.accountId === 'string' ? tx.accountId : tx.accountId?._id;
      if (!id) continue;
      const signed = tx.flow === 'in' ? Number(tx.amount) : -Number(tx.amount);
      const raw = String(tx.date).slice(0, 10);
      const day = raw > today ? today : raw < days[0] ? days[0] : raw;
      const perDay = byAccount.get(id) ?? new Map<string, number>();
      perDay.set(day, (perDay.get(day) ?? 0) + signed);
      byAccount.set(id, perDay);
      const t = totals.get(id) ?? { inflow: 0, outflow: 0 };
      if (signed >= 0) t.inflow += signed;
      else t.outflow -= signed;
      totals.set(id, t);
    }
    this.statsById.clear();
    for (const account of this.accounts) {
      const perDay = byAccount.get(account._id) ?? new Map<string, number>();
      // end-of-day balances, newest first, then reversed
      const series: number[] = [];
      let running = this.balance(account);
      for (let i = days.length - 1; i >= 0; i--) {
        series.push(running);
        running -= perDay.get(days[i]) ?? 0;
      }
      series.reverse();
      const t = totals.get(account._id) ?? { inflow: 0, outflow: 0 };
      const change = this.round(t.inflow - t.outflow);
      const { line, area, baseY } = this.sparkPaths(series);
      this.statsById.set(account._id, {
        baseY,
        idle: t.inflow === 0 && t.outflow === 0,
        inflow: this.round(t.inflow),
        outflow: this.round(t.outflow),
        change,
        line,
        area,
        stroke: change > 0 ? '#10b981' : change < 0 ? '#f43f5e' : '#94a3b8',
      });
    }
  }

  /**
   * Step chart in a 100×40 box (a balance holds until the next movement).
   * The scale always includes zero so small and large accounts read honestly.
   */
  private sparkPaths(series: number[]) {
    const min = Math.min(0, ...series);
    const max = Math.max(0, ...series);
    const span = max - min || 1;
    const y = (v: number) => 36 - ((v - min) / span) * 32;
    const x = (i: number) => (i / (series.length - 1)) * 97;
    let line = `M0,${y(series[0]).toFixed(2)}`;
    for (let i = 1; i < series.length; i++) {
      line += ` H${x(i).toFixed(2)} V${y(series[i]).toFixed(2)}`;
    }
    line += ' H100';
    return { line, area: `${line} V40 H0 Z`, baseY: Number(y(0).toFixed(2)) };
  }

  stats(item: AccountItem) {
    return this.statsById.get(item._id) ?? null;
  }

  // ------------------------------------------------------------- summary

  setGrouping(grouping: Grouping) {
    this.grouping = grouping;
    try {
      localStorage.setItem(GROUPING_KEY, grouping);
    } catch {
      /* private mode: keep it for this visit only */
    }
    this.rebuild();
  }

  /** Account the header's Transfer button starts from: the largest active balance. */
  transferSource(): AccountItem | null {
    const active = this.accounts.filter((a) => a.isActive);
    if (active.length < 2) return null;
    return [...active].sort((a, b) => this.toUsd(b) - this.toUsd(a))[0];
  }

  private rebuild() {
    const all = this.accounts;
    this.activeCount = all.filter((a) => a.isActive).length;
    this.negativeCount = all.filter((a) => this.balance(a) < 0).length;
    this.totalByCurrency = all.reduce(
      (t, a) => {
        t[a.currency] += this.balance(a);
        return t;
      },
      { USD: 0, NIO: 0 } as { USD: number; NIO: number },
    );

    const savingsUsd = all.filter((a) => a.type === 'savings').reduce((n, a) => n + this.toUsd(a), 0);
    const totalUsd = all.reduce((n, a) => n + this.toUsd(a), 0);
    const change30Usd = all.reduce((n, a) => {
      const st = this.statsById.get(a._id);
      if (!st) return n;
      return n + (a.currency === 'USD' ? st.change : st.change / this.fxRate);
    }, 0);
    this.liquidity = { totalUsd, availableUsd: totalUsd - savingsUsd, savingsUsd, change30Usd };

    const positive = all
      .filter((a) => this.toUsd(a) > 0)
      .sort((a, b) => this.toUsd(b) - this.toUsd(a));
    const sum = positive.reduce((n, a) => n + this.toUsd(a), 0);
    const top = positive.slice(0, 5).map((a) => ({ name: a.name, usd: this.toUsd(a) }));
    const restUsd = positive.slice(5).reduce((n, a) => n + this.toUsd(a), 0);
    if (restUsd > 0) top.push({ name: `${positive.length - 5} more`, usd: restUsd });
    this.distribution = sum > 0
      ? top.map((d, i) => {
          const pct = (d.usd / sum) * 100;
          return { name: d.name, pct, pctLabel: pct < 1 ? '<1%' : `${Math.round(pct)}%`, color: SHARE_COLORS[i % SHARE_COLORS.length] };
        })
      : [];

    const order = (items: AccountItem[]) =>
      [...items].sort((a, b) => Number(b.isActive) - Number(a.isActive) || this.toUsd(b) - this.toUsd(a));

    if (this.grouping === 'currency') {
      this.groups = (['USD', 'NIO'] as Currency[])
        .map((c) => {
          const items = all.filter((a) => a.currency === c);
          return {
            key: c,
            title: c === 'USD' ? 'US dollars' : 'Córdobas',
            subtotal: this.money(items.reduce((n, a) => n + this.balance(a), 0), c),
            items: order(items),
          };
        })
        .filter((g) => g.items.length > 0);
      return;
    }
    const typeGroups: Array<{ key: string; title: string; types: AccountItem['type'][] }> = [
      { key: 'bank', title: 'Bank accounts', types: ['bank'] },
      { key: 'cash', title: 'Cash', types: ['cash'] },
      { key: 'savings', title: 'Savings', types: ['savings'] },
      { key: 'other', title: 'Wallets & other', types: ['paypal', 'other'] },
    ];
    this.groups = typeGroups
      .map((g) => {
        const items = all.filter((a) => g.types.includes(a.type));
        return {
          key: g.key,
          title: g.title,
          subtotal: `≈ ${this.money(items.reduce((n, a) => n + this.toUsd(a), 0), 'USD')}`,
          items: order(items),
        };
      })
      .filter((g) => g.items.length > 0);
  }

  // ------------------------------------------------------------ formatting

  look(item: AccountItem) {
    return LOOKS[item.type] ?? LOOKS.other;
  }

  subtitle(item: AccountItem) {
    const label = this.look(item).label;
    if (item.type === 'bank') return `${item.bankName?.trim() || 'Bank'} · ${label}`;
    return item.bankName?.trim() ? `${label} · ${item.bankName.trim()}` : label;
  }

  balance(item: AccountItem) {
    return Number(item.currentBalance ?? item.initialBalance ?? 0);
  }

  private toUsd(item: AccountItem) {
    const b = this.balance(item);
    return item.currency === 'USD' ? b : b / this.fxRate;
  }

  converted(item: AccountItem) {
    const b = this.balance(item);
    return item.currency === 'USD' ? this.money(b * this.fxRate, 'NIO') : this.money(b / this.fxRate, 'USD');
  }

  share(usd: number) {
    const total = this.liquidity.totalUsd;
    return total > 0 ? `${Math.round((usd / total) * 100)}%` : '—';
  }

  money(value: number, currency: Currency) {
    const sign = value < 0 ? '-' : '';
    return `${sign}${currency === 'NIO' ? 'C$' : '$'}${this.amount(Math.abs(value))}`;
  }

  amount(value: number) {
    return Number(value ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  abs(value: number) {
    return Math.abs(value);
  }

  trackAccount(_: number, item: AccountItem) {
    return item._id;
  }

  private round(n: number) {
    return Math.round(n * 100) / 100;
  }

  private daysAgo(n: number) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d;
  }

  private dayKey(d: Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
}
