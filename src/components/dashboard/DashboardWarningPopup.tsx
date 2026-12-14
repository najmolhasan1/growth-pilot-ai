'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Info,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DASHBOARD_WARNING_EVENT,
  DashboardWarningAction,
  DashboardWarningPayload,
} from '@/lib/dashboard-warning';

export default function DashboardWarningPopup() {
  const [warning, setWarning] = useState<DashboardWarningPayload | null>(null);

  useEffect(() => {
    const handleWarning = (event: Event) => {
      const custom = event as CustomEvent<DashboardWarningPayload>;
      if (custom.detail?.message) {
        setWarning(custom.detail);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setWarning(null);
      }
    };

    window.addEventListener(DASHBOARD_WARNING_EVENT, handleWarning);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener(DASHBOARD_WARNING_EVENT, handleWarning);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  if (!warning) return null;

  const severity = warning.severity || 'warning';

  const palette =
    severity === 'error'
      ? {
          badge: 'bg-rose-500/12 border-rose-500/25 text-rose-600 dark:text-rose-400',
          iconWrap: 'bg-rose-500/12 border-rose-500/25 text-rose-500',
          accentBar: 'from-rose-500 via-red-500 to-orange-500',
          label: 'Action Required',
          Icon: ShieldAlert,
        }
      : severity === 'info'
        ? {
            badge: 'bg-orange-500/12 border-orange-500/25 text-[#d93818] dark:text-[#FF7A45]',
            iconWrap: 'bg-orange-500/12 border-orange-500/25 text-[#FF5533]',
            accentBar: 'from-[#FF473A] via-[#FF622E] to-[#FF8526]',
            label: 'Workspace Notice',
            Icon: Info,
          }
        : {
            badge: 'bg-amber-500/12 border-amber-500/25 text-amber-700 dark:text-amber-300',
            iconWrap: 'bg-amber-500/12 border-amber-500/25 text-amber-500',
            accentBar: 'from-amber-500 via-orange-500 to-[#FF5533]',
            label: 'Workspace Warning',
            Icon: AlertTriangle,
          };

  const StatusIcon = palette.Icon;
  const actions: DashboardWarningAction[] =
    warning.actions && warning.actions.length > 0
      ? warning.actions
      : [{ label: 'Open Workspace', href: '/dashboard', variant: 'primary' }];

  const handleActionClick = (action: DashboardWarningAction) => {
    if (action.onClick) {
      action.onClick();
    }
    setWarning(null);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 dark:bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dashboard-warning-title"
      onClick={() => setWarning(null)}
    >
      <div
        className="relative w-full max-w-md overflow-hidden rounded-3xl border border-border bg-card text-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top gradient bar */}
        <div className={`h-1.5 w-full bg-gradient-to-r ${palette.accentBar}`} />

        <div className="p-6 sm:p-7 space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${palette.iconWrap}`}>
                <StatusIcon size={20} />
              </div>
              <div>
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${palette.badge}`}>
                  <Sparkles size={10} />
                  {palette.label}
                </span>
                <h3 id="dashboard-warning-title" className="text-base sm:text-lg font-black text-foreground mt-1.5 leading-snug">
                  {warning.title}
                </h3>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setWarning(null)}
              aria-label="Close warning popup"
              className="p-1.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer shrink-0"
            >
              <X size={18} />
            </button>
          </div>

          {/* Human-readable message */}
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            {warning.message}
          </p>

          {/* Recommended next-step hint */}
          {warning.hint && (
            <div className="rounded-2xl border border-border bg-muted/50 px-4 py-3 text-xs text-foreground/85 leading-relaxed">
              <span className="font-bold text-[#FF5533] mr-1.5">Recommended action:</span>
              {warning.hint}
            </div>
          )}

          {/* Action buttons & links */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setWarning(null)}
              className="px-4 py-2.5 rounded-xl border border-border bg-muted/60 hover:bg-muted text-xs font-bold text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            >
              Dismiss
            </button>

            {actions.map((action, index) => {
              const isPrimary = action.variant !== 'secondary' && index === 0;
              const btnClass = isPrimary
                ? 'inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] hover:brightness-110 text-white text-xs font-black shadow-lg shadow-[#FF5533]/25 transition-all cursor-pointer'
                : 'inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#FF5533]/30 bg-orange-500/10 hover:bg-orange-500/20 text-[#d93818] dark:text-[#FF7A45] text-xs font-bold transition-all cursor-pointer';

              if (action.href) {
                return (
                  <Link
                    key={`${action.label}-${index}`}
                    href={action.href}
                    onClick={() => setWarning(null)}
                    className={btnClass}
                  >
                    <span>{action.label}</span>
                    <ArrowRight size={14} />
                  </Link>
                );
              }

              return (
                <button
                  key={`${action.label}-${index}`}
                  type="button"
                  onClick={() => handleActionClick(action)}
                  className={btnClass}
                >
                  <span>{action.label}</span>
                  {isPrimary && <ArrowRight size={14} />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
