export type DashboardOverview = {
  totalReceivableUsd: number;
  totalReceivableNio: number;
  totalPaidThisMonthUsd: number;
  totalPaidThisMonthNio: number;
  /** Global USD→NIO rate from Settings. */
  fxRate?: number;
  contractPaymentsThisMonthUsdEq?: number;
  dueNext30Days: number;
  overdueCount: number;
};
