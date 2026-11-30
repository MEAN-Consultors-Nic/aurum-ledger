import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import {
  ConfirmContributionPayload,
  PayoutPayload,
  PayoutResult,
  SavingsContribution,
  SavingsPlanItem,
  SavingsPlanPayload,
} from '../models/savings-plan.model';

@Injectable({ providedIn: 'root' })
export class SavingsPlansApiService {
  private readonly base = `${environment.apiUrl}/savings-plans`;

  constructor(private readonly http: HttpClient) {}

  list(params?: { isActive?: boolean }) {
    let httpParams = new HttpParams();
    if (params?.isActive !== undefined) httpParams = httpParams.set('isActive', String(params.isActive));
    return this.http.get<SavingsPlanItem[]>(this.base, { params: httpParams });
  }

  create(payload: SavingsPlanPayload) {
    return this.http.post<SavingsPlanItem>(this.base, payload);
  }

  update(id: string, payload: Partial<SavingsPlanPayload>) {
    return this.http.patch<SavingsPlanItem>(`${this.base}/${id}`, payload);
  }

  remove(id: string) {
    return this.http.delete(`${this.base}/${id}`);
  }

  contributions(id: string) {
    return this.http.get<SavingsContribution[]>(`${this.base}/${id}/contributions`);
  }

  addExtra(id: string, payload: { amount: number; fromAccountId: string; date?: string; note?: string }) {
    return this.http.post<SavingsContribution>(`${this.base}/${id}/contributions`, payload);
  }

  confirm(occurrenceId: string, payload: ConfirmContributionPayload = {}) {
    return this.http.post<SavingsContribution>(`${this.base}/occurrences/${occurrenceId}/confirm`, payload);
  }

  unconfirm(occurrenceId: string) {
    return this.http.post<SavingsContribution>(`${this.base}/occurrences/${occurrenceId}/unconfirm`, {});
  }

  omit(occurrenceId: string) {
    return this.http.post<SavingsContribution>(`${this.base}/occurrences/${occurrenceId}/omit`, {});
  }

  reactivate(occurrenceId: string) {
    return this.http.post<SavingsContribution>(`${this.base}/occurrences/${occurrenceId}/reactivate`, {});
  }

  payout(id: string, payload: PayoutPayload) {
    return this.http.post<PayoutResult>(`${this.base}/${id}/payout`, payload);
  }
}
