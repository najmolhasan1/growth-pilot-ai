export type DashboardWarningSeverity = 'warning' | 'error' | 'info';

export interface DashboardWarningAction {
  label: string;
  href?: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary';
}

export interface DashboardWarningPayload {
  title: string;
  message: string;
  severity?: DashboardWarningSeverity;
  hint?: string;
  actions?: DashboardWarningAction[];
}

export const DASHBOARD_WARNING_EVENT = 'gp-dashboard-warning';

/**
 * Triggers a styled action popup inside the dashboard instead of raw console logs or browser alerts.
 */
export function showDashboardWarning(payload: DashboardWarningPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<DashboardWarningPayload>(DASHBOARD_WARNING_EVENT, {
      detail: {
        severity: 'warning',
        ...payload,
      },
    })
  );
}
