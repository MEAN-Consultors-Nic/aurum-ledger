import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import {
  LoanAlerts,
  LoanItem,
  LoanPayload,
  LoanPaymentOccurrence,
  LoanPaymentPayload,
  LoanPaymentResult,
  LoanSchedule,
} from '../models/loan.model';

@Injectable({ providedIn: 'root' })
export class LoansApiService {
  constructor(private readonly http: HttpClient) {}

  list(params?: { isActive?: boolean }) {
    let httpParams = new HttpParams();
    if (params?.isActive !== undefined) {
      httpParams = httpParams.set('isActive', String(params.isActive));
    }
    return this.http.get<LoanItem[]>(`${environment.apiUrl}/loans`, { params: httpParams });
  }

  get(id: string) {
    return this.http.get<LoanItem>(`${environment.apiUrl}/loans/${id}`);
  }

  create(payload: LoanPayload) {
    return this.http.post<LoanItem>(`${environment.apiUrl}/loans`, payload);
  }

  update(id: string, payload: Partial<LoanPayload>) {
    return this.http.patch<LoanItem>(`${environment.apiUrl}/loans/${id}`, payload);
  }

  remove(id: string) {
    return this.http.delete<LoanItem>(`${environment.apiUrl}/loans/${id}`);
  }

  /** Corrects the balance to the lender's figure. No money moves; principal untouched. */
  adjust(id: string, payload: { newBalance: number; reason: string; date?: string }) {
    return this.http.post<LoanItem>(`${environment.apiUrl}/loans/${id}/adjust`, payload);
  }

  undoAdjustment(id: string, adjustmentId: string) {
    return this.http.post<LoanItem>(
      `${environment.apiUrl}/loans/${id}/adjust/${adjustmentId}/undo`,
      {},
    );
  }

  /** Off-schedule payment (abono) of any amount from a chosen account. */
  recordPayment(id: string, payload: LoanPaymentPayload) {
    return this.http.post<LoanPaymentResult>(`${environment.apiUrl}/loans/${id}/payments`, payload);
  }

  /** Debts that look like an active recurring expense. */
  duplicates() {
    return this.http.get<
      Array<{
        loanId: string;
        loanName: string;
        loanBalance: number;
        loanCurrency: 'USD' | 'NIO';
        loanStatus: string;
        recurringId: string;
        recurringName: string;
        recurringAmount: number;
        recurringCurrency: 'USD' | 'NIO';
      }>
    >(`${environment.apiUrl}/loans/duplicates`);
  }

  unconfirmOccurrence(id: string) {
    return this.http.post<LoanPaymentOccurrence>(
      `${environment.apiUrl}/loans/occurrences/${id}/unconfirm`,
      {},
    );
  }

  /** Pays the loan off in full (amount in the debt's currency). */
  payoff(id: string, payload: { paidAmount: number; accountId: string; paidDate?: string; note?: string }) {
    return this.http.post<LoanItem>(`${environment.apiUrl}/loans/${id}/payoff`, payload);
  }

  undoPayoff(id: string) {
    return this.http.post<LoanItem>(`${environment.apiUrl}/loans/${id}/payoff/undo`, {});
  }

  /** History plus, for an open-payment loan, a simulation of what follows. */
  schedule(id: string, paymentPerPeriod?: number) {
    let httpParams = new HttpParams();
    if (paymentPerPeriod) {
      httpParams = httpParams.set('paymentPerPeriod', String(paymentPerPeriod));
    }
    return this.http.get<LoanSchedule>(`${environment.apiUrl}/loans/${id}/schedule`, {
      params: httpParams,
    });
  }

  occurrences(month?: string) {
    let httpParams = new HttpParams();
    if (month) {
      httpParams = httpParams.set('month', month);
    }
    return this.http.get<LoanPaymentOccurrence[]>(`${environment.apiUrl}/loans/occurrences`, {
      params: httpParams,
    });
  }

  confirmOccurrence(id: string, payload: { paidAmount?: number; paidDate?: string; note?: string } = {}) {
    return this.http.post<LoanPaymentOccurrence>(
      `${environment.apiUrl}/loans/occurrences/${id}/confirm`,
      payload,
    );
  }

  omitOccurrence(id: string) {
    return this.http.post<LoanPaymentOccurrence>(
      `${environment.apiUrl}/loans/occurrences/${id}/omit`,
      {},
    );
  }

  reactivateOccurrence(id: string) {
    return this.http.post<LoanPaymentOccurrence>(
      `${environment.apiUrl}/loans/occurrences/${id}/reactivate`,
      {},
    );
  }

  alerts(month?: string) {
    let httpParams = new HttpParams();
    if (month) {
      httpParams = httpParams.set('month', month);
    }
    return this.http.get<LoanAlerts>(`${environment.apiUrl}/loans/alerts`, { params: httpParams });
  }
}
