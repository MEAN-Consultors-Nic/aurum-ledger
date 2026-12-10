import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccountItem } from '../../core/models/account.model';
import { TransactionsApiService } from '../../core/services/transactions-api.service';

type Currency = 'USD' | 'NIO';

/**
 * Quick "transfer to account" from an account card. The origin comes
 * preselected; between currencies the user can type either the rate or the
 * exact amount that arrived (what the bank shows) and the other follows.
 * The rate is always C$ per US$, the same convention as the API.
 */
@Component({
  selector: 'app-transfer-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4" (click)="close()">
      <div
        class="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-title"
        (click)="$event.stopPropagation()"
      >
        <div class="flex items-center justify-between">
          <div id="transfer-title" class="text-lg font-semibold">Transfer to account</div>
          <button type="button" class="-m-2 p-2 text-slate-500 hover:text-slate-800" (click)="close()" aria-label="Close">X</button>
        </div>

        <form class="mt-4 space-y-4" (ngSubmit)="submit()">
          <!-- from -->
          <div>
            <label for="tr-from" class="text-xs font-semibold uppercase tracking-wide text-slate-600">From</label>
            <select
              id="tr-from"
              name="from"
              [(ngModel)]="fromId"
              (ngModelChange)="onAccountsChange()"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <option *ngFor="let a of origins()" [value]="a._id">{{ a.name }} · {{ money(balance(a), a.currency) }}</option>
            </select>
          </div>

          <!-- to -->
          <div>
            <label for="tr-to" class="text-xs font-semibold uppercase tracking-wide text-slate-600">To</label>
            <select
              id="tr-to"
              name="to"
              [(ngModel)]="toId"
              (ngModelChange)="onAccountsChange()"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="">Choose the account that receives the money…</option>
              <optgroup *ngIf="sameCurrency().length" [label]="'Same currency (' + (from()?.currency ?? '') + ')'">
                <option *ngFor="let a of sameCurrency()" [value]="a._id">{{ a.name }} · {{ money(balance(a), a.currency) }}</option>
              </optgroup>
              <optgroup *ngIf="otherCurrency().length" label="Other currency (converted)">
                <option *ngFor="let a of otherCurrency()" [value]="a._id">{{ a.name }} · {{ money(balance(a), a.currency) }}</option>
              </optgroup>
            </select>
          </div>

          <!-- amount sent -->
          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label for="tr-amount" class="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Amount {{ isCross() ? 'sent' : '' }} ({{ symbol(from()?.currency) }})
              </label>
              <input
                id="tr-amount"
                name="amount"
                type="number"
                inputmode="decimal"
                min="0.01"
                step="0.01"
                [(ngModel)]="amount"
                (ngModelChange)="onAmountChange()"
                class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                placeholder="0.00"
              />
            </div>
            <div>
              <label for="tr-date" class="text-xs font-semibold uppercase tracking-wide text-slate-600">Date</label>
              <input id="tr-date" name="date" type="date" [(ngModel)]="date" class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <div *ngIf="overBalance()" class="-mt-2 text-xs text-amber-700">
            More than the {{ money(balance(from()!), from()!.currency) }} recorded in {{ from()!.name }}. You can still transfer it.
          </div>

          <!-- conversion -->
          <div *ngIf="isCross()" class="rounded-lg border border-indigo-100 bg-indigo-50/60 p-3">
            <div class="text-xs font-semibold uppercase tracking-wide text-indigo-800">Currency conversion</div>
            <div class="mt-2 grid gap-3 sm:grid-cols-2">
              <div>
                <label for="tr-rate" class="text-xs text-slate-600">Rate (C$ per US$)</label>
                <input
                  id="tr-rate"
                  name="rate"
                  type="number"
                  inputmode="decimal"
                  min="0.0001"
                  step="0.0001"
                  [(ngModel)]="rate"
                  (ngModelChange)="onRateChange()"
                  class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label for="tr-received" class="text-xs text-slate-600">Amount received ({{ symbol(to()?.currency) }})</label>
                <input
                  id="tr-received"
                  name="received"
                  type="number"
                  inputmode="decimal"
                  min="0.01"
                  step="0.01"
                  [(ngModel)]="received"
                  (ngModelChange)="onReceivedChange()"
                  class="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div class="mt-2 text-xs text-slate-600">
              Type the rate, or the exact amount that arrived and the rate is worked out. Default rate from Settings: {{ fxRate }}.
            </div>
          </div>

          <div>
            <label for="tr-note" class="text-xs font-semibold uppercase tracking-wide text-slate-600">Reference (optional)</label>
            <input
              id="tr-note"
              name="reference"
              [(ngModel)]="reference"
              class="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="e.g. Cash for the week"
            />
          </div>

          <!-- preview -->
          <div *ngIf="preview() as p" class="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <div class="text-xs font-semibold uppercase tracking-wide text-slate-500">After the transfer</div>
            <div class="mt-2 flex items-center justify-between gap-3">
              <span class="min-w-0 truncate text-slate-700">{{ p.from.name }}</span>
              <span class="shrink-0 tabular-nums text-slate-500">
                {{ money(p.fromBefore, p.from.currency) }} → <span class="font-semibold text-slate-900">{{ money(p.fromAfter, p.from.currency) }}</span>
              </span>
            </div>
            <div class="mt-1 flex items-center justify-between gap-3">
              <span class="min-w-0 truncate text-slate-700">{{ p.to.name }}</span>
              <span class="shrink-0 tabular-nums text-slate-500">
                {{ money(p.toBefore, p.to.currency) }} → <span class="font-semibold text-emerald-700">{{ money(p.toAfter, p.to.currency) }}</span>
              </span>
            </div>
            <div *ngIf="isCross()" class="mt-2 text-xs text-slate-500">
              {{ money(p.sent, p.from.currency) }} leaves, {{ money(p.arrives, p.to.currency) }} arrives (rate {{ p.rate }}).
            </div>
          </div>

          <div *ngIf="error" class="text-sm text-red-600">{{ error }}</div>

          <!-- stays visible on short screens where the dialog scrolls -->
          <div class="sticky bottom-0 -mx-6 -mb-6 flex justify-end gap-3 border-t border-slate-100 bg-white px-6 py-3">
            <button type="button" class="px-2 py-2 text-sm text-slate-500" (click)="close()">Cancel</button>
            <button
              type="submit"
              class="rounded bg-slate-900 px-4 py-2 text-xs uppercase tracking-wide text-white disabled:opacity-50"
              [disabled]="!canSubmit() || saving"
            >
              {{ saving ? 'Transferring…' : 'Transfer' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  `,
})
export class TransferDialogComponent implements OnInit {
  @Input({ required: true }) origin!: AccountItem;
  @Input() accounts: AccountItem[] = [];
  /** C$ per US$ from Settings (fxUsdToNio). */
  @Input() fxRate = 36;
  @Output() closed = new EventEmitter<void>();
  @Output() transferred = new EventEmitter<void>();

  fromId = '';
  toId = '';
  amount: number | null = null;
  rate: number | null = null;
  received: number | null = null;
  date = '';
  reference = '';
  saving = false;
  error = '';

  constructor(private readonly transactionsApi: TransactionsApiService) {}

  ngOnInit() {
    this.fromId = this.origin._id;
    this.rate = this.fxRate;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    this.date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  // ------------------------------------------------------------- accounts

  origins() {
    return this.accounts.filter((a) => a.isActive || a._id === this.origin._id);
  }

  from() {
    return this.accounts.find((a) => a._id === this.fromId) ?? null;
  }

  to() {
    return this.accounts.find((a) => a._id === this.toId) ?? null;
  }

  private destinations() {
    return this.accounts.filter((a) => a.isActive && a._id !== this.fromId);
  }

  sameCurrency() {
    return this.destinations().filter((a) => a.currency === this.from()?.currency);
  }

  otherCurrency() {
    return this.destinations().filter((a) => a.currency !== this.from()?.currency);
  }

  isCross() {
    const f = this.from();
    const t = this.to();
    return !!f && !!t && f.currency !== t.currency;
  }

  balance(a: AccountItem) {
    return Number(a.currentBalance ?? a.initialBalance ?? 0);
  }

  overBalance() {
    const f = this.from();
    return !!f && !!this.amount && this.amount > this.balance(f) + 0.004;
  }

  // ------------------------------------------------------------ conversion

  onAccountsChange() {
    if (this.toId === this.fromId) this.toId = '';
    this.error = '';
    if (this.isCross()) {
      if (!this.rate || this.rate <= 0) this.rate = this.fxRate;
      this.received = this.convert();
    }
  }

  onAmountChange() {
    if (this.isCross()) this.received = this.convert();
  }

  onRateChange() {
    if (this.isCross()) this.received = this.convert();
  }

  /** The user typed what arrived: keep it exact and derive the rate from it. */
  onReceivedChange() {
    const sent = Number(this.amount);
    const got = Number(this.received);
    if (!this.isCross() || !(sent > 0) || !(got > 0)) return;
    const r = this.from()!.currency === 'USD' ? got / sent : sent / got;
    this.rate = Math.round(r * 10000) / 10000;
  }

  private convert(): number | null {
    const sent = Number(this.amount);
    const r = Number(this.rate);
    if (!(sent > 0) || !(r > 0)) return null;
    const value = this.from()!.currency === 'USD' ? sent * r : sent / r;
    return Math.round(value * 100) / 100;
  }

  preview() {
    const f = this.from();
    const t = this.to();
    const sent = Number(this.amount);
    if (!f || !t || !(sent > 0)) return null;
    const arrives = this.isCross() ? Number(this.received) : sent;
    if (!(arrives > 0)) return null;
    return {
      from: f,
      to: t,
      sent,
      arrives,
      rate: this.rate,
      fromBefore: this.balance(f),
      fromAfter: this.balance(f) - sent,
      toBefore: this.balance(t),
      toAfter: this.balance(t) + arrives,
    };
  }

  canSubmit() {
    if (!this.from() || !this.to() || !(Number(this.amount) > 0) || !this.date) return false;
    if (this.isCross()) return Number(this.rate) > 0 && Number(this.received) > 0;
    return true;
  }

  // -------------------------------------------------------------- actions

  submit() {
    if (!this.canSubmit() || this.saving) return;
    const f = this.from()!;
    const t = this.to()!;
    const amount = Math.round(Number(this.amount) * 100) / 100;
    const cross = f.currency !== t.currency;
    this.saving = true;
    this.error = '';
    this.transactionsApi
      .transfer({
        fromAccountId: f._id,
        toAccountId: t._id,
        amount,
        currency: f.currency,
        exchangeRate: cross ? Number(this.rate) : undefined,
        toAmount: cross ? Math.round(Number(this.received) * 100) / 100 : undefined,
        date: this.date,
        reference: this.reference.trim() || `Transfer to ${t.name}`,
      })
      .subscribe({
        next: () => {
          this.saving = false;
          this.transferred.emit();
        },
        error: (err) => {
          this.saving = false;
          const message = err?.error?.message;
          this.error = Array.isArray(message) ? message.join('. ') : message || 'Could not make the transfer.';
        },
      });
  }

  close() {
    if (!this.saving) this.closed.emit();
  }

  // ------------------------------------------------------------ formatting

  symbol(currency: Currency | undefined) {
    return currency === 'NIO' ? 'C$' : 'US$';
  }

  money(amount: number, currency: Currency) {
    const sign = amount < 0 ? '-' : '';
    const value = Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${sign}${currency === 'NIO' ? 'C$' : '$'}${value}`;
  }
}
